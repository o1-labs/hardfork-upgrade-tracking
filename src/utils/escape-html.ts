/**
 * Escapes a value for interpolation into HTML text or a double- or
 * single-quoted attribute. Node reports arrive from unauthenticated
 * submitters, so every report field must pass through here before it is
 * written into the dashboard markup.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
