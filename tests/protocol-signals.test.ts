import {
  formatVersion,
  parseBestChain,
  parseExpectedVersion,
  summarizeSignals,
} from '../src/utils/protocol-signals';
import { renderSignalSection, renderDashboard } from '../src/templates';
import { BlockSignal } from '../src/types/block-signal';
import { BlockProducer } from '../src/types/block-producer';

function gqlBlock(height: number, creator: string, proposed: [number, number, number] | null) {
  return {
    stateHash: `3N${creator}${height}`,
    protocolState: {
      consensusState: { blockHeight: String(height) },
      blockchainState: { date: String(1797288930000 + height * 180000) },
    },
    creatorAccount: { publicKey: creator },
    currentProtocolVersion: { transaction: 4, network: 0, patch: 0 },
    proposedProtocolVersion: proposed && { transaction: proposed[0], network: proposed[1], patch: proposed[2] },
  };
}

function block(height: number, creator: string, proposed: string | null): BlockSignal {
  return {
    state_hash: `3N${creator}${height}`,
    block_height: height,
    creator_public_key: creator,
    current_version: '4.0.0',
    proposed_version: proposed,
    block_time: new Date(1797288930000 + height * 180000).toISOString(),
  };
}

function bp(key: string, pct: number, activePct: number | null, active = true): BlockProducer {
  return {
    public_key: key,
    total_stake: 1,
    num_delegators: 1,
    is_active: active,
    percent_total_stake: pct,
    percent_total_active_stake: activePct,
    upgraded: false,
  };
}

describe('formatVersion', () => {
  it('formats a version and passes null through', () => {
    expect(formatVersion({ transaction: 4, network: 0, patch: 1 })).toBe('4.0.1');
    expect(formatVersion(null)).toBeNull();
  });
});

describe('parseBestChain', () => {
  it('maps GraphQL blocks to signals', () => {
    const out = parseBestChain({ data: { bestChain: [gqlBlock(10, 'B62a', [4, 0, 1]), gqlBlock(11, 'B62b', null)] } });
    expect(out).toEqual([
      expect.objectContaining({ block_height: 10, creator_public_key: 'B62a', current_version: '4.0.0', proposed_version: '4.0.1' }),
      expect.objectContaining({ block_height: 11, creator_public_key: 'B62b', proposed_version: null }),
    ]);
    expect(out[0].block_time).toBe(new Date(1797288930000 + 10 * 180000).toISOString());
  });

  it('surfaces GraphQL errors, e.g. a node older than 4.0.5', () => {
    expect(() =>
      parseBestChain({ errors: [{ message: "Field 'currentProtocolVersion' is not defined on type 'Block'" }] })
    ).toThrow(/not defined/);
  });

  it('rejects a response without bestChain', () => {
    expect(() => parseBestChain({ data: { bestChain: null } })).toThrow(/bestChain/);
  });
});

describe('parseExpectedVersion', () => {
  it('accepts x.y.z, treats empty as unset, rejects junk', () => {
    expect(parseExpectedVersion(' 4.0.1 ')).toBe('4.0.1');
    expect(parseExpectedVersion(undefined)).toBeNull();
    expect(parseExpectedVersion('')).toBeNull();
    expect(() => parseExpectedVersion('4.0')).toThrow(/4\.0\.1/);
  });
});

describe('summarizeSignals', () => {
  const producers = new Map([
    ['A', bp('A', 0.3, 0.4)],
    ['B', bp('B', 0.2, 0.25)],
    ['C', bp('C', 0.1, null, false)],
  ]);

  it("judges a producer by its highest block, not its older ones", () => {
    const s = summarizeSignals(
      [block(1, 'A', null), block(5, 'A', '4.0.1'), block(3, 'A', null), block(2, 'B', '4.0.1'), block(4, 'B', null)],
      producers,
      '4.0.1',
      null
    );
    const a = s.producers.find((p) => p.creator_public_key === 'A')!;
    const b = s.producers.find((p) => p.creator_public_key === 'B')!;
    expect(a).toMatchObject({ latest_proposed_version: '4.0.1', latest_block_height: 5, blocks_seen: 3, signals_expected: true });
    expect(b).toMatchObject({ latest_proposed_version: null, latest_block_height: 4, signals_expected: false });
    expect(s.producers_signaling_expected).toBe(1);
    expect(s).toMatchObject({ blocks_seen: 5, lowest_height: 1, highest_height: 5 });
  });

  it('sums stake of signalling producers; inactive ones add no active stake', () => {
    const s = summarizeSignals(
      [block(1, 'A', '4.0.1'), block(2, 'B', '4.0.2'), block(3, 'C', '4.0.1')],
      producers,
      '4.0.1',
      null
    );
    expect(s.active_stake_signaling_expected).toBeCloseTo(0.4);
    expect(s.total_stake_signaling_expected).toBeCloseTo(0.4);
    expect(s.producers_signaling_expected).toBe(2);
  });

  it('lists creators missing from the ledger with null stake, last', () => {
    const s = summarizeSignals([block(1, 'Z', '4.0.1'), block(2, 'A', '4.0.1')], producers, '4.0.1', null);
    expect(s.producers.map((p) => p.creator_public_key)).toEqual(['A', 'Z']);
    expect(s.producers[1].percent_total_stake).toBeNull();
    expect(s.total_stake_signaling_expected).toBeCloseTo(0.3);
  });

  it('counts nothing when no expected version is configured', () => {
    const s = summarizeSignals([block(1, 'A', '4.0.1')], producers, null, null);
    expect(s.producers[0].signals_expected).toBeNull();
    expect(s.producers_signaling_expected).toBe(0);
    expect(s.active_stake_signaling_expected).toBe(0);
  });

  it('handles no blocks', () => {
    const s = summarizeSignals([], producers, '4.0.1', null);
    expect(s).toMatchObject({ producers: [], blocks_seen: 0, lowest_height: null, highest_height: null });
  });
});

describe('renderSignalSection', () => {
  const producers = new Map([['B62qA', bp('B62qA', 0.3, 0.4)]]);

  it('shows per-producer signals and the stake signalling', () => {
    const html = renderSignalSection(
      summarizeSignals([block(1, 'B62qA', '4.0.1'), block(2, 'B62qB', null)], producers, '4.0.1', '2026-12-14T10:00:00.000Z')
    );
    expect(html).toContain('Block Producer Signals');
    expect(html).toContain('Signals upgrade');
    expect(html).toContain('Not signalling');
    expect(html).toContain('1 / 2');
    expect(html).toContain('40.00%');
    expect(html).toContain('last poll 2026-12-14 10:00:00 UTC');
  });

  it('renders dashes and a note when no expected version is set', () => {
    const html = renderSignalSection(summarizeSignals([block(1, 'B62qA', '4.0.1')], producers, null, null));
    expect(html).toContain('EXPECTED_PROTOCOL_VERSION is not set');
    expect(html).toContain('badge-neutral">Signalling');
    // Per-producer stake still shows; only the "signalling" totals are undefined.
    expect(html).toContain('40.00%');
    expect(html).toMatch(/Active Stake Signalling<\/div>\s*<div class="value">&mdash;/);
  });

  it('escapes values that came from the network', () => {
    const html = renderSignalSection(summarizeSignals([block(1, '<script>x', '4.0.1')], new Map(), '4.0.1', null));
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;script&gt;x');
  });

  it('is absent from the dashboard unless signals are passed', () => {
    const stake = { upgradedActiveStakePercent: 0, totalActiveStakePercent: 0, upgradedTotalStakePercent: 0, lastSync: null };
    expect(renderDashboard([], 85, stake)).not.toContain('Block Producer Signals');
    const summary = summarizeSignals([], producers, '4.0.1', null);
    expect(renderDashboard([], 85, stake, false, summary)).toContain('Block Producer Signals');
  });
});
