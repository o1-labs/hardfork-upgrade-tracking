import { validateNodeStats } from '../src/utils/validate-node-stats';

const VALID = {
  max_observed_block_height: 412345,
  commit_hash: '1920a1b2c3d4e5f60718293a4b5c6d7e8f901234',
  chain_id: 'ebfc0123456789abcdef0123456789abcdef0123456789abcdef0123456789ab',
  peer_id: '12D3KooWAbCdEfGhJkLmNpQrStUvWxYz123456789abcdefghijk',
  peer_count: 42,
  timestamp: '2026-12-11T10:05:00.000Z',
  block_producer_public_key: 'B62qrPN5Y5yq8kGE3FbVKbGTdTAJNdtNtB5sNVpxyRwWGcDEhpMzc8g',
};

const XSS = `"><img src=x onerror="window.__xss=1">`;

function rejects(overrides: Record<string, unknown>, field: string): void {
  const result = validateNodeStats({ ...VALID, ...overrides });
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.errors.some(e => e.startsWith(field))).toBe(true);
  }
}

describe('validateNodeStats', () => {
  it('accepts a well-formed block producer report', () => {
    const result = validateNodeStats(VALID);
    expect(result).toEqual({ ok: true, stats: VALID });
  });

  it('accepts a report without a BP key, absent or null', () => {
    const { block_producer_public_key: _omit, ...noKey } = VALID;
    expect(validateNodeStats(noKey)).toEqual({ ok: true, stats: noKey });
    expect(validateNodeStats({ ...noKey, block_producer_public_key: null })).toEqual({ ok: true, stats: noKey });
  });

  it('drops unknown fields, including a client-sent upgraded flag', () => {
    const result = validateNodeStats({ ...VALID, upgraded: true, extra: '<script>' });
    expect(result).toEqual({ ok: true, stats: VALID });
  });

  it('rejects markup in peer_id, commit_hash, chain_id and BP key', () => {
    rejects({ peer_id: `12D3KooW${XSS}` }, 'peer_id');
    rejects({ commit_hash: `deadbeef${XSS}` }, 'commit_hash');
    rejects({ chain_id: `ebfc${XSS}` }, 'chain_id');
    rejects({ block_producer_public_key: `B62q${XSS}` }, 'block_producer_public_key');
  });

  it('rejects malformed identifiers', () => {
    rejects({ peer_id: 'short' }, 'peer_id');
    rejects({ peer_id: '1'.repeat(129) }, 'peer_id');
    rejects({ peer_id: '0OIl'.repeat(13) }, 'peer_id'); // not base58
    rejects({ commit_hash: 'pentest-commit' }, 'commit_hash');
    rejects({ commit_hash: 'a'.repeat(65) }, 'commit_hash');
    rejects({ chain_id: 'ab'.repeat(16) }, 'chain_id');
    rejects({ block_producer_public_key: 'B62qShort' }, 'block_producer_public_key');
    rejects({ block_producer_public_key: 'X' + VALID.block_producer_public_key.slice(1) }, 'block_producer_public_key');
  });

  it('rejects wrong types', () => {
    rejects({ peer_id: 123 }, 'peer_id');
    rejects({ commit_hash: ['deadbeef'] }, 'commit_hash');
    rejects({ block_producer_public_key: 7 }, 'block_producer_public_key');
    rejects({ max_observed_block_height: '100' }, 'max_observed_block_height');
    rejects({ max_observed_block_height: 1.5 }, 'max_observed_block_height');
    rejects({ peer_count: -1 }, 'peer_count');
    rejects({ peer_count: 2 ** 31 }, 'peer_count');
    rejects({ timestamp: 'not a date' }, 'timestamp');
    rejects({ timestamp: 1765447500000 }, 'timestamp');
  });

  it('rejects missing fields and non-object bodies', () => {
    rejects({ peer_id: undefined }, 'peer_id');
    expect(validateNodeStats(null).ok).toBe(false);
    expect(validateNodeStats('string').ok).toBe(false);
    expect(validateNodeStats([VALID]).ok).toBe(false);
  });
});
