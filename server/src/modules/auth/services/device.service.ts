import crypto from 'crypto';
import UAParser from 'ua-parser-js';
import { prisma } from '../../../common/database';
import { tokenService } from './token.service';

export class DeviceService {
  /** Fallback deterministic fingerprint when a client doesn't provide one */
  deriveFallbackFingerprint(userAgent: string): string {
    return 'ua_' + crypto.createHash('sha256').update(userAgent || 'unknown').digest('hex').slice(0, 32);
  }

  async upsertDevice(
    userId: string,
    data: { fingerprint?: string; deviceName?: string; userAgent: string; ipAddress: string },
  ) {
    const fingerprint = (data.fingerprint || '').trim() || this.deriveFallbackFingerprint(data.userAgent);
    const ua = new UAParser.UAParser(data.userAgent);
    const browser = ua.getBrowser();
    const os = ua.getOS();
    const rawType = ua.getDevice().type;
    const deviceType = rawType === 'mobile' || rawType === 'tablet' ? rawType : 'desktop';
    const computedName =
      (data.deviceName || '').trim() ||
      `${browser.name || 'Browser'} on ${os.name || 'Unknown OS'}`;
    const osLabel = os.name ? `${os.name} ${os.version || ''}`.trim() : null;
    const browserLabel = browser.name ? `${browser.name} ${browser.version || ''}`.trim() : null;

    const existing = await prisma.userDevice.findUnique({
      where: { uq_device_fingerprint_user: { fingerprint, userId } },
      select: { id: true, isCustomName: true, revokedAt: true },
    });
    const preserveCustomName = Boolean(existing && !existing.revokedAt && existing.isCustomName);

    return prisma.userDevice.upsert({
      where: { uq_device_fingerprint_user: { fingerprint, userId } },
      create: {
        userId,
        fingerprint,
        deviceName: computedName,
        isCustomName: false,
        deviceType,
        os: osLabel,
        browser: browserLabel,
        lastSeenAt: new Date(),
        lastIp: data.ipAddress,
        revokedAt: null,
      },
      update: {
        ...(preserveCustomName ? {} : { deviceName: computedName, isCustomName: false }),
        deviceType,
        lastSeenAt: new Date(),
        lastIp: data.ipAddress,
        os: osLabel || undefined,
        browser: browserLabel || undefined,
        revokedAt: null,
      },
    });
  }

  async touchDevice(deviceId: string, userId: string, ipAddress: string): Promise<void> {
    await prisma.userDevice.updateMany({
      where: { id: deviceId, userId, revokedAt: null },
      data: { lastSeenAt: new Date(), lastIp: ipAddress },
    });
  }

  async isDeviceRevoked(deviceId: string, userId: string): Promise<boolean> {
    const dev = await prisma.userDevice.findFirst({
      where: { id: deviceId, userId },
      select: { id: true, revokedAt: true, isLocked: true, lockedUntil: true },
    });
    if (!dev) return false;
    if (dev.revokedAt) return true;
    if (dev.isLocked) {
      if (dev.lockedUntil && new Date() >= dev.lockedUntil) {
        await prisma.userDevice.update({
          where: { id: dev.id },
          data: { isLocked: false, lockedAt: null, lockedUntil: null, lockedReason: null },
        });
        return false;
      }
      return true;
    }
    return false;
  }

  async checkDeviceLock(
    userId: string,
    fingerprint?: string,
    userAgent?: string,
  ): Promise<{
    locked: boolean;
    autoUnlocked: boolean;
    deviceId?: string;
    deviceName?: string | null;
    lockedReason?: string | null;
    lockedUntil?: Date | null;
  }> {
    const cleanFp = (fingerprint || '').trim() || this.deriveFallbackFingerprint(userAgent || '');
    const existing = await prisma.userDevice.findUnique({
      where: { uq_device_fingerprint_user: { fingerprint: cleanFp, userId } },
      select: { id: true, deviceName: true, isLocked: true, lockedUntil: true, lockedReason: true },
    });
    if (!existing || !existing.isLocked) {
      return { locked: false, autoUnlocked: false };
    }
    if (existing.lockedUntil && new Date() >= existing.lockedUntil) {
      await prisma.userDevice.update({
        where: { id: existing.id },
        data: { isLocked: false, lockedAt: null, lockedUntil: null, lockedReason: null },
      });
      return {
        locked: false,
        autoUnlocked: true,
        deviceId: existing.id,
        deviceName: existing.deviceName,
      };
    }
    return {
      locked: true,
      autoUnlocked: false,
      deviceId: existing.id,
      deviceName: existing.deviceName,
      lockedReason: existing.lockedReason,
      lockedUntil: existing.lockedUntil,
    };
  }

  async getUserDevices(userId: string, currentSessionId?: string, currentFingerprint?: string) {
    const [devices, currentToken] = await Promise.all([
      prisma.userDevice.findMany({
        where: { userId, revokedAt: null },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              profile: { select: { firstName: true, lastName: true } },
              userRoles: {
                where: { role: { name: 'Super Admin', isActive: true } },
                select: { id: true },
              },
            },
          },
        },
        orderBy: { lastSeenAt: 'desc' },
      }),
      currentSessionId
        ? prisma.refreshToken.findFirst({
            where: { userId, family: currentSessionId, deviceId: { not: null } },
            orderBy: { issuedAt: 'desc' },
            select: { deviceId: true },
          })
        : Promise.resolve(null),
    ]);

    const currentDeviceId = currentToken?.deviceId || null;
    const cleanFp = (currentFingerprint || '').trim();

    return devices.map((d) => {
      const fullName = d.user?.profile
        ? `${d.user.profile.firstName} ${d.user.profile.lastName}`.trim()
        : '';
      return {
        ...d,
        user: d.user
          ? {
              id: d.user.id,
              email: d.user.email,
              fullName: fullName || d.user.email,
              isSuperAdmin: (d.user.userRoles?.length ?? 0) > 0,
            }
          : null,
        isCurrent: Boolean(
          (currentDeviceId && d.id === currentDeviceId) ||
          (cleanFp && d.fingerprint === cleanFp),
        ),
      };
    });
  }

  /** Get all active devices across every user in a company (Super Admin view) */
  async getCompanyDevices(
    companyId: string,
    currentUserId: string,
    currentSessionId?: string,
    currentFingerprint?: string,
  ) {
    const [devices, currentToken] = await Promise.all([
      prisma.userDevice.findMany({
        where: {
          revokedAt: null,
          user: { companyId, deletedAt: null },
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              profile: { select: { firstName: true, lastName: true } },
              userRoles: {
                where: { role: { name: 'Super Admin', isActive: true } },
                select: { id: true },
              },
            },
          },
        },
        orderBy: { lastSeenAt: 'desc' },
      }),
      currentSessionId
        ? prisma.refreshToken.findFirst({
            where: { userId: currentUserId, family: currentSessionId, deviceId: { not: null } },
            orderBy: { issuedAt: 'desc' },
            select: { deviceId: true },
          })
        : Promise.resolve(null),
    ]);

    const currentDeviceId = currentToken?.deviceId || null;
    const cleanFp = (currentFingerprint || '').trim();

    return devices.map((d) => {
      const fullName = d.user?.profile
        ? `${d.user.profile.firstName} ${d.user.profile.lastName}`.trim()
        : '';
      const isSelf = d.userId === currentUserId;
      return {
        ...d,
        user: d.user
          ? {
              id: d.user.id,
              email: d.user.email,
              fullName: fullName || d.user.email,
              isSuperAdmin: (d.user.userRoles?.length ?? 0) > 0,
            }
          : null,
        isCurrent: Boolean(
          isSelf &&
          ((currentDeviceId && d.id === currentDeviceId) ||
            (cleanFp && d.fingerprint === cleanFp)),
        ),
      };
    });
  }

  /** Revoke any user's device within the company (Super Admin action) */
  async revokeCompanyDevice(deviceId: string, companyId: string) {
    const device = await prisma.userDevice.findFirst({
      where: { id: deviceId, user: { companyId } },
      select: { id: true, userId: true, fingerprint: true },
    });
    if (!device) return null;

    await prisma.userDevice.update({
      where: { id: device.id },
      data: { revokedAt: new Date() },
    });
    const revokedSessionIds = await tokenService.revokeDeviceTokens(device.userId, device.id);
    return {
      targetUserId: device.userId,
      revokedFingerprints: device.fingerprint ? [device.fingerprint] : [],
      revokedSessionIds,
    };
  }

  async revokeDevice(deviceId: string, userId: string) {
    const device = await prisma.userDevice.findFirst({
      where: { id: deviceId, userId },
      select: { fingerprint: true },
    });
    const result = await prisma.userDevice.updateMany({
      where: { id: deviceId, userId },
      data: { revokedAt: new Date() },
    });
    const revokedSessionIds = await tokenService.revokeDeviceTokens(userId, deviceId);
    return {
      count: result.count,
      revokedFingerprints: device?.fingerprint ? [device.fingerprint] : [],
      revokedSessionIds,
    };
  }

  async revokeOtherDevices(userId: string, currentSessionId?: string, currentFingerprint?: string) {
    const devices = await this.getUserDevices(userId, currentSessionId, currentFingerprint);
    const others = devices.filter((d) => !d.isCurrent);
    if (others.length === 0) {
      return { revokedCount: 0, revokedFingerprints: [] as string[], revokedSessionIds: [] as string[] };
    }

    const otherIds = others.map((d) => d.id);
    const revokedFingerprints = others.map((d) => d.fingerprint).filter(Boolean);
    await prisma.userDevice.updateMany({
      where: { id: { in: otherIds }, userId },
      data: { revokedAt: new Date() },
    });

    const sessionLists = await Promise.all(otherIds.map((id) => tokenService.revokeDeviceTokens(userId, id)));
    const revokedSessionIds = Array.from(new Set(sessionLists.flat()));
    return { revokedCount: otherIds.length, revokedFingerprints, revokedSessionIds };
  }

  async hasExistingDevice(userId: string, fingerprint?: string, userAgent?: string): Promise<boolean> {
    const existing = await this.getExistingDevice(userId, fingerprint, userAgent);
    return Boolean(existing);
  }

  async getExistingDevice(
    userId: string,
    fingerprint?: string,
    userAgent?: string,
  ): Promise<{ id: string; lastIp: string | null } | null> {
    const cleanFp = (fingerprint || '').trim() || this.deriveFallbackFingerprint(userAgent || '');
    const existing = await prisma.userDevice.findUnique({
      where: { uq_device_fingerprint_user: { fingerprint: cleanFp, userId } },
      select: { id: true, lastIp: true, revokedAt: true },
    });
    if (!existing || existing.revokedAt) return null;
    return { id: existing.id, lastIp: existing.lastIp };
  }

  /**
   * Check whether a user can sign in on this device without exceeding maxConcurrentDevices (0 = unlimited).
   * "Active" = devices that currently hold a live (non-revoked, non-expired) session, so devices the user
   * has signed out of no longer count toward the limit. The signing-in device itself is never counted.
   */
  async checkConcurrentDeviceLimit(
    userId: string,
    maxConcurrentDevices: number,
    fingerprint?: string,
    userAgent?: string,
  ): Promise<{ allowed: boolean; activeCount: number; limit: number }> {
    if (!maxConcurrentDevices || maxConcurrentDevices <= 0) {
      return { allowed: true, activeCount: 0, limit: 0 };
    }

    const [existing, liveSessions] = await Promise.all([
      this.getExistingDevice(userId, fingerprint, userAgent),
      tokenService.getActiveSessions(userId),
    ]);

    const activeSessions = new Set<string>();
    for (const s of liveSessions) {
      activeSessions.add(s.deviceId ?? `session:${s.family}`);
    }
    if (existing) activeSessions.delete(existing.id);

    const activeCount = activeSessions.size;
    return {
      allowed: activeCount < maxConcurrentDevices,
      activeCount,
      limit: maxConcurrentDevices,
    };
  }

  /**
   * Immediately enforce a company's maxConcurrentDevices limit across all active non-Super Admin users.
   * For any user exceeding the limit, keeps the `maxConcurrentDevices` most recently active device(s)/session(s)
   * and revokes the oldest excess device(s)/session(s), returning details so callers can push real-time force-logout.
   */
  async enforceCompanyConcurrentDeviceLimit(
    companyId: string,
    maxConcurrentDevices: number,
  ): Promise<Array<{
    userId: string;
    revokedFingerprints: string[];
    revokedSessionIds: string[];
    revokedDeviceCount: number;
  }>> {
    if (!maxConcurrentDevices || maxConcurrentDevices <= 0) {
      return [];
    }

    const users = await prisma.user.findMany({
      where: {
        companyId,
        isActive: true,
        deletedAt: null,
        NOT: {
          userRoles: {
            some: { role: { name: 'Super Admin', isActive: true } },
          },
        },
      },
      select: { id: true },
    });

    const results: Array<{
      userId: string;
      revokedFingerprints: string[];
      revokedSessionIds: string[];
      revokedDeviceCount: number;
    }> = [];

    for (const user of users) {
      const liveSessions = await tokenService.getActiveSessions(user.id);
      if (liveSessions.length <= maxConcurrentDevices) continue;

      const groupMap = new Map<string, { deviceId: string | null; families: string[] }>();
      for (const s of liveSessions) {
        const key = s.deviceId ?? `session:${s.family}`;
        const entry = groupMap.get(key);
        if (entry) {
          entry.families.push(s.family);
        } else {
          groupMap.set(key, { deviceId: s.deviceId, families: [s.family] });
        }
      }

      if (groupMap.size <= maxConcurrentDevices) continue;

      const deviceIds = Array.from(groupMap.values())
        .map((g) => g.deviceId)
        .filter((id): id is string => Boolean(id));
      const allFamilies = liveSessions.map((s) => s.family);

      const [devices, tokens] = await Promise.all([
        deviceIds.length > 0
          ? prisma.userDevice.findMany({
              where: { id: { in: deviceIds }, userId: user.id },
              select: { id: true, fingerprint: true, lastSeenAt: true },
            })
          : Promise.resolve([]),
        allFamilies.length > 0
          ? prisma.refreshToken.findMany({
              where: { userId: user.id, family: { in: allFamilies } },
              select: { family: true, issuedAt: true },
            })
          : Promise.resolve([]),
      ]);

      const deviceById = new Map(devices.map((d) => [d.id, d]));
      const latestIssuedByFamily = new Map<string, number>();
      for (const t of tokens) {
        const ms = t.issuedAt.getTime();
        const prev = latestIssuedByFamily.get(t.family) ?? 0;
        if (ms > prev) latestIssuedByFamily.set(t.family, ms);
      }

      const ranked = Array.from(groupMap.values())
        .map((g) => {
          const dev = g.deviceId ? deviceById.get(g.deviceId) : undefined;
          const familyMaxMs = g.families.reduce(
            (max, f) => Math.max(max, latestIssuedByFamily.get(f) ?? 0),
            0,
          );
          const lastActivityMs = Math.max(dev?.lastSeenAt?.getTime() ?? 0, familyMaxMs);
          return {
            deviceId: g.deviceId,
            fingerprint: dev?.fingerprint ?? null,
            families: g.families,
            lastActivityMs,
          };
        })
        .sort((a, b) => b.lastActivityMs - a.lastActivityMs);

      const toRevoke = ranked.slice(maxConcurrentDevices);
      const revokedFingerprints = new Set<string>();
      const revokedSessionIds = new Set<string>();

      for (const item of toRevoke) {
        if (item.deviceId) {
          await prisma.userDevice.updateMany({
            where: { id: item.deviceId, userId: user.id },
            data: { revokedAt: new Date() },
          });
          const fams = await tokenService.revokeDeviceTokens(user.id, item.deviceId);
          for (const f of fams) revokedSessionIds.add(f);
          if (item.fingerprint) revokedFingerprints.add(item.fingerprint);
        }
        for (const family of item.families) {
          if (!revokedSessionIds.has(family)) {
            await tokenService.revokeSessionByFamily(user.id, family, 'device_limit_exceeded');
            revokedSessionIds.add(family);
          }
        }
      }

      if (revokedSessionIds.size > 0 || revokedFingerprints.size > 0) {
        results.push({
          userId: user.id,
          revokedFingerprints: Array.from(revokedFingerprints),
          revokedSessionIds: Array.from(revokedSessionIds),
          revokedDeviceCount: toRevoke.length,
        });
      }
    }

    return results;
  }

  /** Rename / label any active device in a company (Super Admin) */
  async renameCompanyDevice(deviceId: string, companyId: string, deviceName: string) {
    const existing = await prisma.userDevice.findFirst({
      where: { id: deviceId, revokedAt: null, user: { companyId } },
      select: { id: true },
    });
    if (!existing) return null;
    return prisma.userDevice.update({
      where: { id: existing.id },
      data: { deviceName: deviceName.trim(), isCustomName: true },
    });
  }
}

export const deviceService = new DeviceService();
