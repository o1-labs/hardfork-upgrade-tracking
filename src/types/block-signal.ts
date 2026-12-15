/** One block from a node's best chain, with the protocol version its producer signalled. */
export interface BlockSignal {
  state_hash: string;
  block_height: number;
  creator_public_key: string;
  /** Version the block was produced under, `transaction.network.patch`. */
  current_version: string;
  /** Version the producer signalled, `transaction.network.patch`, or null when it signalled none. */
  proposed_version: string | null;
  block_time: string;
}

/** What a block producer signals, folded over every block of theirs we have seen. */
export interface ProducerSignal {
  creator_public_key: string;
  /** Proposed version of the producer's highest block: their current signal. */
  latest_proposed_version: string | null;
  latest_block_height: number;
  latest_block_time: string;
  blocks_seen: number;
  /** True when the latest signal equals the expected version; null when none is configured. */
  signals_expected: boolean | null;
  percent_total_stake: number | null;
  percent_total_active_stake: number | null;
  is_active: boolean | null;
}

export interface SignalSummary {
  expected_version: string | null;
  producers: ProducerSignal[];
  producers_signaling_expected: number;
  /** Fractions in [0,1], like every other stake figure in this app. */
  active_stake_signaling_expected: number;
  total_stake_signaling_expected: number;
  blocks_seen: number;
  lowest_height: number | null;
  highest_height: number | null;
  last_poll: string | null;
}
