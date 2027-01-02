/**
 * Shared financial rounding & numeric coercion utilities.
 * Centralizes currency-safe 2-decimal rounding so calculations do not drift across modules.
 */

export function toNum(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Round a monetary value to 2 decimal places (standard half-away-from-zero for positive amounts). */
export function round2(value: unknown): number {
  const n = toNum(value, 0);
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
