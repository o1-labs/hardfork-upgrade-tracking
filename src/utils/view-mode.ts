/**
 * Which upgrade evidence the dashboard leads with.
 *  - signals: proposed protocol version on produced blocks (on-chain, every producer)
 *  - reports: stats that nodes send to this tracker (opt-in, commit-hash based)
 *  - both:    the two side by side, joined per block producer
 */
export type DashboardView = 'signals' | 'reports' | 'both';

export const DASHBOARD_VIEWS: DashboardView[] = ['signals', 'reports', 'both'];

export function isDashboardView(value: unknown): value is DashboardView {
  return typeof value === 'string' && (DASHBOARD_VIEWS as string[]).includes(value);
}

/**
 * The view to render for a request. Without signal tracking only node reports
 * exist, so that is the only view; otherwise `?view=` wins, then the configured
 * default.
 */
export function resolveView(requested: unknown, fallback: DashboardView, signalsEnabled: boolean): DashboardView {
  if (!signalsEnabled) return 'reports';
  return isDashboardView(requested) ? requested : fallback;
}

/** DEFAULT_VIEW env value; signals when unset, an error when misspelled. */
export function parseDefaultView(value: string | undefined): DashboardView {
  const v = (value ?? '').trim().toLowerCase();
  if (!v) return 'signals';
  if (!isDashboardView(v)) {
    throw new Error(`DEFAULT_VIEW must be one of ${DASHBOARD_VIEWS.join(', ')}, got "${value}"`);
  }
  return v;
}
