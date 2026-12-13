import { prisma } from '../../common/database';

export type BillingScheduleType = 'lease_activation' | 'manual' | 'meter_import';

const VALID_SCHEDULE_TYPES = new Set<BillingScheduleType>([
  'lease_activation',
  'manual',
  'meter_import',
]);

let scheduleTypeColEnsured = false;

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
 * Ensures the `schedule_type` column and index exist on `billing_schedules`
 * without destructive schema pushes. Call before starting a transaction if
 * writing `schedule_type` inside `prisma.$transaction(...)`.
 */
export async function ensureScheduleTypeColumn(): Promise<void> {
  if (scheduleTypeColEnsured) return;
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "billing_schedules" ADD COLUMN IF NOT EXISTS "schedule_type" VARCHAR(50) NOT NULL DEFAULT 'manual'`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "billing_schedules_schedule_type_idx" ON "billing_schedules" ("schedule_type")`,
  );
  scheduleTypeColEnsured = true;
}

export async function setScheduleTypeByIds(
  ids: string | string[],
  scheduleType: BillingScheduleType,
  client: { $executeRaw: typeof prisma.$executeRaw } = prisma,
): Promise<void> {
  const idList = Array.isArray(ids) ? ids.filter(Boolean) : [ids].filter(Boolean);
  if (idList.length === 0) return;
  if (client === prisma) {
    await ensureScheduleTypeColumn();
  }
  await client.$executeRaw`
    UPDATE "billing_schedules"
    SET "schedule_type" = ${scheduleType}
    WHERE "id"::text = ANY(${idList})
  `;
}

export async function setLeaseDraftScheduleType(
  leaseId: string,
  scheduleType: BillingScheduleType,
  client: { $executeRaw: typeof prisma.$executeRaw } = prisma,
): Promise<void> {
  if (!leaseId) return;
  if (client === prisma) {
    await ensureScheduleTypeColumn();
  }
  await client.$executeRaw`
    UPDATE "billing_schedules"
    SET "schedule_type" = ${scheduleType}
    WHERE "lease_id" = ${leaseId}::uuid AND "status" = 'draft'
  `;
}
