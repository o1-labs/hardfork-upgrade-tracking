import { statsService } from './stats-service';
import { blockProducerService } from './block-producer-service';
import { groupByBlockProducer, computeStakeStats } from './block-producer-rows';
import { renderDashboard, EnrichedNodeStats, SignalViewData } from '../templates';
import { signalService, signalConfig } from './signal-service';
import { combineRows } from './combined-rows';
import { validCommitRepository } from '../repositories/valid-commit-repository';
import { DashboardView, resolveView } from '../utils/view-mode';

export const dashboardService = {
  async render(releasePercentage: number, includeNonBp: boolean = false, requestedView?: unknown): Promise<string> {
    const stats = await statsService.getAll();
    const blockProducers = await blockProducerService.getAll();
    const lastSync = await blockProducerService.getLastSyncTime();

    // Create a map of block producer data by public key
    const bpMap = new Map(blockProducers.map(bp => [bp.public_key, bp]));

    // Enrich node stats with block producer data
    const enrichedStats: EnrichedNodeStats[] = stats.map(s => {
      const bp = s.block_producer_public_key ? bpMap.get(s.block_producer_public_key) : null;
      return {
        ...s,
        total_stake: bp?.total_stake ?? null,
        num_delegators: bp?.num_delegators ?? null,
        percent_total_stake: bp?.percent_total_stake ?? null,
        percent_total_active_stake: bp?.percent_total_active_stake ?? null,
        is_active: bp?.is_active ?? null,
      };
    });

    // Collapse to one row per block producer (folds restart duplicates). Nodes
    // with no BP key are dropped unless includeNonBp is set, in which case they
    // get one row each keyed by peer_id. Stake stats are then derived from those
    // rows — keyless rows carry no stake, so they never affect the totals.
    const rows = groupByBlockProducer(enrichedStats, includeNonBp);
    const stakeStats = computeStakeStats(rows, lastSync);

    // Producer signals are present only when configured; then the request picks
    // which evidence leads (signals, node reports, or both joined per producer).
    let signalView: SignalViewData | null = null;
    if (signalService.enabled()) {
      const view: DashboardView = resolveView(requestedView, signalConfig.defaultView, true);
      const summary = await signalService.getSummary();
      signalView = {
        view,
        summary,
        combined: view === 'both' ? combineRows(rows, summary) : [],
        validCommitCount: view === 'both' ? (await validCommitRepository.getAllHashes()).size : 0,
        source: signalService.sourceHost(),
      };
    }

    return renderDashboard(rows, releasePercentage, stakeStats, includeNonBp, signalView);
  },
};
