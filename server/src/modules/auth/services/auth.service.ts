import { prisma } from '../../../common/database';
import { setTenantContext } from '../../../common/database';
import { redis } from '../../../common/redis';
import { config } from '../../../common/config';
import { AppError } from '../../../common/errors';
import { logger } from '../../../common/logger';
import { emitNotification, emitToCompany, emitToUser, forceLogoutUserSockets } from '../../../common/socket';
import { passwordService } from './password.service';
import { tokenService } from './token.service';
import { mfaService } from './mfa.service';
import { ipPolicyService } from './ip-policy.service';
import { auditService, AuthEventType } from './audit.service';
import { activityTraceService } from './activity-trace.service';
import { detectServerAutomationSignals } from '../helpers/automation-detector';
import { deviceService } from './device.service';
import { permissionResolver } from '../../users/helpers/permission-resolver';
import type { AuthTokens, MfaChallengeResponse, RequestContext } from '../interfaces/auth.interfaces';
import crypto from 'crypto';

export class AuthService {
  /**
   * Full login flow:
   * IP check → credential validation → lockout check → MFA challenge or token issuance
   */
  async login(
    dto: { companyCode: string; email: string; password: string; rememberMe?: boolean; deviceFingerprint?: string; deviceName?: string; automationSignals?: string[] },
    context: RequestContext,
  ): Promise<{ tokens?: AuthTokens; mfa?: MfaChallengeResponse; user?: Record<string, unknown> }> {
    const email = dto.email.toLowerCase().trim();
    const companyCode = (dto.companyCode || '').toUpperCase().trim();

    // Resolve company: if no code provided, auto-select when only one company exists,
    // or dynamically resolve from the user's unique email across active companies.
    let company;
    if (!companyCode) {
      const companies = await prisma.company.findMany({ where: { isActive: true }, take: 2 });
      if (companies.length === 1) {
        company = companies[0];
      } else {
        const matchedUsers = await prisma.user.findMany({
          where: { email, deletedAt: null, company: { isActive: true } },
          include: { company: true },
          take: 2,
        });
        if (matchedUsers.length === 1) {
          company = matchedUsers[0].company;
        } else if (matchedUsers.length > 1) {
          throw new AppError(400, 'COMPANY_CODE_REQUIRED', 'Multiple companies found for this email. Please enter your Company Code.');
        } else {
          await passwordService.dummyCompare();
          throw AppError.invalidCredentials();
        }
      }
    } else {
      company = await prisma.company.findUnique({ where: { code: companyCode } });
    }

    if (!company || !company.isActive) {
      await passwordService.dummyCompare();
      await auditService.log({
        email,
        eventType: AuthEventType.LOGIN_FAILURE,
        status: 'failure',
        context,
        metadata: { reason: 'invalid_company_code' },
      });
      throw AppError.invalidCredentials();
    }

    // Set tenant context so RLS allows the user query
    await setTenantContext(company.id);

    // Find user scoped to this company
    const user = await prisma.user.findFirst({
      where: { email, companyId: company.id, deletedAt: null },
      include: { company: true },
    });

    if (!user) {
      // Timing attack prevention
      await passwordService.dummyCompare();
      await auditService.log({
        email,
        companyId: company.id,
        eventType: AuthEventType.LOGIN_FAILURE,
        status: 'failure',
        context,
        metadata: { reason: 'user_not_found' },
      });
      emitToCompany(company.id, 'security:updated', { tags: ['AuditLogs'] });
      await this.notifySuperAdminsSecurityAlert(
        company.id,
        'security_login_failed',
        'Failed Login Attempt',
        `Failed login attempt for unknown account ${email} from IP ${context.ipAddress}.`,
      );
      throw AppError.invalidCredentials();
    }

    // Check IP policy
    const ipAllowed = await ipPolicyService.checkIp(user.companyId, user.id, context.ipAddress);
    if (!ipAllowed) {
      await auditService.log({
        userId: user.id,
        email,
        companyId: user.companyId,
        eventType: AuthEventType.IP_BLOCKED,
        status: 'failure',
        context,
      });
      await this.notifySuperAdminsSecurityAlert(
        user.companyId,
        'security_ip_blocked',
        'Blocked IP Access Attempt',
        `Blocked login attempt for ${user.email} from IP ${context.ipAddress}.`,
      );
      throw AppError.ipBlocked();
    }

    // Check if account is active
    if (!user.isActive) {
      await auditService.log({
        userId: user.id,
        email,
        companyId: user.companyId,
        eventType: AuthEventType.LOGIN_FAILURE,
        status: 'failure',
        context,
        metadata: { reason: 'account_inactive' },
      });
      throw AppError.accountInactive();
    }

    const isSuperAdmin = Boolean(
      await prisma.userRole.findFirst({
        where: { userId: user.id, role: { name: 'Super Admin', isActive: true } },
        select: { id: true },
      }),
    );

    // Check account lockout (Super Admin accounts are exempt from lockout)
    if (user.isLocked) {
      if (isSuperAdmin) {
        await prisma.user.update({
          where: { id: user.id },
          data: { isLocked: false, manualLock: false, lockedAt: null, lockedUntil: null, lockedReason: null, failedAttempts: 0 },
        });
      } else {
        if (user.manualLock) {
          // Timed manual lock: auto-unlock if timer has expired; otherwise show remaining time
          if (user.lockedUntil) {
            const now = new Date();
            if (now < user.lockedUntil) {
              const minsLeft = Math.max(1, Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60000));
              const reasonSuffix = user.lockedReason ? ` (${user.lockedReason})` : '';
              throw new AppError(
                423,
                'ACCOUNT_LOCKED',
                `Your account has been locked by an administrator${reasonSuffix}. Try again in ${minsLeft} minute${minsLeft === 1 ? '' : 's'}.`,
              );
            }
            await prisma.user.update({
              where: { id: user.id },
              data: { isLocked: false, manualLock: false, lockedAt: null, lockedUntil: null, lockedReason: null, failedAttempts: 0 },
            });
            await auditService.log({
              userId: user.id,
              email,
              companyId: user.companyId,
              eventType: AuthEventType.ACCOUNT_UNLOCKED,
              status: 'success',
              context,
              metadata: { reason: 'manual_lock_expired' },
            });
          } else {
            // Indefinite manual administrator lock — requires explicit admin unlock
            const reasonSuffix = user.lockedReason ? ` (${user.lockedReason})` : '';
            throw new AppError(
              423,
              'ACCOUNT_LOCKED',
              `Your account has been locked by an administrator${reasonSuffix}. Please contact your Super Admin.`,
            );
          }
        } else {
          const policy = await prisma.passwordPolicy.findUnique({
            where: { companyId: user.companyId },
          });
          const lockoutMins = policy?.lockoutDurationMins ?? 30;
          const unlockAt = user.lockedUntil
            ? user.lockedUntil
            : new Date((user.lockedAt?.getTime() ?? 0) + lockoutMins * 60 * 1000);

          if (new Date() < unlockAt) {
            throw AppError.accountLocked(unlockAt);
          }

          // Auto-unlock: lockout period has expired
          await prisma.user.update({
            where: { id: user.id },
            data: { isLocked: false, manualLock: false, lockedAt: null, lockedUntil: null, lockedReason: null, failedAttempts: 0 },
          });
          await auditService.log({
            userId: user.id,
            email,
            companyId: user.companyId,
            eventType: AuthEventType.ACCOUNT_UNLOCKED,
            status: 'success',
            context,
            metadata: { reason: 'lockout_expired' },
          });
        }
      }
    }

    // Verify password
    if (!user.passwordHash) {
      throw AppError.invalidCredentials();
    }

    const passwordValid = await passwordService.compare(dto.password, user.passwordHash);
    if (!passwordValid) {
      const policy = await prisma.passwordPolicy.findUnique({
        where: { companyId: user.companyId },
      });
      const maxAttempts = policy?.maxFailedAttempts ?? 5;

      // Super Admin accounts are exempt from failed-login auto-lockout,
      // but we still log the audit event and alert Super Admins.
      if (isSuperAdmin) {
        await auditService.log({
          userId: user.id,
          email,
          companyId: user.companyId,
          eventType: AuthEventType.LOGIN_FAILURE,
          status: 'failure',
          context,
          metadata: { superAdminLockoutExempt: true },
        });
        emitToCompany(user.companyId, 'security:updated', { tags: ['AuditLogs'] });
        const failedActorLabel = await this.formatUserLabel(user.id, user.email);
        await this.notifySuperAdminsSecurityAlert(
          user.companyId,
          'security_login_failed',
          'Failed Login Attempt (Super Admin)',
          `${failedActorLabel} failed to sign in from IP ${context.ipAddress} (Super Admin lockout exempt).`,
        );
        throw AppError.invalidCredentials();
      }

      const newAttempts = user.failedAttempts + 1;

      if (newAttempts >= maxAttempts) {
        // Lock account
        await prisma.user.update({
          where: { id: user.id },
          data: {
            failedAttempts: newAttempts,
            isLocked: true,
            lockedAt: new Date(),
            lockedReason: 'Too many failed login attempts',
          },
        });
        await auditService.log({
          userId: user.id,
          email,
          companyId: user.companyId,
          eventType: AuthEventType.ACCOUNT_LOCKED,
          status: 'failure',
          context,
        });
        const lockoutMins = policy?.lockoutDurationMins ?? 30;
        // Immediately terminate any already-signed-in sessions of this locked account
        await tokenService.revokeAllUserTokens(user.id);
        await forceLogoutUserSockets(
          user.id,
          'ACCOUNT_LOCKED',
          `Your account has been temporarily locked for ${lockoutMins} minutes due to too many failed login attempts.`,
        );
        emitToCompany(user.companyId, 'security:updated', {
          tags: ['LockedAccounts', 'AuditLogs'],
        });
        const actorLabel = await this.formatUserLabel(user.id, user.email);
        await this.notifySuperAdminsSecurityAlert(
          user.companyId,
          'security_account_locked',
          'Account Temporarily Locked',
          `${actorLabel} was locked for ${lockoutMins} minutes after ${newAttempts} failed login attempts from IP ${context.ipAddress}.`,
        );
        throw AppError.accountLocked(new Date(Date.now() + lockoutMins * 60 * 1000));
      } else {
        await prisma.user.update({
          where: { id: user.id },
          data: { failedAttempts: newAttempts },
        });
      }

      await auditService.log({
        userId: user.id,
        email,
        companyId: user.companyId,
        eventType: AuthEventType.LOGIN_FAILURE,
        status: 'failure',
        context,
        metadata: { failedAttempts: newAttempts, maxAttempts },
      });
      emitToCompany(user.companyId, 'security:updated', { tags: ['AuditLogs'] });
      const failedActorLabel = await this.formatUserLabel(user.id, user.email);
      await this.notifySuperAdminsSecurityAlert(
        user.companyId,
        'security_login_failed',
        'Failed Login Attempt',
        `${failedActorLabel} failed to sign in (${newAttempts}/${maxAttempts} attempts) from IP ${context.ipAddress}.`,
      );
      throw AppError.invalidCredentials();
    }

    // Reset failed attempts on successful password check
    if (user.failedAttempts > 0) {
      await prisma.user.update({
        where: { id: user.id },
        data: { failedAttempts: 0 },
      });
    }

    // Check if this specific device is locked by an administrator
    if (!isSuperAdmin) {
      const devLock = await deviceService.checkDeviceLock(user.id, dto.deviceFingerprint, context.userAgent);
      if (devLock.autoUnlocked) {
        await auditService.log({
          userId: user.id,
          email,
          companyId: user.companyId,
          eventType: AuthEventType.ACCOUNT_UNLOCKED,
          status: 'success',
          context,
          metadata: {
            targetType: 'device',
            deviceId: devLock.deviceId,
            deviceName: devLock.deviceName,
            reason: 'timer_expired',
          },
        });
      } else if (devLock.locked) {
        const reasonSuffix = devLock.lockedReason ? ` (${devLock.lockedReason})` : '';
        const msg = devLock.lockedUntil
          ? `This device is temporarily locked by an administrator${reasonSuffix}. Try again in ${Math.max(1, Math.ceil((devLock.lockedUntil.getTime() - Date.now()) / 60000))} minute(s) or contact your administrator.`
          : `This device has been locked by an administrator${reasonSuffix}. Please contact your administrator to unlock it.`;
        await auditService.log({
          userId: user.id,
          email,
          companyId: user.companyId,
          eventType: AuthEventType.LOGIN_FAILURE,
          status: 'failure',
          context,
          metadata: {
            reason: 'device_locked',
            deviceId: devLock.deviceId,
            deviceName: devLock.deviceName,
          },
        });
        emitToCompany(user.companyId, 'security:updated', { tags: ['AuditLogs'] });
        throw new AppError(423, 'DEVICE_LOCKED', msg);
      }
    }

    // Enforce concurrent active device limit for non-Super Admin users (block new device when limit reached)
    const loginPolicy = await prisma.passwordPolicy.findUnique({
      where: { companyId: user.companyId },
      select: { maxConcurrentDevices: true },
    });
    const maxDevices = loginPolicy?.maxConcurrentDevices ?? 0;
    if (maxDevices > 0) {
      if (!isSuperAdmin) {
        const limitCheck = await deviceService.checkConcurrentDeviceLimit(
          user.id,
          maxDevices,
          dto.deviceFingerprint,
          context.userAgent,
        );
        if (!limitCheck.allowed) {
          await auditService.log({
            userId: user.id,
            email,
            companyId: user.companyId,
            eventType: AuthEventType.LOGIN_FAILURE,
            status: 'failure',
            context,
            metadata: {
              reason: 'max_concurrent_devices',
              activeCount: limitCheck.activeCount,
              limit: limitCheck.limit,
            },
          });
          emitToCompany(user.companyId, 'security:updated', { tags: ['AuditLogs'] });
          throw new AppError(
            403,
            'MAX_DEVICES_REACHED',
            `Maximum active devices (${limitCheck.limit}) reached. Please sign out or revoke an existing device before signing in.`,
          );
        }
      }
    }

    // Check MFA
    if (user.mfaEnabled) {
      const mfa = tokenService.issueMfaToken(user.id, user.email, user.companyId, dto.rememberMe);
      return { mfa };
    }

    // Inspect previous device state before upserting so the alert highlights new device / new IP
    const existingDevice = await deviceService.getExistingDevice(
      user.id,
      dto.deviceFingerprint,
      context.userAgent,
    );

    // Register/update device (always record — falls back to UA hash if client omits fingerprint)
    const device = await deviceService.upsertDevice(user.id, {
      fingerprint: dto.deviceFingerprint,
      deviceName: dto.deviceName,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
    });
    const deviceId = device.id;

    // Notify Super Admins on every sign-in (new device, new IP, or known device)
    const actorLabel = await this.formatUserLabel(user.id, user.email);
    const deviceLabel = device.deviceName || 'Unrecognized device';
    const isNewDevice = !existingDevice;
    const isNewIp = Boolean(existingDevice?.lastIp && existingDevice.lastIp !== context.ipAddress);
    const loginAlertTitle = isNewDevice
      ? 'New Device Sign-In'
      : isNewIp
        ? 'New IP Sign-In'
        : 'User Sign-In';
    const loginAlertBody = isNewDevice
      ? `${actorLabel} signed in from a new device (${deviceLabel}, IP ${context.ipAddress}).`
      : isNewIp
        ? `${actorLabel} signed in from a new IP (${context.ipAddress}, previous: ${existingDevice?.lastIp}) on ${deviceLabel}.`
        : `${actorLabel} signed in on ${deviceLabel} (IP ${context.ipAddress}).`;
    void this.notifySuperAdminsSecurityAlert(
      user.companyId,
      'security_new_device_login',
      loginAlertTitle,
      loginAlertBody,
    );

    // Resolve roles and permissions
    const userRoles = await prisma.userRole.findMany({
      where: { userId: user.id },
      include: { role: { select: { name: true } } },
    });
    const roles = userRoles.map((ur) => ur.role.name);
    const permissions = await permissionResolver.getEffectivePermissions(user.id);

    // Issue tokens
    const tokens = await tokenService.issueTokens(
      { id: user.id, email: user.email, companyId: user.companyId },
      {
        deviceId,
        rememberMe: dto.rememberMe,
        roles,
        permissions,
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
      },
    );

    // Update last login
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const automationSignals = detectServerAutomationSignals(context.userAgent, dto.automationSignals);
    const automationSuspected = automationSignals.length > 0;

    await auditService.log({
      userId: user.id,
      email,
      companyId: user.companyId,
      eventType: AuthEventType.LOGIN_SUCCESS,
      status: 'success',
      context,
      deviceId,
      metadata: automationSuspected ? { automationSuspected: true, automationSignals } : undefined,
    });

    if (automationSuspected) {
      void this.notifySuperAdminsSecurityAlert(
        user.companyId,
        'security_new_device_login',
        'AI / Automation Access Detected',
        `${actorLabel} signed in using an automated browser / AI agent (${automationSignals.join(', ')}) on ${deviceLabel} (IP ${context.ipAddress}).`,
      );
    }

    const loginSessionId = (() => {
      try { return tokenService.verifyAccessToken(tokens.accessToken).sessionId; } catch { return null; }
    })();
    activityTraceService.recordSingleFireAndForget({
      companyId: user.companyId,
      userId: user.id,
      sessionId: loginSessionId,
      fingerprint: dto.deviceFingerprint || null,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
      eventType: 'login',
      module: 'Security',
      path: '/login',
      label: automationSuspected ? `Signed in (${deviceLabel}) · AI / Automation` : `Signed in (${deviceLabel})`,
      detail: {
        ipAddress: context.ipAddress,
        deviceName: deviceLabel,
        ...(automationSuspected ? { automationSuspected: true, automationSignals } : {}),
      },
    });

    emitToUser(user.id, 'devices:updated', { action: 'login', deviceId });
    emitToCompany(user.companyId, 'security:updated', { tags: ['Devices', 'AuditLogs'] });

    return {
      tokens,
      user: {
        id: user.id,
        email: user.email,
        companyId: user.companyId,
        companyCode: company.code,
        companyName: company.name,
        roles,
        permissions,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  /**
   * Complete MFA login step
   */
  async completeMfaLogin(
    mfaToken: string,
    code: string,
    context: RequestContext,
    deviceInfo?: { deviceFingerprint?: string; deviceName?: string },
  ): Promise<{ tokens: AuthTokens; user: Record<string, unknown> }> {
    const { sub: userId, companyId: mfaCompanyId, rememberMe } = tokenService.verifyMfaToken(mfaToken);

    // Enforce per-challenge 5-attempt lockout against 6-digit TOTP brute force
    const mfaAttemptKey = `mfa_fail:${crypto.createHash('sha256').update(mfaToken).digest('hex')}`;
    const priorMfaFailures = Number((await redis.get(mfaAttemptKey)) || '0');
    if (priorMfaFailures >= 5) {
      throw new AppError(429, 'MFA_TOO_MANY_ATTEMPTS', 'Too many failed MFA attempts. Please sign in again.');
    }

    // Set tenant context so RLS allows user lookup
    await setTenantContext(mfaCompanyId);

    const user = await prisma.user.findUnique({ where: { id: userId }, include: { company: true } });
    if (!user) throw AppError.invalidMfaCode();

    const valid = await mfaService.verifyCode(
      { id: user.id, mfaSecret: user.mfaSecret, mfaBackupCodes: user.mfaBackupCodes },
      code,
    );

    if (!valid) {
      await redis.set(mfaAttemptKey, String(priorMfaFailures + 1), 'EX', 600);
      await auditService.log({
        userId: user.id,
        email: user.email,
        companyId: user.companyId,
        eventType: AuthEventType.MFA_VERIFY_FAILURE,
        status: 'failure',
        context,
      });
      emitToCompany(user.companyId, 'security:updated', { tags: ['AuditLogs'] });
      const mfaFailActor = await this.formatUserLabel(user.id, user.email);
      await this.notifySuperAdminsSecurityAlert(
        user.companyId,
        'security_login_failed',
        'Failed MFA Verification',
        `${mfaFailActor} entered an invalid MFA verification code from IP ${context.ipAddress}.`,
      );
      throw AppError.invalidMfaCode();
    }

    await redis.del(mfaAttemptKey).catch(() => {});

    const isMfaSuperAdmin = Boolean(
      await prisma.userRole.findFirst({
        where: { userId: user.id, role: { name: 'Super Admin', isActive: true } },
        select: { id: true },
      }),
    );

    // Check if this specific device is locked by an administrator (MFA completion)
    if (!isMfaSuperAdmin) {
      const devLock = await deviceService.checkDeviceLock(user.id, deviceInfo?.deviceFingerprint, context.userAgent);
      if (devLock.locked) {
        const reasonSuffix = devLock.lockedReason ? ` (${devLock.lockedReason})` : '';
        const msg = devLock.lockedUntil
          ? `This device is temporarily locked by an administrator${reasonSuffix}. Try again in ${Math.max(1, Math.ceil((devLock.lockedUntil.getTime() - Date.now()) / 60000))} minute(s) or contact your administrator.`
          : `This device has been locked by an administrator${reasonSuffix}. Please contact your administrator to unlock it.`;
        throw new AppError(423, 'DEVICE_LOCKED', msg);
      }
    }

    // Re-check concurrent device limit on MFA completion (Super Admin is exempt)
    const mfaPolicy = await prisma.passwordPolicy.findUnique({
      where: { companyId: user.companyId },
      select: { maxConcurrentDevices: true },
    });
    const mfaMaxDevices = mfaPolicy?.maxConcurrentDevices ?? 0;
    if (mfaMaxDevices > 0 && !isMfaSuperAdmin) {
      const limitCheck = await deviceService.checkConcurrentDeviceLimit(
        user.id,
        mfaMaxDevices,
        deviceInfo?.deviceFingerprint,
        context.userAgent,
      );
      if (!limitCheck.allowed) {
        await auditService.log({
          userId: user.id,
          email: user.email,
          companyId: user.companyId,
          eventType: AuthEventType.LOGIN_FAILURE,
          status: 'failure',
          context,
          metadata: {
            reason: 'max_concurrent_devices',
            activeCount: limitCheck.activeCount,
            limit: limitCheck.limit,
          },
        });
        emitToCompany(user.companyId, 'security:updated', { tags: ['AuditLogs'] });
        throw new AppError(
          403,
          'MAX_DEVICES_REACHED',
          `Maximum active devices (${limitCheck.limit}) reached. Please sign out or revoke an existing device before signing in.`,
        );
      }
    }

    // Inspect previous device state before upserting so the alert highlights new device / new IP
    const existingMfaDevice = await deviceService.getExistingDevice(
      user.id,
      deviceInfo?.deviceFingerprint,
      context.userAgent,
    );

    // Register/update device on MFA completion
    const mfaDevice = await deviceService.upsertDevice(user.id, {
      fingerprint: deviceInfo?.deviceFingerprint,
      deviceName: deviceInfo?.deviceName,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
    });
    const mfaDeviceId = mfaDevice.id;

    // Notify Super Admins on every MFA sign-in (new device, new IP, or known device)
    const mfaActorLabel = await this.formatUserLabel(user.id, user.email);
    const mfaDeviceLabel = mfaDevice.deviceName || 'Unrecognized device';
    const isNewMfaDevice = !existingMfaDevice;
    const isNewMfaIp = Boolean(existingMfaDevice?.lastIp && existingMfaDevice.lastIp !== context.ipAddress);
    const mfaAlertTitle = isNewMfaDevice
      ? 'New Device Sign-In'
      : isNewMfaIp
        ? 'New IP Sign-In'
        : 'User Sign-In';
    const mfaAlertBody = isNewMfaDevice
      ? `${mfaActorLabel} signed in via MFA from a new device (${mfaDeviceLabel}, IP ${context.ipAddress}).`
      : isNewMfaIp
        ? `${mfaActorLabel} signed in via MFA from a new IP (${context.ipAddress}, previous: ${existingMfaDevice?.lastIp}) on ${mfaDeviceLabel}.`
        : `${mfaActorLabel} signed in via MFA on ${mfaDeviceLabel} (IP ${context.ipAddress}).`;
    await this.notifySuperAdminsSecurityAlert(
      user.companyId,
      'security_new_device_login',
      mfaAlertTitle,
      mfaAlertBody,
    );

    await auditService.log({
      userId: user.id,
      email: user.email,
      companyId: user.companyId,
      eventType: AuthEventType.MFA_VERIFY_SUCCESS,
      status: 'success',
      context,
      deviceId: mfaDeviceId,
    });

    // Resolve roles and permissions
    const userRoles2 = await prisma.userRole.findMany({
      where: { userId: user.id },
      include: { role: { select: { name: true } } },
    });
    const roles = userRoles2.map((ur) => ur.role.name);
    const permissions = await permissionResolver.getEffectivePermissions(user.id);

    const tokens = await tokenService.issueTokens(
      { id: user.id, email: user.email, companyId: user.companyId },
      {
        deviceId: mfaDeviceId,
        rememberMe,
        roles,
        permissions,
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
      },
    );

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const mfaSessionId = (() => {
      try { return tokenService.verifyAccessToken(tokens.accessToken).sessionId; } catch { return null; }
    })();
    activityTraceService.recordSingleFireAndForget({
      companyId: user.companyId,
      userId: user.id,
      sessionId: mfaSessionId,
      fingerprint: deviceInfo?.deviceFingerprint || null,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
      eventType: 'login',
      module: 'Security',
      path: '/login',
      label: `Signed in with MFA (${mfaDeviceLabel})`,
      detail: { ipAddress: context.ipAddress, deviceName: mfaDeviceLabel, mfa: true },
    });

    emitToUser(user.id, 'devices:updated', { action: 'login', deviceId: mfaDeviceId });
    emitToCompany(user.companyId, 'security:updated', { tags: ['Devices', 'AuditLogs'] });

    return {
      tokens,
      user: {
        id: user.id,
        email: user.email,
        companyId: user.companyId,
        companyCode: user.company.code,
        companyName: user.company.name,
        roles,
        permissions,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }

  private inFlightRefreshes = new Map<string, Promise<AuthTokens>>();

  /**
   * Refresh token rotation (with in-flight deduplication and grace cache for concurrent requests)
   */
  async refreshTokens(
    refreshToken: string,
    userId: string,
    companyId: string,
    context: RequestContext,
    deviceInfo?: { deviceFingerprint?: string; deviceName?: string },
  ): Promise<AuthTokens> {
    const dedupeKey = tokenService.hashToken(refreshToken);
    const existingPromise = this.inFlightRefreshes.get(dedupeKey);
    if (existingPromise) {
      return existingPromise;
    }

    const promise = (async (): Promise<AuthTokens> => {
      const graceTokens = await tokenService.getRotatedGraceTokens(refreshToken);
      if (graceTokens) {
        return graceTokens;
      }

      const { family, deviceId: existingDeviceId, rememberMe } = await tokenService.validateRefreshToken(refreshToken, userId);

      // Enforce IP access policy on token refresh too
      const ipAllowed = await ipPolicyService.checkIp(companyId, userId, context.ipAddress);
      if (!ipAllowed) {
        await tokenService.revokeSessionByFamily(userId, family, 'ip_blocked');
        await auditService.log({
          userId,
          companyId,
          eventType: AuthEventType.IP_BLOCKED,
          status: 'failure',
          context,
          metadata: { action: 'refresh_blocked' },
        });
        const actorLabel = await this.formatUserLabel(userId);
        await this.notifySuperAdminsSecurityAlert(
          companyId,
          'security_ip_blocked',
          'Blocked IP Session Terminated',
          `${actorLabel} was signed out due to a blocked IP address (${context.ipAddress}).`,
        );
        throw AppError.ipBlocked();
      }

      // Set tenant context so RLS allows user lookup
      await setTenantContext(companyId);

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user || !user.isActive || user.companyId !== companyId) throw AppError.tokenInvalid();

      let activeDeviceId = existingDeviceId ?? undefined;
      if (activeDeviceId) {
        if (await deviceService.isDeviceRevoked(activeDeviceId, user.id)) {
          await tokenService.revokeDeviceTokens(user.id, activeDeviceId);
          throw AppError.tokenInvalid();
        }
        await deviceService.touchDevice(activeDeviceId, user.id, context.ipAddress);
      } else if (deviceInfo?.deviceFingerprint) {
        // Backfill device registration for sessions created before device tracking was enabled
        const dev = await deviceService.upsertDevice(user.id, {
          fingerprint: deviceInfo.deviceFingerprint,
          deviceName: deviceInfo.deviceName,
          userAgent: context.userAgent,
          ipAddress: context.ipAddress,
        });
        activeDeviceId = dev.id;
      }

      // Resolve roles and permissions
      const userRoles3 = await prisma.userRole.findMany({
        where: { userId: user.id },
        include: { role: { select: { name: true } } },
      });
      const roles = userRoles3.map((ur) => ur.role.name);
      const permissions = await permissionResolver.getEffectivePermissions(user.id);

      // Revoke old token and issue new pair within the same session family
      await tokenService.revokeRefreshToken(refreshToken, userId, 'rotated');

      const tokens = await tokenService.issueTokens(
        { id: user.id, email: user.email, companyId: user.companyId },
        {
          family,
          deviceId: activeDeviceId,
          rememberMe,
          roles,
          permissions,
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
        },
      );

      await tokenService.setRotatedGraceTokens(refreshToken, tokens, 30);

      await auditService.log({
        userId: user.id,
        companyId: user.companyId,
        eventType: AuthEventType.TOKEN_REFRESH,
        status: 'success',
        context,
      });

      return tokens;
    })();

    this.inFlightRefreshes.set(dedupeKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlightRefreshes.delete(dedupeKey);
    }
  }

  /**
   * Logout — revoke refresh token, immediately blacklist current access token/session,
   * and optionally revoke all sessions.
   */
  async logout(
    userId: string,
    refreshToken: string | undefined,
    allDevices: boolean,
    context: RequestContext,
    accessTokenMeta?: { jti?: string; exp?: number; sessionId?: string },
  ): Promise<void> {
    if (allDevices) {
      await tokenService.revokeAllUserTokens(userId);
    } else {
      if (refreshToken) {
        await tokenService.revokeRefreshToken(refreshToken, userId, 'logout');
      }
      if (accessTokenMeta?.sessionId) {
        await tokenService.revokeSessionByFamily(userId, accessTokenMeta.sessionId, 'logout');
      }
    }

    // Immediately blacklist the active access token so it cannot be reused during its remaining TTL
    if (accessTokenMeta?.jti) {
      const nowSec = Math.floor(Date.now() / 1000);
      const remainingTtl = accessTokenMeta.exp
        ? Math.max(1, accessTokenMeta.exp - nowSec)
        : config.jwt.accessExpiry;
      await tokenService.blacklistAccessToken(accessTokenMeta.jti, remainingTtl);
    }

    await auditService.log({
      userId,
      eventType: AuthEventType.LOGOUT,
      status: 'success',
      context,
      metadata: { allDevices },
    });

    emitToUser(userId, 'devices:updated', { action: 'logout', allDevices });
  }

  /**
   * Change password (authenticated user)
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    context: RequestContext,
  ): Promise<void> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.passwordHash) throw AppError.invalidCredentials();

    const valid = await passwordService.compare(currentPassword, user.passwordHash);
    if (!valid) throw AppError.invalidCredentials();

    await passwordService.validateNewPassword(newPassword, userId, user.companyId);

    const hash = await passwordService.hash(newPassword);
    await passwordService.addToHistory(userId, user.passwordHash);

    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: hash,
        passwordChangedAt: new Date(),
        mustChangePassword: false,
      },
    });

    // Revoke all sessions and kick all active devices
    await tokenService.revokeAllUserTokens(userId);
    await forceLogoutUserSockets(
      userId,
      'PASSWORD_CHANGED',
      'Your password was changed. Please sign in again.',
    );

    await auditService.log({
      userId,
      companyId: user.companyId,
      eventType: AuthEventType.PASSWORD_CHANGE,
      status: 'success',
      context,
    });

    const actorLabel = await this.formatUserLabel(userId, user.email);
    await this.notifySuperAdminsSecurityAlert(
      user.companyId,
      'security_password_changed',
      'Password Changed',
      `${actorLabel} changed their password from IP ${context.ipAddress}.`,
    );
  }

  private async formatUserLabel(userId: string, fallbackEmail?: string): Promise<string> {
    try {
      const u = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          email: true,
          profile: { select: { firstName: true, lastName: true } },
        },
      });
      const email = u?.email || fallbackEmail || 'Unknown user';
      const fullName = u?.profile ? `${u.profile.firstName} ${u.profile.lastName}`.trim() : '';
      return fullName ? `${fullName} (${email})` : email;
    } catch {
      return fallbackEmail || 'Unknown user';
    }
  }

  /**
   * Public wrapper for routes (e.g., manual account lock) to deliver Super Admin security alerts
   */
  async notifySecurityAlert(
    companyId: string,
    templateCode:
      | 'security_new_device_login'
      | 'security_login_failed'
      | 'security_account_locked'
      | 'security_password_changed'
      | 'security_ip_blocked',
    title: string,
    body: string,
  ): Promise<void> {
    await this.notifySuperAdminsSecurityAlert(companyId, templateCode, title, body);
  }

  /**
   * Deliver security notifications ONLY to active Super Admins in the company
   * (including across all devices of a Super Admin, while never exposing security alerts to regular users).
   */
  private async notifySuperAdminsSecurityAlert(
    companyId: string,
    templateCode:
      | 'security_new_device_login'
      | 'security_login_failed'
      | 'security_account_locked'
      | 'security_password_changed'
      | 'security_ip_blocked',
    title: string,
    body: string,
  ): Promise<void> {
    try {
      const superAdmins = await prisma.user.findMany({
        where: {
          companyId,
          isActive: true,
          deletedAt: null,
          userRoles: {
            some: {
              role: { name: 'Super Admin', isActive: true },
            },
          },
        },
        select: { id: true },
      });
      if (superAdmins.length === 0) return;

      const superAdminIds = superAdmins.map((sa) => sa.id);
      const prefs = await prisma.notificationPreference.findMany({
        where: {
          userId: { in: superAdminIds },
          templateCode,
        },
        select: { userId: true, inAppEnabled: true },
      });
      const prefByUser = new Map(prefs.map((p) => [p.userId, p.inAppEnabled]));

      await Promise.all(
        superAdmins.map(async (sa) => {
          // Default to enabled when the Super Admin hasn't explicitly turned this alert off
          if (prefByUser.get(sa.id) === false) return;
          const notif = await prisma.inAppNotification.create({
            data: {
              companyId,
              userId: sa.id,
              title,
              body,
              icon: 'shield',
              actionType: 'navigate',
              actionUrl: '/settings/security',
              entityType: 'security_alert',
            },
          });
          emitNotification(sa.id, {
            id: notif.id,
            title: notif.title,
            body: notif.body,
            icon: notif.icon ?? 'shield',
            actionUrl: notif.actionUrl,
          });
        }),
      );
    } catch {
      // Never block authentication flows if notification persistence fails
    }
  }

  /**
   * Request password reset (always returns success to prevent email enumeration)
   */
  async requestPasswordReset(email: string, context: RequestContext): Promise<void> {
    const user = await prisma.user.findFirst({
      where: { email: email.toLowerCase().trim(), deletedAt: null },
    });

    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 3600 * 1000), // 1 hour
          ipAddress: context.ipAddress,
        },
      });

      // Never log raw password reset tokens (secret leak in application logs)
      logger.info(`Password reset token generated for ${email}`);

      await auditService.log({
        userId: user.id,
        email,
        companyId: user.companyId,
        eventType: AuthEventType.PASSWORD_RESET_REQUEST,
        status: 'success',
        context,
      });
    }
  }

  /**
   * Reset password with token
   */
  async resetPassword(token: string, newPassword: string, context: RequestContext): Promise<void> {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!resetToken || resetToken.usedAt || resetToken.expiresAt < new Date()) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', 'Invalid or expired reset token');
    }

    await passwordService.validateNewPassword(newPassword, resetToken.userId, resetToken.user.companyId);

    const hash = await passwordService.hash(newPassword);
    if (resetToken.user.passwordHash) {
      await passwordService.addToHistory(resetToken.userId, resetToken.user.passwordHash);
    }

    await prisma.user.update({
      where: { id: resetToken.userId },
      data: { passwordHash: hash, passwordChangedAt: new Date(), mustChangePassword: false },
    });

    await prisma.passwordResetToken.update({
      where: { id: resetToken.id },
      data: { usedAt: new Date() },
    });

    await tokenService.revokeAllUserTokens(resetToken.userId);

    await auditService.log({
      userId: resetToken.userId,
      companyId: resetToken.user.companyId,
      eventType: AuthEventType.PASSWORD_RESET_COMPLETE,
      status: 'success',
      context,
    });
  }
}

export const authService = new AuthService();
