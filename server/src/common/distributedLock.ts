/**
 * Distributed Lock Utility for Background Cron Jobs & Schedulers
 *
 * Ensures scheduled tasks execute on AT MOST ONE server instance at a time
 * when horizontally scaled (2+ instances) or during zero-downtime deployment overlaps.
 *
 * Two-tier automatic backend (zero external dependencies):
 *  1. Redis (`SET key token PX ttlMs NX` + Lua compare-and-delete) when REDIS_URL is configured
 *  2. PostgreSQL atomic lease table (`distributed_locks`) when Redis is unavailable or unconfigured,
 *     avoiding pooled-connection leaks that occur with session-level `pg_try_advisory_lock`.
 */
import crypto from 'crypto';
import type Redis from 'ioredis';
import { prisma } from './database';
import { redis, isRedisEnabled } from './redis';
import { logger } from './logger';

const inProcessLocks = new Set<string>();
let pgLockTableReady = false;

const RELEASE_REDIS_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const RENEW_REDIS_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

async function ensurePgLockTable(): Promise<void> {
  if (pgLockTableReady) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS distributed_locks (
      lock_key VARCHAR(128) PRIMARY KEY,
      owner_token VARCHAR(64) NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS distributed_locks_expires_at_idx ON distributed_locks (expires_at);
  `);
  pgLockTableReady = true;
}

export interface LockHandle {
  backend: 'redis' | 'postgres';
  lockKey: string;
  ownerToken: string;
  release: () => Promise<void>;
  renew: (ttlMs: number) => Promise<void>;
}

/**
 * Attempts to acquire a distributed lock for `lockKey` with TTL `ttlMs`.
 * Returns a `LockHandle` if acquired, or `null` if another worker currently holds it.
 */
export async function acquireDistributedLock(
  lockKey: string,
  ttlMs: number,
  options?: {
    forceBackend?: 'redis' | 'postgres';
    db?: Pick<typeof prisma, '$queryRaw' | '$executeRaw' | '$executeRawUnsafe'>;
  },
): Promise<LockHandle | null> {
  const safeTtlMs = Math.max(5_000, Math.floor(ttlMs));
  const ownerToken = crypto.randomBytes(16).toString('hex');
  const useRedisBackend =
    options?.forceBackend === 'redis' ||
    (options?.forceBackend !== 'postgres' && isRedisEnabled);

  if (useRedisBackend) {
    try {
      const ioredis = redis as unknown as Redis;
      const redisKey = `dlock:${lockKey}`;
      const res = await ioredis.set(redisKey, ownerToken, 'PX', safeTtlMs, 'NX');
      if (res !== 'OK') {
        return null;
      }
      // NOTE: ioredis applies `keyPrefix` to EVAL KEYS as well, so pass the UNPREFIXED key here;
      // pre-prefixing made renew/release target `pms:pms:dlock:*` and silently no-op.
      return {
        backend: 'redis',
        lockKey,
        ownerToken,
        renew: async (nextTtlMs: number) => {
          try {
            await ioredis.eval(RENEW_REDIS_LOCK_LUA, 1, redisKey, ownerToken, String(nextTtlMs));
          } catch {
            // Non-fatal
          }
        },
        release: async () => {
          try {
            await ioredis.eval(RELEASE_REDIS_LOCK_LUA, 1, redisKey, ownerToken);
          } catch (err) {
            logger.warn(`Failed to release Redis distributed lock [${lockKey}]: ${(err as Error).message}`);
          }
        },
      };
    } catch (err) {
      logger.warn(`Redis distributed lock failed for [${lockKey}], falling back to PostgreSQL: ${(err as Error).message}`);
    }
  }

  // PostgreSQL atomic lease lock (safe across connection pools and multi-instance deployments)
  const db = options?.db ?? prisma;
  if (!options?.db) {
    await ensurePgLockTable();
  }

  const rows = await db.$queryRaw<Array<{ owner_token: string }>>`
    INSERT INTO distributed_locks (lock_key, owner_token, expires_at, updated_at)
    VALUES (${lockKey}, ${ownerToken}, NOW() + (${safeTtlMs} * INTERVAL '1 millisecond'), NOW())
    ON CONFLICT (lock_key) DO UPDATE
      SET owner_token = EXCLUDED.owner_token,
          expires_at = EXCLUDED.expires_at,
          updated_at = NOW()
    WHERE distributed_locks.expires_at <= NOW()
    RETURNING owner_token
  `;

  if (!rows || rows.length === 0 || rows[0]?.owner_token !== ownerToken) {
    return null;
  }

  return {
    backend: 'postgres',
    lockKey,
    ownerToken,
    renew: async (nextTtlMs: number) => {
      try {
        await db.$executeRaw`
          UPDATE distributed_locks
          SET expires_at = NOW() + (${Math.max(5_000, Math.floor(nextTtlMs))} * INTERVAL '1 millisecond'),
              updated_at = NOW()
          WHERE lock_key = ${lockKey} AND owner_token = ${ownerToken}
        `;
      } catch {
        // Non-fatal
      }
    },
    release: async () => {
      try {
        await db.$executeRaw`
          DELETE FROM distributed_locks
          WHERE lock_key = ${lockKey} AND owner_token = ${ownerToken}
        `;
      } catch (err) {
        logger.warn(`Failed to release PostgreSQL distributed lock [${lockKey}]: ${(err as Error).message}`);
      }
    },
  };
}

/**
 * Executes `fn` only if the distributed lock for `lockKey` is acquired.
 * Automatically renews the lease while `fn` is running and releases it in `finally`.
 */
export async function withDistributedLock<T>(
  lockKey: string,
  ttlMs: number,
  fn: () => Promise<T>,
  options?: {
    forceBackend?: 'redis' | 'postgres';
    db?: Pick<typeof prisma, '$queryRaw' | '$executeRaw' | '$executeRawUnsafe'>;
  },
): Promise<{ acquired: boolean; result?: T }> {
  if (inProcessLocks.has(lockKey)) {
    return { acquired: false };
  }
  inProcessLocks.add(lockKey);

  let handle: LockHandle | null = null;
  let renewTimer: NodeJS.Timeout | null = null;

  try {
    handle = await acquireDistributedLock(lockKey, ttlMs, options);
    if (!handle) {
      logger.debug(`Distributed lock [${lockKey}] held by another instance — skipping`);
      return { acquired: false };
    }

    const renewIntervalMs = Math.max(10_000, Math.floor(ttlMs / 2));
    renewTimer = setInterval(() => {
      handle?.renew(ttlMs).catch(() => {});
    }, renewIntervalMs);
    if (typeof renewTimer.unref === 'function') {
      renewTimer.unref();
    }

    const result = await fn();
    return { acquired: true, result };
  } finally {
    if (renewTimer) clearInterval(renewTimer);
    if (handle) await handle.release();
    inProcessLocks.delete(lockKey);
  }
}
