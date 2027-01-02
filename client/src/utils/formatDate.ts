/**
 * Shared local-timezone date formatting utilities.
 * Uses local calendar getters (never UTC `.toISOString().split('T')[0]`) so
 * Asia/Yangon (UTC+6:30) and other non-UTC timezones never shift dates back by 1 day.
 */

export function formatLocalIsoDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function startOfCurrentMonthIso(d: Date = new Date()): string {
  return formatLocalIsoDate(new Date(d.getFullYear(), d.getMonth(), 1));
}

export function formatDisplayDate(
  value?: string | Date | null,
  fallback = '—',
): string {
  if (!value) return fallback;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}
