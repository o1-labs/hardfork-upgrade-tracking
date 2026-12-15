import { BlockSignal, ProducerSignal, SignalSummary } from '../types/block-signal';
import { BlockProducer } from '../types/block-producer';

/**
 * GraphQL query for the blocks a node keeps in its transition frontier.
 *
 * `proposedProtocolVersion` is the version a block producer signals for the
 * next upgrade (daemon 4.0.5+, `--proposed-protocol-version`). It travels in the
 * block header outside the protocol state, so it is not proven — a producer can
 * signal anything — but it is the producer's own statement of intent and is the
 * same for every block of theirs until they change it.
 */
export const BEST_CHAIN_QUERY = `query BestChainSignals($maxLength: Int) {
  bestChain(maxLength: $maxLength) {
    stateHash
    protocolState {
      consensusState { blockHeight }
      blockchainState { date }
    }
    creatorAccount { publicKey }
    currentProtocolVersion { transaction network patch }
    proposedProtocolVersion { transaction network patch }
  }
}`;

interface GqlVersion {
  transaction: number;
  network: number;
  patch: number;
}

export function formatVersion(v: GqlVersion | null | undefined): string | null {
  if (!v) return null;
  return `${v.transaction}.${v.network}.${v.patch}`;
}

/**
 * Turn a `bestChain` GraphQL response into block signals. Throws on GraphQL
 * errors — most usefully "Field 'proposedProtocolVersion' is not defined",
 * which means the node is older than 4.0.5 and cannot report signals at all.
 */
export function parseBestChain(body: any): BlockSignal[] {
  if (body?.errors?.length) {
    throw new Error(`GraphQL error: ${body.errors.map((e: any) => e.message).join('; ')}`);
  }
  const chain = body?.data?.bestChain;
  if (!Array.isArray(chain)) {
    throw new Error('GraphQL response has no data.bestChain (node may still be bootstrapping)');
  }
  return chain.map((b: any) => ({
    state_hash: b.stateHash,
    block_height: parseInt(b.protocolState.consensusState.blockHeight, 10),
    creator_public_key: b.creatorAccount.publicKey,
    current_version: formatVersion(b.currentProtocolVersion) as string,
    proposed_version: formatVersion(b.proposedProtocolVersion),
    block_time: new Date(parseInt(b.protocolState.blockchainState.date, 10)).toISOString(),
  }));
}

/**
 * Accept "4.0.1" or "4.0.1" with surrounding whitespace; anything else is a
 * misconfiguration, so it is reported rather than silently matching nothing.
 */
export function parseExpectedVersion(value: string | undefined): string | null {
  const v = (value ?? '').trim();
  if (!v) return null;
  if (!/^\d+\.\d+\.\d+$/.test(v)) {
    throw new Error(`EXPECTED_PROTOCOL_VERSION must look like 4.0.1, got "${v}"`);
  }
  return v;
}

/**
 * Fold block signals into one entry per producer and compute how much stake
 * signals the expected version.
 *
 * A producer's signal is the proposed version on their highest block seen, so a
 * producer who upgrades (or stops signalling) is judged on what they do now,
 * not on older blocks. Stake comes from the uploaded staking ledger
 * (`block_producers`), keyed by the creator's public key; a creator missing from
 * it is listed with null stake and adds nothing to the stake totals.
 */
export function summarizeSignals(
  blocks: BlockSignal[],
  producers: Map<string, BlockProducer>,
  expectedVersion: string | null,
  lastPoll: string | null
): SignalSummary {
  const byCreator = new Map<string, ProducerSignal>();
  let lowest: number | null = null;
  let highest: number | null = null;

  for (const b of blocks) {
    lowest = lowest === null ? b.block_height : Math.min(lowest, b.block_height);
    highest = highest === null ? b.block_height : Math.max(highest, b.block_height);

    let p = byCreator.get(b.creator_public_key);
    if (!p) {
      const bp = producers.get(b.creator_public_key);
      p = {
        creator_public_key: b.creator_public_key,
        latest_proposed_version: b.proposed_version,
        latest_block_height: b.block_height,
        latest_block_time: b.block_time,
        blocks_seen: 0,
        signals_expected: null,
        percent_total_stake: bp?.percent_total_stake ?? null,
        percent_total_active_stake: bp?.percent_total_active_stake ?? null,
        is_active: bp?.is_active ?? null,
      };
      byCreator.set(b.creator_public_key, p);
    }
    p.blocks_seen++;
    if (b.block_height >= p.latest_block_height) {
      p.latest_block_height = b.block_height;
      p.latest_block_time = b.block_time;
      p.latest_proposed_version = b.proposed_version;
    }
  }

  let signaling = 0;
  let activeStake = 0;
  let totalStake = 0;
  const list = Array.from(byCreator.values());
  for (const p of list) {
    if (expectedVersion === null) continue;
    p.signals_expected = p.latest_proposed_version === expectedVersion;
    if (!p.signals_expected) continue;
    signaling++;
    if (p.is_active) activeStake += p.percent_total_active_stake || 0;
    totalStake += p.percent_total_stake || 0;
  }

  // Biggest stake first; producers missing from the ledger go last.
  list.sort((a, b) => (b.percent_total_stake ?? -1) - (a.percent_total_stake ?? -1));

  return {
    expected_version: expectedVersion,
    producers: list,
    producers_signaling_expected: signaling,
    active_stake_signaling_expected: activeStake,
    total_stake_signaling_expected: totalStake,
    blocks_seen: blocks.length,
    lowest_height: lowest,
    highest_height: highest,
    last_poll: lastPoll,
  };
}
