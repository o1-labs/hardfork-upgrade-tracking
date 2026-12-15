import {
  formatVersion,
  parseBestChain,
  parseExpectedVersion,
  summarizeSignals,
} from '../src/utils/protocol-signals';
import { renderDashboard, BlockProducerRow, SignalViewData } from '../src/templates';
import { combineRows, summarizeAgreement } from '../src/services/combined-rows';
import { resolveView, parseDefaultView } from '../src/utils/view-mode';
import { SignalSummary } from '../src/types/block-signal';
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

const STAKE = { upgradedActiveStakePercent: 0.1, totalActiveStakePercent: 1, upgradedTotalStakePercent: 0.05, lastSync: null };

function reportRow(key: string | null, upgraded: boolean, activePct: number | null = null): BlockProducerRow {
  return {
    block_producer_public_key: key,
    upgraded,
    total_stake: null,
    num_delegators: null,
    percent_total_stake: activePct,
    percent_total_active_stake: activePct,
    is_active: activePct === null ? null : true,
    commits: ['abcdef1234567890'],
    timestamp: '2026-12-14T10:00:00.000Z',
    max_observed_block_height: 1,
    peer_count: 3,
    peer_id: `peer-${key}`,
  };
}

function viewData(view: SignalViewData['view'], summary: SignalSummary, reports: BlockProducerRow[] = [], validCommitCount = 1): SignalViewData {
  return { view, summary, combined: combineRows(reports, summary), validCommitCount, source: 'dev.minataur.net' };
}

describe('view selection', () => {
  it('only offers node reports when signals are off', () => {
    expect(resolveView('signals', 'signals', false)).toBe('reports');
  });

  it('takes ?view= when valid, else the default', () => {
    expect(resolveView('both', 'signals', true)).toBe('both');
    expect(resolveView('nonsense', 'signals', true)).toBe('signals');
    expect(resolveView(undefined, 'reports', true)).toBe('reports');
  });

  it('defaults to signals and rejects a misspelled DEFAULT_VIEW', () => {
    expect(parseDefaultView(undefined)).toBe('signals');
    expect(parseDefaultView(' Both ')).toBe('both');
    expect(() => parseDefaultView('signal')).toThrow(/DEFAULT_VIEW/);
  });
});

describe('combineRows', () => {
  const producers = new Map([['A', bp('A', 0.3, 0.4)], ['B', bp('B', 0.2, 0.25)]]);
  const summary = summarizeSignals([block(1, 'A', '4.0.1'), block(2, 'B', null)], producers, '4.0.1', null);

  it('joins both sources per producer and names who knows what', () => {
    const rows = combineRows([reportRow('A', true, 0.4), reportRow('C', true, 0.1), reportRow(null, true)], summary);
    const byKey = Object.fromEntries(rows.map((r) => [r.block_producer_public_key, r]));
    expect(Object.keys(byKey).sort()).toEqual(['A', 'B', 'C']); // keyless report dropped
    expect(byKey.A).toMatchObject({ signal_status: 'upgraded', report_status: 'upgraded', agreement: 'both' });
    expect(byKey.B).toMatchObject({ signal_status: 'not_upgraded', report_status: 'none', agreement: 'neither' });
    expect(byKey.C).toMatchObject({ signal_status: 'none', report_status: 'upgraded', agreement: 'report_only', percent_total_active_stake: 0.1 });
    expect(rows.map((r) => r.block_producer_public_key)).toEqual(['A', 'B', 'C']); // by active stake
  });

  it('marks a producer that signals but reports an old commit as signal-only', () => {
    const [a] = combineRows([reportRow('A', false, 0.4)], summary);
    expect(a.agreement).toBe('signal_only');
  });

  it('sums producers and active stake per agreement bucket', () => {
    const agg = summarizeAgreement(combineRows([reportRow('A', true, 0.4)], summary));
    expect(agg.both).toEqual({ producers: 1, active_stake: 0.4 });
    expect(agg.neither.producers).toBe(1);
    expect(agg.neither.active_stake).toBeCloseTo(0.25);
  });
});

describe('dashboard views', () => {
  const producers = new Map([['B62qA', bp('B62qA', 0.3, 0.4)]]);
  const summary = summarizeSignals([block(1, 'B62qA', '4.0.1'), block(2, 'B62qB', null)], producers, '4.0.1', '2026-12-14T10:00:00.000Z');

  it('renders the node-report page alone when signals are off', () => {
    const html = renderDashboard([], 85, STAKE);
    expect(html).not.toContain('class="view-switch"');
    expect(html).toContain('id="stats-table"');
    expect(html).toContain('Stake Distribution');
  });

  it('leads with signals in the signals view', () => {
    const html = renderDashboard([], 85, STAKE, false, viewData('signals', summary));
    expect(html).toContain('class="view-switch"');
    expect(html).toMatch(/href="\?view=signals" class="active"/);
    expect(html).toContain('Active Stake Signalling 4.0.1');
    expect(html).toContain('Signals 4.0.1');
    expect(html).toContain('No signal');
    expect(html).toContain('read from dev.minataur.net');
    expect(html).toContain('last poll 2026-12-14 10:00:00 UTC');
    expect(html).toContain('id="view-table"');
    expect(html).not.toContain('id="stats-table"');
    expect(html).toMatch(/Producers Signalling<\/div>\s*<div class="value">1</);
  });

  it('keeps the original page in the reports view, with the switcher', () => {
    const html = renderDashboard([reportRow('B62qA', true, 0.4)], 85, STAKE, false, viewData('reports', summary));
    expect(html).toMatch(/href="\?view=reports" class="active"/);
    expect(html).toContain('id="stats-table"');
    expect(html).toContain('Stake Distribution');
    expect(html).not.toContain('id="view-table"');
  });

  it('shows both sources and their agreement in the both view', () => {
    const html = renderDashboard([reportRow('B62qA', true, 0.4)], 85, STAKE, false, viewData('both', summary, [reportRow('B62qA', true, 0.4)]));
    expect(html).toContain('On-chain Signal');
    expect(html).toContain('Node Reports');
    expect(html).toMatch(/Upgraded by Both<\/div>\s*<div class="value">1</);
    expect(html).toContain('Not reporting');
    expect(html).not.toContain('No valid commits are configured');
  });

  it('explains a zero node-report figure when no valid commits are configured', () => {
    const html = renderDashboard([], 85, STAKE, false, viewData('both', summary, [], 0));
    expect(html).toContain('No valid commits are configured');
  });

  it('renders dashes and a note when no expected version is set', () => {
    const noExpected = summarizeSignals([block(1, 'B62qA', '4.0.1')], producers, null, null);
    const html = renderDashboard([], 85, STAKE, false, viewData('signals', noExpected));
    expect(html).toContain('EXPECTED_PROTOCOL_VERSION is not set');
    expect(html).toContain('Proposed Protocol Versions');
    expect(html).toContain('40.00%'); // per-producer stake still shows
    expect(html).toMatch(/Signalling Active Stake<\/div>\s*<div class="value">&mdash;/);
  });

  it('escapes values that came from the network', () => {
    const evil = summarizeSignals([block(1, '<script>x', '4.0.1')], new Map(), '4.0.1', null);
    for (const view of ['signals', 'both'] as const) {
      const html = renderDashboard([], 85, STAKE, false, viewData(view, evil));
      expect(html).not.toContain('<script>x');
      expect(html).toContain('&lt;script&gt;x');
    }
  });
});
