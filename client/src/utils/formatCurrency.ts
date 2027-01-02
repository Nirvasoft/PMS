/**
 * System-wide amount & currency formatting helpers.
 * All amounts are always shown in full comma-separated format (never K, M, or B suffixes).
 * Uses cached Intl.NumberFormat instances to avoid per-cell allocation overhead in large tables.
 */

const numberFormatCache = new Map<string, Intl.NumberFormat>();
const currencyFormatCache = new Map<string, Intl.NumberFormat | null>();

function getNumberFormatter(minDecimals: number, maxDecimals: number): Intl.NumberFormat {
  const key = `${minDecimals}:${maxDecimals}`;
  let fmt = numberFormatCache.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: minDecimals,
      maximumFractionDigits: maxDecimals,
    });
    numberFormatCache.set(key, fmt);
  }
  return fmt;
}

function getCurrencyFormatter(curr: string, display: 'symbol' | 'code'): Intl.NumberFormat | null {
  const key = `${curr}:${display}`;
  if (currencyFormatCache.has(key)) {
    return currencyFormatCache.get(key) ?? null;
  }
  try {
    const fmt = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: curr,
      currencyDisplay: display === 'code' ? 'code' : 'symbol',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    currencyFormatCache.set(key, fmt);
    return fmt;
  } catch {
    currencyFormatCache.set(key, null);
    return null;
  }
}

export function formatFullAmount(
  amount: string | number | null | undefined,
  options: { minDecimals?: number; maxDecimals?: number } = {},
): string {
  const num = Number(amount) || 0;
  const { minDecimals = 2, maxDecimals = 2 } = options;
  return getNumberFormatter(minDecimals, maxDecimals).format(num);
}

export function formatCompactAmount(
  amount: string | number | null | undefined,
  options: { minDecimals?: number; maxDecimals?: number } = {},
): string {
  return formatFullAmount(amount, options);
}

export function formatCurrency(
  amount: string | number | null | undefined,
  currency = 'USD',
  display: 'symbol' | 'code' = 'symbol',
): string {
  const num = Number(amount) || 0;
  const curr = currency || 'USD';
  const fmt = getCurrencyFormatter(curr, display);
  return fmt ? fmt.format(num) : `${curr} ${formatFullAmount(num)}`;
}

export function getAdaptiveAmountFontSize(
  text: string,
  variant: 'hero' | 'kpi' = 'kpi',
): string {
  const len = text.length;
  if (variant === 'hero') {
    if (len <= 14) return '1.38rem';
    if (len <= 18) return '1.16rem';
    if (len <= 22) return '1.0rem';
    return '0.88rem';
  }
  if (len <= 12) return '1.05rem';
  if (len <= 16) return '0.9rem';
  if (len <= 20) return '0.78rem';
  return '0.7rem';
}

export function formatFullCurrency(
  amount: string | number | null | undefined,
  currency = 'USD',
  display: 'symbol' | 'code' = 'symbol',
): string {
  return formatCurrency(amount, currency, display);
}
