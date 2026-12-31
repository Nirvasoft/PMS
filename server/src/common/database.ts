import { PrismaClient } from '@prisma/client';
import { logger } from './logger';

const isProd = process.env.NODE_ENV === 'production';

/**
 * Ensure the Prisma connection pool has an explicit size and acquire timeout.
 * Values already present in DATABASE_URL (or via DB_POOL_* env) always win.
 */
function buildDatasourceUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (!url.searchParams.has('connection_limit')) {
      url.searchParams.set('connection_limit', process.env.DB_POOL_SIZE || '20');
    }
    if (!url.searchParams.has('pool_timeout')) {
      url.searchParams.set('pool_timeout', process.env.DB_POOL_TIMEOUT || '20');
    }
    return url.toString();
  } catch {
    return raw;
  }
}

export const prisma = new PrismaClient({
  datasourceUrl: buildDatasourceUrl(),
  log: isProd
    ? [
        { level: 'error', emit: 'stdout' },
        { level: 'warn', emit: 'stdout' },
      ]
    : [
        { level: 'query', emit: 'event' },
        { level: 'error', emit: 'stdout' },
        { level: 'warn', emit: 'stdout' },
      ],
});

// Log slow queries in development only
if (!isProd) {
  prisma.$on('query', (e) => {
    if (e.duration > 100) {
      const q = e.query.length > 300 ? `${e.query.slice(0, 300)}...` : e.query;
      logger.warn(`Slow query (${e.duration}ms): ${q}`);
    }
  });
}

export async function connectDatabase(): Promise<void> {
  try {
    await prisma.$connect();
    logger.info('✅ Database connected');
  } catch (error) {
    logger.error('❌ Database connection failed', error);
    process.exit(1);
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
  logger.info('Database disconnected');
}

// ─────────────────────────────────────────────
// MULTI-TENANT RLS HELPERS
// ─────────────────────────────────────────────

const TENANT_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validates that `companyId` is a strict UUID.
 *
 * NOTE: Previously executed session-level `SET app.current_company_id` on a pooled
 * connection outside a transaction, which poisoned unrelated pooled connections and
 * added an unnecessary DB round-trip per request (while the app DB role uses BYPASSRLS).
 * Tenant isolation MUST be enforced via explicit `companyId` predicates in every query,
 * or via transactional `withTenantContext()` (`SET LOCAL`) when PostgreSQL RLS is required.
 */
export async function setTenantContext(companyId: string): Promise<void> {
  if (!TENANT_UUID_REGEX.test(companyId)) {
    throw new Error(`Invalid companyId format: ${companyId}`);
  }
}

/**
 * Execute a callback within a tenant-scoped transaction.
 * Uses transaction-local `set_config(..., true)` (`SET LOCAL`) so the RLS session
 * variable is bound strictly to this transaction's connection and automatically cleared
 * on commit/rollback — never leaking across pooled connections.
 */
export async function withTenantContext<T>(
  companyId: string,
  fn: (tx: Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>) => Promise<T>,
): Promise<T> {
  if (!TENANT_UUID_REGEX.test(companyId)) {
    throw new Error(`Invalid companyId format: ${companyId}`);
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
    return fn(tx);
  });
}
