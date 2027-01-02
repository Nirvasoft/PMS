import crypto from 'crypto';
import { prisma } from '../../../common/database';
import { logger } from '../../../common/logger';
import { emitToCompany, emitToUser, forceLogoutDeviceSockets } from '../../../common/socket';
import { deviceService } from './device.service';
import { auditService, AuthEventType } from './audit.service';
import type { RequestContext } from '../interfaces/auth.interfaces';

export const DEFAULT_PASSWORD_POLICY = {
  minLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true,
  maxAgeDays: 90,
  historyCount: 5,
  maxFailedAttempts: 5,
  lockoutDurationMins: 30,
  sessionTimeoutMins: 480,
  maxConcurrentDevices: 0,
  mfaRequired: false,
};

const SECURITY_ALERT_CODES = [
  { key: 'newDeviceLogin', code: 'security_new_device_login' },
  { key: 'loginFailed', code: 'security_login_failed' },
  { key: 'accountLockout', code: 'security_account_locked' },
  { key: 'passwordChanged', code: 'security_password_changed' },
  { key: 'ipBlocked', code: 'security_ip_blocked' },
] as const;

export class AuthSettingsService {
  async getPublicCompanyInfo() {
    const companies = await prisma.company.findMany({
      where: { isActive: true },
      select: { code: true, name: true, logoUrl: true },
      orderBy: { name: 'asc' },
    });
    return {
      count: companies.length,
      singleCompany: companies.length === 1 ? companies[0] : null,
    };
  }

  async validateCompanyCode(code: unknown) {
    if (!code || typeof code !== 'string') return null;
    const company = await prisma.company.findUnique({
      where: { code: code.toUpperCase().trim() },
      select: { name: true, logoUrl: true },
    });
    return company ? { name: company.name, logoUrl: company.logoUrl } : null;
  }

  async getPasswordPolicyRequirements(companyId: string) {
    const policy = await prisma.passwordPolicy.findUnique({ where: { companyId } });
    if (!policy) return { ...DEFAULT_PASSWORD_POLICY };
    return {
      minLength: policy.minLength,
      requireUppercase: policy.requireUppercase,
      requireLowercase: policy.requireLowercase,
      requireNumber: policy.requireNumber,
      requireSpecial: policy.requireSpecial,
      maxAgeDays: policy.maxAgeDays ?? 0,
      historyCount: policy.historyCount,
      maxFailedAttempts: policy.maxFailedAttempts,
      lockoutDurationMins: policy.lockoutDurationMins,
      sessionTimeoutMins: policy.sessionTimeoutMins,
      maxConcurrentDevices: policy.maxConcurrentDevices,
      mfaRequired: policy.mfaRequired,
    };
  }

  async getPasswordPolicy(companyId: string) {
    const policy = await prisma.passwordPolicy.findUnique({ where: { companyId } });
    return policy ?? DEFAULT_PASSWORD_POLICY;
  }

  async updatePasswordPolicy(
    companyId: string,
    actorUserId: string,
    body: Record<string, unknown>,
    context: RequestContext,
  ) {
    const data: Record<string, unknown> = {};
    if (typeof body.minLength === 'number') data.minLength = body.minLength;
    if (typeof body.requireUppercase === 'boolean') data.requireUppercase = body.requireUppercase;
    if (typeof body.requireLowercase === 'boolean') data.requireLowercase = body.requireLowercase;
    if (typeof body.requireNumber === 'boolean') data.requireNumber = body.requireNumber;
    else if (typeof body.requireNumbers === 'boolean') data.requireNumber = body.requireNumbers;
    if (typeof body.requireSpecial === 'boolean') data.requireSpecial = body.requireSpecial;
    else if (typeof body.requireSpecialChars === 'boolean') data.requireSpecial = body.requireSpecialChars;
    if (typeof body.maxAgeDays === 'number') data.maxAgeDays = body.maxAgeDays;
    if (typeof body.historyCount === 'number') data.historyCount = body.historyCount;
    else if (typeof body.preventReuse === 'number') data.historyCount = body.preventReuse;
    if (typeof body.maxFailedAttempts === 'number') data.maxFailedAttempts = body.maxFailedAttempts;
    else if (typeof body.maxLoginAttempts === 'number') data.maxFailedAttempts = body.maxLoginAttempts;
    else if (typeof body.lockoutThreshold === 'number') data.maxFailedAttempts = body.lockoutThreshold;
    if (typeof body.lockoutDurationMins === 'number') data.lockoutDurationMins = body.lockoutDurationMins;
    else if (typeof body.lockoutDurationMinutes === 'number') data.lockoutDurationMins = body.lockoutDurationMinutes;
    if (typeof body.sessionTimeoutMins === 'number') data.sessionTimeoutMins = body.sessionTimeoutMins;
    if (typeof body.maxConcurrentDevices === 'number') data.maxConcurrentDevices = body.maxConcurrentDevices;
    if (typeof body.mfaRequired === 'boolean') data.mfaRequired = body.mfaRequired;

    const policy = await prisma.passwordPolicy.upsert({
      where: { companyId },
      create: { companyId, ...data },
      update: data,
    });

    let enforcedCount = 0;
    if (typeof data.maxConcurrentDevices === 'number' && data.maxConcurrentDevices > 0) {
      const kickedUsers = await deviceService.enforceCompanyConcurrentDeviceLimit(
        companyId,
        data.maxConcurrentDevices,
      );
      enforcedCount = kickedUsers.reduce((sum, u) => sum + u.revokedDeviceCount, 0);

      for (const kicked of kickedUsers) {
        await forceLogoutDeviceSockets(kicked.userId, {
          fingerprints: kicked.revokedFingerprints,
          sessionIds: kicked.revokedSessionIds,
          message: `You were signed out because your administrator set the maximum active devices limit to ${data.maxConcurrentDevices}.`,
        });
        emitToUser(kicked.userId, 'devices:updated', { action: 'limit_enforced' });
        await auditService.log({
          userId: kicked.userId,
          companyId,
          eventType: AuthEventType.DEVICE_REVOKED,
          status: 'success',
          context,
          metadata: {
            reason: 'max_concurrent_devices_enforced',
            maxConcurrentDevices: data.maxConcurrentDevices,
            revokedDeviceCount: kicked.revokedDeviceCount,
            revokedBy: actorUserId,
          },
        });
      }
    }

    emitToCompany(companyId, 'security:updated', {
      tags: enforcedCount > 0 ? ['PasswordPolicy', 'Me', 'Devices', 'AuditLogs'] : ['PasswordPolicy', 'Me'],
    });

    return { policy, enforcedRevokedDevices: enforcedCount };
  }

  async getSecurityAlerts(userId: string) {
    const prefs = await prisma.notificationPreference.findMany({
      where: {
        userId,
        templateCode: { in: SECURITY_ALERT_CODES.map((c) => c.code) },
      },
    });
    const byCode = new Map(prefs.map((p) => [p.templateCode, p]));
    return {
      newDeviceLogin: {
        inApp: byCode.get('security_new_device_login')?.inAppEnabled ?? true,
        email: byCode.get('security_new_device_login')?.emailEnabled ?? true,
      },
      loginFailed: {
        inApp: byCode.get('security_login_failed')?.inAppEnabled ?? true,
        email: byCode.get('security_login_failed')?.emailEnabled ?? true,
      },
      accountLockout: {
        inApp: byCode.get('security_account_locked')?.inAppEnabled ?? true,
        email: byCode.get('security_account_locked')?.emailEnabled ?? true,
      },
      passwordChanged: {
        inApp: byCode.get('security_password_changed')?.inAppEnabled ?? true,
        email: byCode.get('security_password_changed')?.emailEnabled ?? true,
      },
      ipBlocked: {
        inApp: byCode.get('security_ip_blocked')?.inAppEnabled ?? true,
        email: byCode.get('security_ip_blocked')?.emailEnabled ?? true,
      },
    };
  }

  async updateSecurityAlerts(
    userId: string,
    body: Record<string, { inApp: boolean; email: boolean } | undefined>,
  ) {
    await Promise.all(
      SECURITY_ALERT_CODES.map(async ({ key, code }) => {
        const item = body[key];
        if (!item) return;
        await prisma.notificationPreference.upsert({
          where: { userId_templateCode: { userId, templateCode: code } },
          create: {
            userId,
            templateCode: code,
            inAppEnabled: item.inApp,
            emailEnabled: item.email,
          },
          update: {
            inAppEnabled: item.inApp,
            emailEnabled: item.email,
          },
        });
      }),
    );
    emitToUser(userId, 'security:updated', { tags: ['SecurityAlerts'] });
    return body;
  }

  async getCurrentUserProfile(userId: string, companyId: string, roles: string[]) {
    const [user, passwordPolicy] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          companyId: true,
          emailVerified: true,
          isActive: true,
          mfaEnabled: true,
          mfaBackupCodes: true,
          lastLoginAt: true,
          mustChangePassword: true,
          createdAt: true,
          profile: true,
          company: { select: { id: true, code: true, name: true } },
        },
      }),
      prisma.passwordPolicy.findUnique({
        where: { companyId },
        select: { mfaRequired: true, sessionTimeoutMins: true },
      }),
    ]);
    if (!user) return null;
    const { mfaBackupCodes, ...safeUser } = user;
    const profile = safeUser.profile
      ? { ...safeUser.profile, address: safeUser.profile.notes ?? '' }
      : null;
    return {
      ...safeUser,
      mfaBackupCodesCount: mfaBackupCodes.length,
      mfaRequired: passwordPolicy?.mfaRequired ?? false,
      sessionTimeoutMins: passwordPolicy?.sessionTimeoutMins ?? 480,
      profile,
      roles,
    };
  }

  async sendEmailVerification(userId: string): Promise<{ found: boolean; message: string }> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return { found: false, message: 'User not found' };
    if (user.emailVerified) return { found: true, message: 'Email already verified' };

    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    await prisma.emailVerificationToken.deleteMany({ where: { userId } });
    await prisma.emailVerificationToken.create({
      data: { userId, tokenHash, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
    });

    logger.info(`Email verification requested for user ${user.id}`);
    return { found: true, message: 'Verification email sent' };
  }

  async verifyEmailToken(token: unknown): Promise<{ ok: boolean; message: string }> {
    if (!token || typeof token !== 'string') {
      return { ok: false, message: 'Token required' };
    }
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const record = await prisma.emailVerificationToken.findFirst({
      where: { tokenHash, usedAt: null },
      include: { user: true },
    });
    if (!record) return { ok: false, message: 'Invalid or expired token' };
    if (record.expiresAt < new Date()) return { ok: false, message: 'Token expired' };

    await prisma.user.update({ where: { id: record.userId }, data: { emailVerified: true } });
    await prisma.emailVerificationToken.update({ where: { id: record.id }, data: { usedAt: new Date() } });
    return { ok: true, message: 'Email verified successfully' };
  }

  async listPublicSsoProviders(companyCode: unknown) {
    if (!companyCode || typeof companyCode !== 'string') return [];
    const company = await prisma.company.findFirst({
      where: { code: companyCode },
      select: { id: true },
    });
    if (!company) return [];

    const configs = await prisma.ssoConfig.findMany({
      where: { companyId: company.id, isEnabled: true },
      select: { id: true, name: true, provider: true, protocol: true },
      orderBy: { isDefault: 'desc' },
    });
    return configs.map((c) => ({ ...c, companyId: company.id }));
  }
}

export const authSettingsService = new AuthSettingsService();
