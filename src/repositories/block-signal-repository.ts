import { prisma } from '../db';
import { BlockSignal } from '../types/block-signal';
import { BlockProducer } from '../types/block-producer';

const LAST_POLL_KEY = 'signals_last_poll';

export const blockSignalRepository = {
  /** Insert blocks not seen before; returns how many were new. */
  async saveMany(blocks: BlockSignal[]): Promise<number> {
    if (blocks.length === 0) return 0;
    const result = await prisma.blockSignal.createMany({
      data: blocks.map((b) => ({
        stateHash: b.state_hash,
        blockHeight: b.block_height,
        creatorPublicKey: b.creator_public_key,
        currentVersion: b.current_version,
        proposedVersion: b.proposed_version,
        blockTime: new Date(b.block_time),
      })),
      skipDuplicates: true,
    });
    return result.count;
  },

  /** Blocks at or above `minHeight` (all blocks when it is null). */
  async findFromHeight(minHeight: number | null): Promise<BlockSignal[]> {
    const records = await prisma.blockSignal.findMany({
      where: minHeight === null ? undefined : { blockHeight: { gte: minHeight } },
      orderBy: { blockHeight: 'asc' },
    });
    return records.map((r) => ({
      state_hash: r.stateHash,
      block_height: r.blockHeight,
      creator_public_key: r.creatorPublicKey,
      current_version: r.currentVersion,
      proposed_version: r.proposedVersion,
      block_time: r.blockTime.toISOString(),
    }));
  },

  async maxHeight(): Promise<number | null> {
    const r = await prisma.blockSignal.aggregate({ _max: { blockHeight: true } });
    return r._max.blockHeight ?? null;
  },

  /**
   * Staking-ledger entries for the given creators only. The ledger holds every
   * account (65k+ on devnet), while a frontier has a few dozen creators, so this
   * avoids loading the whole table per request.
   */
  async findProducers(publicKeys: string[]): Promise<Map<string, BlockProducer>> {
    if (publicKeys.length === 0) return new Map();
    const records = await prisma.blockProducer.findMany({
      where: { publicKey: { in: publicKeys } },
    });
    return new Map(
      records.map((r) => [
        r.publicKey,
        {
          public_key: r.publicKey,
          total_stake: r.totalStake,
          num_delegators: r.numDelegators,
          is_active: r.isActive,
          percent_total_stake: r.percentTotalStake,
          percent_total_active_stake: r.percentTotalActiveStake,
          upgraded: r.upgraded,
        },
      ])
    );
  },

  async setLastPoll(at: Date): Promise<void> {
    await prisma.syncMetadata.upsert({
      where: { key: LAST_POLL_KEY },
      update: { value: at.toISOString() },
      create: { key: LAST_POLL_KEY, value: at.toISOString() },
    });
  },

  async getLastPoll(): Promise<string | null> {
    const record = await prisma.syncMetadata.findUnique({ where: { key: LAST_POLL_KEY } });
    return record?.value ?? null;
  },
};
