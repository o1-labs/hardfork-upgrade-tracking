import type { BlockProducerRow } from '../templates';
import type { ProducerSignal, SignalSummary } from '../types/block-signal';

/** One source's verdict on a producer: none means that source has nothing on it. */
export type SourceStatus = 'upgraded' | 'not_upgraded' | 'none';

export type Agreement = 'both' | 'signal_only' | 'report_only' | 'neither';

/** A block producer as seen by both sources: on-chain signal and node reports. */
export interface CombinedRow {
  block_producer_public_key: string;
  percent_total_stake: number | null;
  percent_total_active_stake: number | null;
  is_active: boolean | null;
  signal: ProducerSignal | null;
  report: BlockProducerRow | null;
  signal_status: SourceStatus;
  report_status: SourceStatus;
  agreement: Agreement;
}

export interface AgreementBucket {
  producers: number;
  /** Fraction in [0,1]. */
  active_stake: number;
}

export type AgreementSummary = Record<Agreement, AgreementBucket>;

function signalStatus(s: ProducerSignal | null): SourceStatus {
  if (!s) return 'none';
  return s.signals_expected === true ? 'upgraded' : 'not_upgraded';
}

function reportStatus(r: BlockProducerRow | null): SourceStatus {
  if (!r) return 'none';
  return r.upgraded ? 'upgraded' : 'not_upgraded';
}

/**
 * Join node-report rows and producer signals on the block producer key.
 *
 * The two sources cover different producers: signals cover whoever produced a
 * block in the window, reports cover whoever configured a node to send stats.
 * Each row says what each source knows, so a gap ("no reports") is shown as a
 * gap rather than read as "not upgraded". Keyless report rows (seeds/archives
 * under SHOW_NON_BP_NODES) are not block producers and are left out.
 */
export function combineRows(reportRows: BlockProducerRow[], summary: SignalSummary): CombinedRow[] {
  const byKey = new Map<string, CombinedRow>();

  const get = (key: string): CombinedRow => {
    let row = byKey.get(key);
    if (!row) {
      row = {
        block_producer_public_key: key,
        percent_total_stake: null,
        percent_total_active_stake: null,
        is_active: null,
        signal: null,
        report: null,
        signal_status: 'none',
        report_status: 'none',
        agreement: 'neither',
      };
      byKey.set(key, row);
    }
    return row;
  };

  for (const s of summary.producers) {
    const row = get(s.creator_public_key);
    row.signal = s;
    row.percent_total_stake = s.percent_total_stake;
    row.percent_total_active_stake = s.percent_total_active_stake;
    row.is_active = s.is_active;
  }
  for (const r of reportRows) {
    if (!r.block_producer_public_key) continue;
    const row = get(r.block_producer_public_key);
    row.report = r;
    // Both sources read stake from the same ledger; fill it in when only the
    // report side has it.
    row.percent_total_stake ??= r.percent_total_stake;
    row.percent_total_active_stake ??= r.percent_total_active_stake;
    row.is_active ??= r.is_active;
  }

  const rows = Array.from(byKey.values());
  for (const row of rows) {
    row.signal_status = signalStatus(row.signal);
    row.report_status = reportStatus(row.report);
    const sig = row.signal_status === 'upgraded';
    const rep = row.report_status === 'upgraded';
    row.agreement = sig && rep ? 'both' : sig ? 'signal_only' : rep ? 'report_only' : 'neither';
  }

  rows.sort((a, b) => (b.percent_total_active_stake ?? -1) - (a.percent_total_active_stake ?? -1));
  return rows;
}

export function summarizeAgreement(rows: CombinedRow[]): AgreementSummary {
  const out: AgreementSummary = {
    both: { producers: 0, active_stake: 0 },
    signal_only: { producers: 0, active_stake: 0 },
    report_only: { producers: 0, active_stake: 0 },
    neither: { producers: 0, active_stake: 0 },
  };
  for (const r of rows) {
    const b = out[r.agreement];
    b.producers++;
    if (r.is_active) b.active_stake += r.percent_total_active_stake || 0;
  }
  return out;
}
