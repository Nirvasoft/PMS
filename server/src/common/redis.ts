import Redis from 'ioredis';
import { config } from './config';
import { logger } from './logger';

// ─── In-Memory Fallback ──────────────────────────────────
// When REDIS_URL is not set, we use a simple Map-based cache
// that mimics the ioredis API surface used in this project.
// This is suitable for single-instance deployments.

const MAX_STORE_ENTRIES = 5000;

class MemoryStore {
  private store = new Map<string, { value: string; expiresAt: number | null }>();

  constructor() {
    // Periodically purge expired keys every 60 seconds so long-running processes do not leak memory
    const timer = setInterval(() => this.purgeExpired(), 60_000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  private purgeExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (entry.expiresAt && now > entry.expiresAt) {
        this.store.delete(key);
      }
    }
  }

  private isExpired(key: string): boolean {
    const entry = this.store.get(key);
    if (!entry) return true;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return true;
    }
    return false;
  }

  async get(key: string): Promise<string | null> {
    const prefixedKey = `${config.redis.prefix}${key}`;
    if (this.isExpired(prefixedKey)) return null;
    return this.store.get(prefixedKey)?.value ?? null;
  }

  async set(key: string, value: string, mode?: string, ttl?: number): Promise<'OK'> {
    const prefixedKey = `${config.redis.prefix}${key}`;
    const expiresAt = mode === 'EX' && ttl ? Date.now() + ttl * 1000 : null;
    if (!this.store.has(prefixedKey) && this.store.size >= MAX_STORE_ENTRIES) {
      this.purgeExpired();
      if (this.store.size >= MAX_STORE_ENTRIES) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
    }
    this.store.set(prefixedKey, { value, expiresAt });
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    let count = 0;
    for (const key of keys) {
      const prefixedKey = `${config.redis.prefix}${key}`;
      if (this.store.delete(prefixedKey)) count++;
    }
    return count;
  }

  async keys(pattern: string): Promise<string[]> {
    // Matches real ioredis semantics: keys() does NOT auto-prefix like get/set/del —
    // callers must include the prefix in `pattern` themselves (see token.service.ts),
    // and the returned keys are raw/prefixed, same as they're stored.
    const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
    const result: string[] = [];
    for (const key of this.store.keys()) {
      if (!this.isExpired(key) && regex.test(key)) {
        result.push(key);
      }
    }
    return result;
  }
}

// ─── Redis / Memory Toggle ──────────────────────────────
const useRedis = !!config.redis.url && config.redis.url !== 'redis://localhost:6379' || process.env.FORCE_REDIS === 'true';

type RedisLike = Pick<Redis, 'get' | 'set' | 'del' | 'keys' | 'quit'>;

let redis: RedisLike;

if (useRedis) {
  const ioredis = new Redis(config.redis.url, {
    keyPrefix: config.redis.prefix,
    connectTimeout: 3000,
    commandTimeout: 3000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: (times: number) => {
      if (times > 5) {
        logger.error('Redis connection failed after 5 retries');
        return null;
      }
      return Math.min(times * 200, 2000);
    },
  });

  ioredis.on('connect', () => logger.info('✅ Redis connected'));
  ioredis.on('error', (err) => logger.error('Redis error:', err.message));

  redis = ioredis;
} else {
  logger.info('⚡ Redis not configured — using in-memory cache (single-instance only)');
  redis = new MemoryStore() as unknown as RedisLike;
}

export const isRedisEnabled = useRedis;
export { redis };

export async function cacheGetOrSet<T>(
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
): Promise<T> {
  try {
    const cached = await redis.get(key);
    if (cached) {
      return JSON.parse(cached) as T;
    }
  } catch (err) {
    logger.warn(`Cache get failed for ${key}: ${(err as Error).message}`);
  }

  const fresh = await fetcher();

  try {
    await redis.set(key, JSON.stringify(fresh), 'EX', ttlSeconds);
  } catch (err) {
    logger.warn(`Cache set failed for ${key}: ${(err as Error).message}`);
  }

  return fresh;
}

/**
 * Non-blocking prefix scan returning UNPREFIXED keys ready for `redis.get` / `redis.del`.
 * Uses `SCAN` (`scanStream`) on Redis so the server never blocks the event loop with `KEYS *`,
 * and falls back to the in-memory store when Redis is disabled.
 */
export async function scanKeysByPrefix(prefix: string): Promise<string[]> {
  const redisPrefix = config.redis.prefix || '';
  const matchPattern = `${redisPrefix}${prefix}*`;
  let matchedKeys: string[] = [];

  if (useRedis && typeof (redis as Redis).scanStream === 'function') {
    matchedKeys = await new Promise<string[]>((resolve, reject) => {
      const found: string[] = [];
      const stream = (redis as Redis).scanStream({ match: matchPattern, count: 100 });
      stream.on('data', (keys: string[]) => {
        if (Array.isArray(keys) && keys.length > 0) {
          found.push(...keys);
        }
      });
      stream.on('end', () => resolve(found));
      stream.on('error', (err) => reject(err));
    });
  } else {
    matchedKeys = await redis.keys(matchPattern);
  }

  return matchedKeys.map((k) =>
    redisPrefix && k.startsWith(redisPrefix) ? k.slice(redisPrefix.length) : k,
  );
}

export async function invalidateCacheByPrefix(prefix: string): Promise<void> {
  try {
    const keys = await scanKeysByPrefix(prefix);
    if (keys.length === 0) return;
    await redis.del(...keys);
  } catch (err) {
    logger.warn(`Cache invalidation failed for ${prefix}: ${(err as Error).message}`);
  }
}

export async function disconnectRedis(): Promise<void> {
  if (useRedis) {
    await (redis as Redis).quit();
    logger.info('Redis disconnected');
  }
}

