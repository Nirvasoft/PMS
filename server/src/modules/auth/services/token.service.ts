import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { prisma } from '../../../common/database';
import { redis, scanKeysByPrefix } from '../../../common/redis';
import { config } from '../../../common/config';
import { AppError } from '../../../common/errors';
import { logger } from '../../../common/logger';
import type { JwtPayload, AuthTokens, MfaChallengeResponse } from '../interfaces/auth.interfaces';

export class TokenService {
  /**
   * Issue access + refresh token pair.
   */
  async issueTokens(
    user: { id: string; email: string; companyId: string },
    options: {
      family?: string;
      deviceId?: string;
      rememberMe?: boolean;
      roles?: string[];
      permissions?: string[];
      ipAddress?: string;
      userAgent?: string;
    } = {},
  ): Promise<AuthTokens> {
    const { deviceId, rememberMe = false, roles = [], permissions = [], ipAddress, userAgent } = options;
    const family = options.family || uuidv4();
    const jti = uuidv4();

    // Access token
    const accessPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      companyId: user.companyId,
      sessionId: family,
      roles,
      permissions,
      jti,
    };

    const accessToken = jwt.sign(accessPayload, config.jwt.secret, {
      expiresIn: config.jwt.accessExpiry,
    });

    // Refresh token (raw random bytes, stored as hash)
    const rawRefreshToken = crypto.randomBytes(64).toString('base64url');
    const tokenHash = this.hashToken(rawRefreshToken);
    const ttl = rememberMe ? config.jwt.refreshExpiryLong : config.jwt.refreshExpiry;

    // Store in DB (audit record)
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash,
        family,
        deviceId,
        ipAddress,
        userAgent,
        expiresAt: new Date(Date.now() + ttl * 1000),
      },
    });

    // Store in Redis with an O(1) reverse hash->family index so refresh validation never runs KEYS *
    try {
      await Promise.all([
        redis.set(
          `refresh:${user.id}:${family}`,
          JSON.stringify({ tokenHash, deviceId, rememberMe }),
          'EX',
          ttl,
        ),
        redis.set(`refresh_hash:${tokenHash}`, family, 'EX', ttl),
      ]);
    } catch (err) {
      logger.warn(`Redis refresh token cache write failed: ${(err as Error).message}`);
    }

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: config.jwt.accessExpiry,
      tokenType: 'Bearer',
      rememberMe,
    };
  }

  /**
   * Cache newly rotated tokens briefly by old token hash so concurrent requests
   * with the just-rotated cookie receive the new token pair instead of failing.
   */
  async setRotatedGraceTokens(rawToken: string, tokens: AuthTokens, ttlSeconds = 30): Promise<void> {
    const tokenHash = this.hashToken(rawToken);
    await redis.set(`refresh_grace:${tokenHash}`, JSON.stringify(tokens), 'EX', ttlSeconds);
  }

  async getRotatedGraceTokens(rawToken: string): Promise<AuthTokens | null> {
    const tokenHash = this.hashToken(rawToken);
    const cached = await redis.get(`refresh_grace:${tokenHash}`);
    if (!cached) return null;
    try {
      return JSON.parse(cached) as AuthTokens;
    } catch {
      return null;
    }
  }

  /**
   * Issue a short-lived MFA challenge token
   */
  issueMfaToken(userId: string, email: string, companyId: string, rememberMe = false): MfaChallengeResponse {
    const token = jwt.sign(
      { sub: userId, email, companyId, rememberMe, type: 'mfa' },
      config.jwt.mfaSecret,
      { expiresIn: config.jwt.mfaExpiry },
    );

    return {
      mfaRequired: true,
      mfaToken: token,
      mfaTokenExpiresIn: config.jwt.mfaExpiry,
    };
  }

  /**
   * Verify and decode an MFA token
   */
  verifyMfaToken(token: string): { sub: string; email: string; companyId: string; rememberMe: boolean } {
    try {
      const payload = jwt.verify(token, config.jwt.mfaSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload & {
        sub: string;
        email: string;
        companyId: string;
        rememberMe?: boolean;
        type: string;
      };
      if (payload.type !== 'mfa') {
        throw AppError.invalidMfaCode();
      }
      return {
        sub: payload.sub,
        email: payload.email,
        companyId: payload.companyId,
        rememberMe: payload.rememberMe ?? false,
      };
    } catch {
      throw AppError.invalidMfaCode();
    }
  }

  /**
   * Validate a refresh token. Implements token rotation with reuse detection.
   */
  /**
   * List the user's currently valid sessions. Redis is the source of truth for refresh validity
   * (a refresh token present in DB but missing from Redis is treated as expired).
   */
  async getActiveSessions(userId: string): Promise<Array<{ family: string; deviceId: string | null }>> {
    const sessions: Array<{ family: string; deviceId: string | null }> = [];
    const keys = await scanKeysByPrefix(`refresh:${userId}:`);
    for (const key of keys) {
      const stored = await redis.get(key);
      if (!stored) continue;
      const family = key.split(':').pop();
      if (!family) continue;
      if (await this.isSessionRevoked(family)) continue;
      try {
        const data = JSON.parse(stored) as { deviceId?: string | null };
        sessions.push({ family, deviceId: data.deviceId ?? null });
      } catch {
        sessions.push({ family, deviceId: null });
      }
    }
    return sessions;
  }

  /**
   * Authoritatively resolve the owner (userId, companyId) of a raw refresh token
   * strictly from the database record keyed by SHA-256(rawToken).
   * Never trust unverified JWT payloads from request headers.
   */
  async resolveRefreshTokenOwner(
    rawToken: string,
  ): Promise<{ userId: string; companyId: string } | null> {
    if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
      return null;
    }
    const tokenHash = this.hashToken(rawToken);
    const dbToken = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { select: { id: true, companyId: true } } },
    });
    if (!dbToken || !dbToken.user?.companyId) {
      return null;
    }
    return { userId: dbToken.userId, companyId: dbToken.user.companyId };
  }

  async validateRefreshToken(
    rawToken: string,
    userId: string,
  ): Promise<{ family: string; deviceId: string | null; rememberMe: boolean }> {
    const tokenHash = this.hashToken(rawToken);

    // O(1) Redis lookup via reverse hash->family index (falls back to DB for pre-index legacy tokens)
    let indexedFamily = await redis.get(`refresh_hash:${tokenHash}`);
    let prefetchedDbToken: Awaited<ReturnType<typeof prisma.refreshToken.findUnique>> | undefined;
    if (!indexedFamily) {
      prefetchedDbToken = await prisma.refreshToken.findUnique({ where: { tokenHash } });
      if (prefetchedDbToken && prefetchedDbToken.userId === userId) {
        indexedFamily = prefetchedDbToken.family;
      }
    }

    if (indexedFamily) {
      const stored = await redis.get(`refresh:${userId}:${indexedFamily}`);
      if (stored) {
        const data = JSON.parse(stored) as { tokenHash?: string; deviceId?: string | null; rememberMe?: boolean };
        if (data.tokenHash === tokenHash) {
          let rememberMe = typeof data.rememberMe === 'boolean' ? data.rememberMe : undefined;
          if (rememberMe === undefined) {
            const dbToken = prefetchedDbToken ?? (await prisma.refreshToken.findUnique({ where: { tokenHash } }));
            if (dbToken && dbToken.userId !== userId) {
              logger.warn('Refresh token owner mismatch on cached lookup!', {
                claimedUserId: userId,
                actualUserId: dbToken.userId,
                family: indexedFamily,
              });
              throw AppError.tokenInvalid();
            }
            rememberMe = dbToken
              ? dbToken.expiresAt.getTime() - dbToken.issuedAt.getTime() > config.jwt.refreshExpiry * 1000
              : false;
          }
          return { family: indexedFamily, deviceId: data.deviceId ?? null, rememberMe };
        }
      }
    }

    // Not in Redis — check DB for token reuse attack
    const dbToken = prefetchedDbToken !== undefined
      ? prefetchedDbToken
      : await prisma.refreshToken.findUnique({ where: { tokenHash } });

    if (dbToken) {
      // Mandatory ownership check: a refresh token may NEVER authenticate a different userId
      if (dbToken.userId !== userId) {
        logger.warn('Refresh token owner mismatch detected!', {
          claimedUserId: userId,
          actualUserId: dbToken.userId,
          family: dbToken.family,
        });
        throw AppError.tokenInvalid();
      }

      if (dbToken.expiresAt.getTime() <= Date.now()) {
        throw AppError.tokenExpired();
      }

      if (dbToken.revokedAt) {
        // Allow a 30-second grace window for concurrent requests when a token was just rotated
        const isRecentRotation =
          dbToken.revokeReason === 'rotated' &&
          Date.now() - dbToken.revokedAt.getTime() < 30_000;
        if (isRecentRotation) {
          const rememberMe =
            dbToken.expiresAt.getTime() - dbToken.issuedAt.getTime() > config.jwt.refreshExpiry * 1000;
          return { family: dbToken.family, deviceId: dbToken.deviceId, rememberMe };
        }

        // TOKEN REUSE DETECTED — revoke entire family
        logger.warn('Refresh token reuse detected!', {
          userId,
          family: dbToken.family,
        });
        await this.revokeTokenFamily(dbToken.family, userId);
        throw AppError.tokenReuseDetected();
      }
      // Token exists in DB but not Redis = expired
      throw AppError.tokenExpired();
    }

    throw AppError.tokenInvalid();
  }

  /**
   * Revoke a single refresh token (on logout)
   */
  async revokeRefreshToken(
    rawToken: string,
    userId: string,
    reason = 'logout',
  ): Promise<void> {
    const tokenHash = this.hashToken(rawToken);

    // Remove from Redis in O(1) via hash->family pointer (with DB fallback for legacy tokens)
    let family = await redis.get(`refresh_hash:${tokenHash}`);
    if (!family) {
      const dbRec = await prisma.refreshToken.findFirst({ where: { tokenHash, userId }, select: { family: true } });
      family = dbRec?.family ?? null;
    }
    await redis.del(`refresh_hash:${tokenHash}`);
    if (family) {
      await redis.del(`refresh:${userId}:${family}`);
    }

    // Mark as revoked in DB (scoped to owner)
    await prisma.refreshToken.updateMany({
      where: { tokenHash, userId },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
  }

  /**
   * Revoke all tokens in a family (on reuse detection)
   */
  async revokeTokenFamily(family: string, userId: string): Promise<void> {
    // Remove from Redis
    await redis.del(`refresh:${userId}:${family}`);

    // Revoke in DB (scoped to owner)
    await prisma.refreshToken.updateMany({
      where: { family, userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'token_reuse_detected' },
    });
  }

  /**
   * Revoke all sessions for a user (and immediately blacklist active access-token sessions).
   */
  async revokeAllUserTokens(userId: string): Promise<void> {
    const families = new Set<string>();

    const activeDbTokens = await prisma.refreshToken.findMany({
      where: { userId, revokedAt: null },
      select: { family: true },
    });
    for (const t of activeDbTokens) families.add(t.family);

    // Clear Redis (non-blocking SCAN)
    const keys = await scanKeysByPrefix(`refresh:${userId}:`);
    if (keys.length > 0) {
      const toDelete = [...keys];
      for (const key of keys) {
        const fam = key.split(':').pop();
        if (fam) families.add(fam);
        const stored = await redis.get(key);
        if (stored) {
          try {
            const parsed = JSON.parse(stored) as { tokenHash?: string };
            if (parsed.tokenHash) toDelete.push(`refresh_hash:${parsed.tokenHash}`);
          } catch { /* ignore */ }
        }
      }
      await redis.del(...toDelete);
    }

    // Revoke in DB
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'all_sessions_revoked' },
    });

    // Blacklist every active access-token session immediately
    for (const family of families) {
      await redis.set(`blacklist:session:${family}`, '1', 'EX', config.jwt.accessExpiry);
    }
  }

  /**
   * Revoke all tokens belonging to a specific device and immediately block its active access sessions.
   */
  async revokeDeviceTokens(userId: string, deviceId: string): Promise<string[]> {
    const families = new Set<string>();

    // Collect families from DB tokens for this device
    const dbTokens = await prisma.refreshToken.findMany({
      where: { userId, deviceId, revokedAt: null },
      select: { family: true },
    });
    for (const t of dbTokens) families.add(t.family);

    // Also scan Redis refresh keys (non-blocking SCAN) in case any session matches this deviceId
    const keys = await scanKeysByPrefix(`refresh:${userId}:`);
    for (const key of keys) {
      const stored = await redis.get(key);
      if (!stored) continue;
      try {
        const data = JSON.parse(stored) as { deviceId?: string; tokenHash?: string };
        if (data.deviceId === deviceId) {
          const family = key.split(':').pop();
          if (family) families.add(family);
          await redis.del(key, ...(data.tokenHash ? [`refresh_hash:${data.tokenHash}`] : []));
        }
      } catch { /* ignore malformed entry */ }
    }

    // Revoke in DB
    await prisma.refreshToken.updateMany({
      where: { userId, deviceId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'device_revoked' },
    });

    // Immediately blacklist active access-token sessions for every revoked family
    for (const family of families) {
      await redis.del(`refresh:${userId}:${family}`);
      await redis.set(`blacklist:session:${family}`, '1', 'EX', config.jwt.accessExpiry);
    }

    return Array.from(families);
  }

  /**
   * Immediately revoke a single session family (DB refresh tokens + Redis refresh + access session blacklist).
   */
  async revokeSessionByFamily(userId: string, family: string, reason = 'ip_blocked'): Promise<void> {
    await redis.del(`refresh:${userId}:${family}`);
    await redis.set(`blacklist:session:${family}`, '1', 'EX', config.jwt.accessExpiry);
    await prisma.refreshToken.updateMany({
      where: { userId, family, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
  }

  /**
   * Blacklist an access token in Redis until its natural expiry
   */
  async blacklistAccessToken(jti: string, expiresIn: number): Promise<void> {
    await redis.set(`blacklist:at:${jti}`, '1', 'EX', expiresIn);
  }

  /**
   * Check if an access token is blacklisted
   */
  async isAccessTokenBlacklisted(jti: string): Promise<boolean> {
    const result = await redis.get(`blacklist:at:${jti}`);
    return result !== null;
  }

  /**
   * Check if a session family was explicitly revoked (e.g. device revoked)
   */
  async isSessionRevoked(sessionId: string): Promise<boolean> {
    if (!sessionId) return false;
    const result = await redis.get(`blacklist:session:${sessionId}`);
    return result !== null;
  }

  // ─── Idle Session Lock (screen lock without ending the session) ───

  private static readonly SESSION_LOCK_TTL_SECONDS = 30 * 24 * 60 * 60;

  async lockSession(sessionId: string): Promise<void> {
    if (!sessionId) return;
    await redis.set(`session_lock:${sessionId}`, String(Date.now()), 'EX', TokenService.SESSION_LOCK_TTL_SECONDS);
  }

  async unlockSession(sessionId: string): Promise<void> {
    if (!sessionId) return;
    await redis.del(`session_lock:${sessionId}`, `session_unlock_fail:${sessionId}`);
  }

  async isSessionLocked(sessionId: string): Promise<boolean> {
    if (!sessionId) return false;
    const result = await redis.get(`session_lock:${sessionId}`);
    return result !== null;
  }

  async incrementUnlockFailures(sessionId: string): Promise<number> {
    const key = `session_unlock_fail:${sessionId}`;
    const current = Number(await redis.get(key)) || 0;
    const next = current + 1;
    await redis.set(key, String(next), 'EX', TokenService.SESSION_LOCK_TTL_SECONDS);
    return next;
  }

  /**
   * Verify and decode an access token
   */
  verifyAccessToken(token: string): JwtPayload {
    try {
      const payload = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'] }) as JwtPayload & { type?: string };
      // Pre-MFA challenge tokens must never be accepted as access tokens (even if secrets are shared).
      if (payload.type === 'mfa') throw AppError.tokenInvalid();
      return payload;
    } catch (err) {
      if (err instanceof AppError) throw err;
      if ((err as jwt.JsonWebTokenError).name === 'TokenExpiredError') {
        throw AppError.tokenExpired();
      }
      throw AppError.tokenInvalid();
    }
  }

  /**
   * SHA-256 hash of a token for secure storage / deduplication keys
   */
  hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }
}

export const tokenService = new TokenService();
