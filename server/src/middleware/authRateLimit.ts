/**
 * Auth & MFA Rate Limiters
 *
 * Uses RedisStore when REDIS_URL is configured (multi-instance production),
 * and automatically falls back to in-memory store in local development.
 * Thresholds are environment-aware so local dev testing is smooth while
 * production strictly blocks brute-force and credential stuffing attacks.
 */
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import type Redis from 'ioredis';
import { redis, isRedisEnabled } from '../common/redis';

const isProd = process.env.NODE_ENV === 'production';

function buildStore(prefix: string) {
  if (!isRedisEnabled) return undefined; // default MemoryStore for local dev
  const ioredis = redis as unknown as Redis;
  return new RedisStore({
    prefix: `rl:${prefix}:`,
    sendCommand: (...args: string[]) => ioredis.call(args[0], ...args.slice(1)) as any,
  });
}

function createAuthLimiter(opts: {
  name: string;
  windowMs: number;
  prodMax: number;
  devMax: number;
  message: string;
}) {
  return rateLimit({
    windowMs: opts.windowMs,
    max: isProd ? opts.prodMax : opts.devMax,
    standardHeaders: true,
    legacyHeaders: false,
    store: buildStore(opts.name),
    keyGenerator: (req) => req.requestContext?.ipAddress || req.ip || 'unknown',
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        errors: [{ code: 'RATE_LIMIT_EXCEEDED', message: opts.message }],
      });
    },
  });
}

/** Login attempts per IP */
export const loginRateLimiter = createAuthLimiter({
  name: 'auth_login',
  windowMs: 15 * 60 * 1000,
  prodMax: 20,
  devMax: 100,
  message: 'Too many login attempts. Please try again in 15 minutes.',
});

/** 6-digit MFA code verification attempts per IP */
export const mfaVerifyRateLimiter = createAuthLimiter({
  name: 'auth_mfa',
  windowMs: 15 * 60 * 1000,
  prodMax: 10,
  devMax: 50,
  message: 'Too many MFA verification attempts. Please try again later.',
});

/** Password reset & email verification endpoints per IP */
export const authSensitiveRateLimiter = createAuthLimiter({
  name: 'auth_sensitive',
  windowMs: 15 * 60 * 1000,
  prodMax: 10,
  devMax: 60,
  message: 'Too many requests. Please wait a few minutes before retrying.',
});
