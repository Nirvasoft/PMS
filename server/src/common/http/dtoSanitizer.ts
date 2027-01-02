/**
 * Mass-assignment protection helpers.
 *
 * Request bodies must never be able to set server-controlled keys such as
 * `id` or `companyId` (tenant key). Use `stripServerKeys(dto)` before passing
 * a body to Prisma, and always spread server-controlled keys LAST.
 */
export const SERVER_CONTROLLED_KEYS = [
  'id',
  'companyId',
  'createdAt',
  'updatedAt',
  'deletedAt',
] as const;

export function stripServerKeys<T extends Record<string, unknown>>(
  dto: T | null | undefined,
  extraKeys: readonly string[] = [],
): Partial<T> {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) return {};
  const blocked = new Set<string>([...SERVER_CONTROLLED_KEYS, ...extraKeys]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(dto)) {
    if (!blocked.has(k)) out[k] = v;
  }
  return out as Partial<T>;
}

/** Keep only whitelisted keys (undefined values are dropped). */
export function pickKeys<T extends Record<string, unknown>>(
  dto: T | null | undefined,
  allowed: readonly string[],
): Record<string, unknown> {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) return {};
  const out: Record<string, unknown> = {};
  for (const k of allowed) {
    if (Object.prototype.hasOwnProperty.call(dto, k) && (dto as Record<string, unknown>)[k] !== undefined) {
      out[k] = (dto as Record<string, unknown>)[k];
    }
  }
  return out;
}
