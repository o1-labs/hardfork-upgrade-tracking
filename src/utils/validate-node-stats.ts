import { NodeStats } from '../types/node-stats';

// Base58 (Bitcoin alphabet: no 0, O, I, l), as used by libp2p peer ids and
// Mina public keys.
const BASE58 = '[1-9A-HJ-NP-Za-km-z]';

/** libp2p peer id: base58, e.g. `12D3KooW…` (52 chars) or `Qm…` (46 chars). */
const PEER_ID_RE = new RegExp(`^${BASE58}{46,128}$`);
/** Git commit hash: abbreviated up to full SHA-1/SHA-256. */
const COMMIT_HASH_RE = /^[0-9a-fA-F]{7,64}$/;
/** Mina chain id: 32-byte hash as 64 hex chars. */
const CHAIN_ID_RE = /^[0-9a-fA-F]{64}$/;
/** Mina public key: `B62` + base58, 55 chars in total. */
const BP_KEY_RE = new RegExp(`^B62${BASE58}{52}$`);

const TIMESTAMP_MAX_LENGTH = 64;
// The count columns are Postgres `integer`.
const INT_MAX = 2147483647;

export type NodeStatsValidation =
  | { ok: true; stats: NodeStats }
  | { ok: false; errors: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkPattern(errors: string[], field: string, value: unknown, re: RegExp): void {
  if (typeof value !== 'string' || !re.test(value)) {
    errors.push(`${field} is missing or malformed`);
  }
}

function checkCount(errors: string[], field: string, value: unknown): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > INT_MAX) {
    errors.push(`${field} must be a non-negative integer`);
  }
}

/**
 * Validates an untrusted node report. On success returns a NodeStats holding
 * only the known fields; anything else in the payload is dropped (`upgraded`
 * included: the server computes it).
 */
export function validateNodeStats(input: unknown): NodeStatsValidation {
  if (!isRecord(input)) {
    return { ok: false, errors: ['body must be a JSON object'] };
  }

  const errors: string[] = [];
  checkPattern(errors, 'peer_id', input.peer_id, PEER_ID_RE);
  checkPattern(errors, 'commit_hash', input.commit_hash, COMMIT_HASH_RE);
  checkPattern(errors, 'chain_id', input.chain_id, CHAIN_ID_RE);
  checkCount(errors, 'max_observed_block_height', input.max_observed_block_height);
  checkCount(errors, 'peer_count', input.peer_count);

  const timestamp = input.timestamp;
  if (
    typeof timestamp !== 'string' ||
    timestamp.length > TIMESTAMP_MAX_LENGTH ||
    Number.isNaN(new Date(timestamp).getTime())
  ) {
    errors.push('timestamp must be a valid date string');
  }

  // Non-block-producer nodes omit the key (or send null).
  const bpKey = input.block_producer_public_key;
  if (bpKey !== undefined && bpKey !== null) {
    checkPattern(errors, 'block_producer_public_key', bpKey, BP_KEY_RE);
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const stats: NodeStats = {
    max_observed_block_height: input.max_observed_block_height as number,
    commit_hash: input.commit_hash as string,
    chain_id: input.chain_id as string,
    peer_id: input.peer_id as string,
    peer_count: input.peer_count as number,
    timestamp: timestamp as string,
  };
  if (typeof bpKey === 'string') {
    stats.block_producer_public_key = bpKey;
  }
  return { ok: true, stats };
}
