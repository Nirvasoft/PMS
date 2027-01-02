import { prisma } from './database';

/**
 * Property setup scope schema columns, indexes, and composite uniques are managed
 * via Prisma schema (`schema.prisma`) and versioned migrations rather than runtime
 * request-path DDL (`ALTER TABLE` / `DROP CONSTRAINT`), preventing `ACCESS EXCLUSIVE`
 * lock contention and deadlocks across multi-instance deployments.
 *
 * Retained as a zero-DDL no-op for backward compatibility with existing callers.
 */
export async function ensurePropertySetupScope(): Promise<void> {
  return;
}

export async function resolveEffectivePropertyId(
  companyId: string,
  propertyId?: string | null,
): Promise<string | null> {
  if (propertyId && propertyId.trim()) {
    return propertyId.trim();
  }
  const firstProp = await prisma.property.findFirst({
    where: { companyId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  return firstProp?.id || null;
}
