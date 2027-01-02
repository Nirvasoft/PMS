import { prisma } from '../../common/database';

export type BillingScheduleType = 'lease_activation' | 'manual' | 'meter_import';

const VALID_SCHEDULE_TYPES = new Set<BillingScheduleType>([
  'lease_activation',
  'manual',
  'meter_import',
]);

export function normalizeScheduleType(
  raw: unknown,
  fallback: BillingScheduleType = 'manual',
): BillingScheduleType {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase() as BillingScheduleType;
    if (VALID_SCHEDULE_TYPES.has(trimmed)) return trimmed;
  }
  return fallback;
}

/**
 * `schedule_type` column and index on `billing_schedules` are declared in `schema.prisma`
 * and managed via Prisma migrations (no runtime request-path DDL).
 */
export async function ensureScheduleTypeColumn(): Promise<void> {
  return;
}

export async function setScheduleTypeByIds(
  ids: string | string[],
  scheduleType: BillingScheduleType,
  client: { $executeRaw: typeof prisma.$executeRaw } = prisma,
): Promise<void> {
  const idList = Array.isArray(ids) ? ids.filter(Boolean) : [ids].filter(Boolean);
  if (idList.length === 0) return;
  await client.$executeRaw`
    UPDATE "billing_schedules"
    SET "schedule_type" = ${scheduleType}
    WHERE "id" = ANY(${idList}::uuid[])
  `;
}

export async function setLeaseDraftScheduleType(
  leaseId: string,
  scheduleType: BillingScheduleType,
  client: { $executeRaw: typeof prisma.$executeRaw } = prisma,
): Promise<void> {
  if (!leaseId) return;
  await client.$executeRaw`
    UPDATE "billing_schedules"
    SET "schedule_type" = ${scheduleType}
    WHERE "lease_id" = ${leaseId}::uuid AND "status" = 'draft'
  `;
}
