import type { Request } from 'express';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Safely extract a route parameter as a string. */
export function param(req: Request, key: string): string {
  const val = req.params[key];
  return Array.isArray(val) ? String(val[0] ?? '') : String(val ?? '');
}

/** Validate a standard UUID string. */
export function isUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_RE.test(val.trim());
}

/**
 * Parse and clamp pagination query params safely (guards against NaN, negative values,
 * and DoS-sized `limit=9999999`).
 */
export function parsePagination(
  query: Record<string, unknown>,
  options: { defaultLimit?: number; maxLimit?: number } = {},
): { page: number; limit: number; skip: number } {
  const defaultLimit = options.defaultLimit ?? 20;
  const maxLimit = options.maxLimit ?? 200;

  const rawPage = Number.parseInt(String(query.page ?? ''), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? ''), 10);

  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxLimit) : defaultLimit;
  return { page, limit, skip: (page - 1) * limit };
}

/** Canonical Super Admin role check (handles "Super Admin", "super_admin", etc.). */
export function isSuperAdminRoles(roles?: string[] | null): boolean {
  if (!Array.isArray(roles) || roles.length === 0) return false;
  return roles.some((r) => r.trim().toLowerCase().replace(/\s+/g, '_') === 'super_admin');
}

/**
 * Canonical tenant display name formatter.
 * Fixes the bug where `firstName` was dropped whenever `lastName` was present.
 */
export function formatTenantDisplayName(t: {
  tenantType?: string | null;
  companyName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  code?: string | null;
}): string {
  if (t.tenantType && t.tenantType !== 'individual') {
    return (
      t.companyName ||
      [t.firstName, t.lastName].filter(Boolean).join(' ') ||
      t.code ||
      'Unnamed Tenant'
    ).trim();
  }
  const full = [t.firstName, t.lastName]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(' ');
  return full || (t.companyName || '').trim() || (t.code || '').trim() || 'Unnamed Tenant';
}
