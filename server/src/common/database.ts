import { AsyncLocalStorage } from 'async_hooks';
import { PrismaClient } from '@prisma/client';
import { logger } from './logger';
import {
  loadTenantConfig,
  isMultiDbEnabled,
  hasOrgDatabase,
  getAllOrgIds,
  getDefaultOrgId,
  getDatabaseUrlForOrg,
  getOrgDatabaseInfo,
} from './tenantConfig';

const isProd = process.env.NODE_ENV === 'production';

/**
 * Ensure the Prisma connection pool has an explicit size and acquire timeout.
 * Values already present in DATABASE_URL (or via DB_POOL_* env) always win.
 */
function buildDefaultDatasourceUrl(): string | undefined {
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

function createPrismaClient(datasourceUrl?: string, label = 'default'): PrismaClient {
  const client = new PrismaClient({
    ...(datasourceUrl ? { datasourceUrl } : {}),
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

  if (!isProd) {
    client.$on('query', (e) => {
      if (e.duration > 100) {
        const q = e.query.length > 300 ? `${e.query.slice(0, 300)}...` : e.query;
        logger.warn(`Slow query [${label}] (${e.duration}ms): ${q}`);
      }
    });
  }

  return client;
}

// ─────────────────────────────────────────────
// MULTI-DATABASE POOL & ASYNC LOCAL STORAGE
// ─────────────────────────────────────────────

const dbContextStorage = new AsyncLocalStorage<{ orgId: string | null }>();
const orgClients = new Map<string, PrismaClient>();
let defaultPrismaInstance: PrismaClient | null = null;

function getDefaultPrisma(): PrismaClient {
  if (!defaultPrismaInstance) {
    defaultPrismaInstance = createPrismaClient(buildDefaultDatasourceUrl(), 'default');
  }
  return defaultPrismaInstance;
}

/**
 * Get (or lazily create) the cached PrismaClient for a specific `orgId`.
 * Falls back to the default `.env` PrismaClient when multi-DB is not configured.
 */
export function getPrismaForOrg(orgId?: string | null): PrismaClient {
  if (orgId && isMultiDbEnabled() && hasOrgDatabase(orgId)) {
    let client = orgClients.get(orgId);
    if (!client) {
      const url = getDatabaseUrlForOrg(orgId);
      const info = getOrgDatabaseInfo(orgId);
      client = createPrismaClient(url, `${orgId}:${info?.database || 'db'}`);
      orgClients.set(orgId, client);
    }
    return client;
  }

  if (!orgId && isMultiDbEnabled()) {
    const fallbackOrgId = getDefaultOrgId();
    if (fallbackOrgId && hasOrgDatabase(fallbackOrgId)) {
      return getPrismaForOrg(fallbackOrgId);
    }
  }

  return getDefaultPrisma();
}

/** Current request / job `orgId` bound in AsyncLocalStorage (or null in single-DB mode) */
export function getCurrentOrgId(): string | null {
  return dbContextStorage.getStore()?.orgId ?? null;
}

/**
 * Execute `fn` with `prisma` transparently routed to the database for `orgId`.
 */
export function runWithDatabase<T>(orgId: string | null, fn: () => T): T {
  return dbContextStorage.run({ orgId }, fn);
}

/**
 * Returns all active database `orgId` keys (`[null]` in single-DB `.env` mode,
 * or `['001', '002', ...]` when `databases.json` is configured).
 */
export function getActiveDatabaseOrgIds(): Array<string | null> {
  return isMultiDbEnabled() ? getAllOrgIds() : [null];
}

function getActivePrisma(): PrismaClient {
  return getPrismaForOrg(getCurrentOrgId());
}

/**
 * Context-aware PrismaClient Proxy.
 * Every existing service importing `prisma` automatically queries the active
 * request's or cron job's database with zero changes to module code.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getActivePrisma();
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

export async function connectDatabase(): Promise<void> {
  loadTenantConfig();

  if (isMultiDbEnabled()) {
    const orgIds = getAllOrgIds();
    let connectedCount = 0;

    for (const orgId of orgIds) {
      const info = getOrgDatabaseInfo(orgId);
      try {
        const client = getPrismaForOrg(orgId);
        await client.$connect();
        connectedCount++;
        logger.info(`✅ Database connected [orgId=${orgId}, db=${info?.database || 'unknown'}]`);
      } catch (error) {
        logger.error(`❌ Database connection failed [orgId=${orgId}, db=${info?.database || 'unknown'}]`, error);
      }
    }

    if (connectedCount === 0) {
      logger.error('❌ No configured databases could be connected. Exiting.');
      process.exit(1);
    }
    return;
  }

  try {
    await getDefaultPrisma().$connect();
    logger.info('✅ Database connected');
  } catch (error) {
    logger.error('❌ Database connection failed', error);
    process.exit(1);
  }
}

export async function disconnectDatabase(): Promise<void> {
  const tasks: Promise<void>[] = [];
  for (const [orgId, client] of orgClients.entries()) {
    tasks.push(
      client.$disconnect().catch((err) => {
        logger.warn(`Failed disconnecting orgId=${orgId}: ${err?.message || err}`);
      }),
    );
  }
  orgClients.clear();

  if (defaultPrismaInstance) {
    tasks.push(defaultPrismaInstance.$disconnect());
    defaultPrismaInstance = null;
  }

  await Promise.allSettled(tasks);
  logger.info('Database disconnected');
}

/**
 * Clear and disconnect a specific org's cached client (useful after hot-reloading databases.json).
 */
export async function resetOrgClient(orgId: string): Promise<void> {
  const existing = orgClients.get(orgId);
  if (existing) {
    orgClients.delete(orgId);
    await existing.$disconnect().catch(() => {});
  }
}

// ─────────────────────────────────────────────
// MULTI-TENANT RLS HELPERS
// ─────────────────────────────────────────────

/**
 * Set the PostgreSQL session variable for RLS tenant isolation.
 */
export async function setTenantContext(companyId: string): Promise<void> {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(companyId)) {
    throw new Error(`Invalid companyId format: ${companyId}`);
  }
  await prisma.$executeRawUnsafe(`SET app.current_company_id = '${companyId}'`);
}

/**
 * Execute a callback within a tenant-scoped transaction.
 */
export async function withTenantContext<T>(
  companyId: string,
  fn: (tx: Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(companyId)) {
      throw new Error(`Invalid companyId format: ${companyId}`);
    }
    await tx.$executeRawUnsafe(`SET LOCAL app.current_company_id = '${companyId}'`);
    return fn(tx);
  });
}
