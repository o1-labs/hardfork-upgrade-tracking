import { blockSignalRepository } from '../repositories/block-signal-repository';
import { BEST_CHAIN_QUERY, parseBestChain, parseExpectedVersion, summarizeSignals } from '../utils/protocol-signals';
import { SignalSummary } from '../types/block-signal';
import { parseDefaultView } from '../utils/view-mode';

/**
 * Reads what block producers signal (`proposedProtocolVersion`, daemon 4.0.5+)
 * from a public node's GraphQL and keeps every block it sees.
 *
 * Configuration (all optional; with SIGNAL_GRAPHQL_URL unset the feature is off
 * and the dashboard looks exactly as before):
 *  - SIGNAL_GRAPHQL_URL        node GraphQL endpoint, e.g. https://dev.minataur.net/graphql
 *  - EXPECTED_PROTOCOL_VERSION version that counts as "signalling the upgrade", e.g. 4.0.1
 *  - SIGNAL_POLL_INTERVAL_SEC  how often to poll (default 300)
 *  - SIGNAL_WINDOW_BLOCKS      how many recent blocks the summary covers (default 7140, one epoch)
 *  - DEFAULT_VIEW              dashboard view without ?view=: signals (default), reports or both
 *
 * A node keeps only its last k (290) blocks, ~14 h on mainnet timing, so the
 * poll interval must stay well below that or blocks — and the producers who
 * made them — are missed.
 */
export const signalConfig = {
  graphqlUrl: (process.env.SIGNAL_GRAPHQL_URL || '').trim() || null,
  expectedVersion: parseExpectedVersion(process.env.EXPECTED_PROTOCOL_VERSION),
  pollIntervalSec: parseInt(process.env.SIGNAL_POLL_INTERVAL_SEC || '300', 10),
  windowBlocks: parseInt(process.env.SIGNAL_WINDOW_BLOCKS || '7140', 10),
  defaultView: parseDefaultView(process.env.DEFAULT_VIEW),
};

const FRONTIER_LENGTH = 290;
const FETCH_TIMEOUT_MS = 60_000;

export const signalService = {
  enabled(): boolean {
    return signalConfig.graphqlUrl !== null;
  },

  /** Fetch the node's best chain once and store new blocks. Returns how many were new. */
  async pollOnce(url: string = signalConfig.graphqlUrl as string): Promise<{ fetched: number; inserted: number }> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: BEST_CHAIN_QUERY, variables: { maxLength: FRONTIER_LENGTH } }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GraphQL ${url} -> HTTP ${res.status}`);
    const blocks = parseBestChain(await res.json());
    const inserted = await blockSignalRepository.saveMany(blocks);
    await blockSignalRepository.setLastPoll(new Date());
    return { fetched: blocks.length, inserted };
  },

  /** Poll now and then every SIGNAL_POLL_INTERVAL_SEC; failures are logged and retried next tick. */
  startPolling(): void {
    if (!this.enabled()) return;
    const tick = async () => {
      try {
        const r = await this.pollOnce();
        console.log(`Signal poll: ${r.fetched} blocks fetched, ${r.inserted} new`);
      } catch (error) {
        console.error('Signal poll failed:', error);
      }
    };
    console.log(
      `Polling ${signalConfig.graphqlUrl} for proposed protocol versions every ${signalConfig.pollIntervalSec}s` +
        (signalConfig.expectedVersion ? ` (expecting ${signalConfig.expectedVersion})` : '')
    );
    void tick();
    setInterval(tick, signalConfig.pollIntervalSec * 1000).unref();
  },

  /** Host of the polled node, shown on the dashboard as the signal source. */
  sourceHost(): string | null {
    if (!signalConfig.graphqlUrl) return null;
    try {
      return new URL(signalConfig.graphqlUrl).host;
    } catch {
      return null;
    }
  },

  async getSummary(): Promise<SignalSummary> {
    const top = await blockSignalRepository.maxHeight();
    const minHeight = top === null ? null : top - signalConfig.windowBlocks + 1;
    const blocks = await blockSignalRepository.findFromHeight(minHeight);
    const creators = Array.from(new Set(blocks.map((b) => b.creator_public_key)));
    const producers = await blockSignalRepository.findProducers(creators);
    const lastPoll = await blockSignalRepository.getLastPoll();
    return summarizeSignals(blocks, producers, signalConfig.expectedVersion, lastPoll);
  },
};
