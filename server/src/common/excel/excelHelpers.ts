import type ExcelJS from 'exceljs';

/**
 * Shared ExcelJS cell unwrapping and UTC-anchored calendar date parsing helpers.
 * Prevents the classic Asia/Yangon (+06:30) off-by-one-day bug when parsing Excel dates
 * or string dates such as "9/1/2026" / "2026-09-01".
 */

/** Unwrap formula results, richText arrays, and hyperlink objects safely. */
export function unwrapExcelCellValue(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    if ('result' in obj) return unwrapExcelCellValue(obj.result);
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText.map((part: any) => String(part?.text ?? '')).join('');
    }
    if ('text' in obj) return unwrapExcelCellValue(obj.text);
  }
  return v;
}

/** Convert an ExcelJS cell value to a trimmed string (UTC-anchored YYYY-MM-DD for Dates). */
export function excelCellToString(v: ExcelJS.CellValue): string {
  const unwrapped = unwrapExcelCellValue(v);
  if (unwrapped === null || unwrapped === undefined) return '';
  if (unwrapped instanceof Date) {
    if (isNaN(unwrapped.getTime())) return '';
    return `${unwrapped.getUTCFullYear()}-${String(unwrapped.getUTCMonth() + 1).padStart(2, '0')}-${String(unwrapped.getUTCDate()).padStart(2, '0')}`;
  }
  if (typeof unwrapped === 'object') return '';
  return String(unwrapped).trim();
}

/**
 * Parse a raw Excel cell or string date into a UTC-midnight Date matching the displayed
 * calendar date (handles Date objects, Excel serial numbers, YYYY-MM-DD, YYYY/MM/DD, M/D/YYYY).
 * Returns null if blank or unparseable.
 */
export function parseUtcCalendarDate(raw: unknown): Date | null {
  const v = unwrapExcelCellValue(raw);
  if (v === null || v === undefined) return null;

  if (v instanceof Date && !isNaN(v.getTime())) {
    return new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
  }

  if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 2958465) {
    // Excel serial date epoch (1899-12-30 UTC)
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000);
    if (!isNaN(d.getTime())) {
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    }
  }

  if (typeof v === 'string' && v.trim()) {
    const s = v.trim();
    const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (iso) {
      const [, y, m, d] = iso;
      return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    }
    const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slash) {
      const [, m, d, y] = slash;
      return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    }
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      return new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
    }
  }

  return null;
}
