import { Router, Request, Response } from 'express';
import { asyncHandler } from '../../middleware';
import { validateRequest } from '../../middleware/validateRequest';
import { authService } from './services/auth.service';
import { authSettingsService, DEFAULT_PASSWORD_POLICY } from './services/authSettings.service';
import { ssoRouter } from './routes/sso.routes';
import { mfaService } from './services/mfa.service';
import { deviceService } from './services/device.service';
import { tokenService } from './services/token.service';
import { passwordService } from './services/password.service';
import { auditService, AuthEventType } from './services/audit.service';
import { activityTraceService } from './services/activity-trace.service';
import { ipPolicyService } from './services/ip-policy.service';
import {
  emitToCompany,
  emitToUser,
  enforceCompanyIpPolicyOnSockets,
  forceLogoutDeviceSockets,
  forceLogoutUserSockets,
} from '../../common/socket';
import { prisma } from '../../common/database';
import { setTenantContext } from '../../common/database';
import { redis } from '../../common/redis';
import { logger } from '../../common/logger';
import {
  loginRateLimiter,
  mfaVerifyRateLimiter,
  authSensitiveRateLimiter,
} from '../../middleware/authRateLimit';
import type { RequestContext } from './interfaces/auth.interfaces';
import { requireRole } from './guards/roleGuard';
import {
  loginSchema, mfaVerifySchema, mfaEnableSchema, mfaDisableSchema,
  mfaRegenerateBackupCodesSchema,
  passwordResetRequestSchema, passwordResetSchema, passwordChangeSchema,
  logoutSchema, verifyEmailSchema,
  createIpPolicySchema, toggleIpPolicySchema, updatePasswordPolicySchema,
  updateSecurityAlertsSchema,
  createSsoConfigSchema, updateSsoConfigSchema, toggleSsoConfigSchema,
  uuidParamSchema, deviceIdParamSchema, renameDeviceSchema, lockAccountSchema, lockDeviceSchema,
} from './auth.schema';

export const authRouter = Router();
const adminOnly = requireRole('Super Admin', 'Admin');
const superAdminOnly = requireRole('Super Admin');

function getContext(req: Request): RequestContext {
  return {
    ipAddress: req.requestContext?.ipAddress || '0.0.0.0',
    userAgent: req.requestContext?.userAgent || 'unknown',
  };
}

// ─── Public Routes ─────────────────────────────

// Company info for login page — returns count and auto-fills if single company
authRouter.get('/company/info', asyncHandler(async (_req: Request, res: Response) => {
  const data = await authSettingsService.getPublicCompanyInfo();
  res.json({ success: true, data });
}));

// Validate company code (pre-login check, public)
authRouter.get('/company/validate', asyncHandler(async (req: Request, res: Response) => {
  const data = await authSettingsService.validateCompanyCode(req.query.code);
  res.json({ success: true, data });
}));

authRouter.post('/login', loginRateLimiter, validateRequest(loginSchema), asyncHandler(async (req: Request, res: Response) => {
  const result = await authService.login(req.body, getContext(req));

  if (result.mfa) {
    res.json({ success: true, data: result.mfa });
    return;
  }

  // Set refresh token as httpOnly cookie
  if (result.tokens) {
    res.cookie('refreshToken', result.tokens.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: (req.body.rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000,
      path: '/api/v1/auth',
    });

    res.json({
      success: true,
      data: {
        accessToken: result.tokens.accessToken,
        expiresIn: result.tokens.expiresIn,
        tokenType: result.tokens.tokenType,
        user: result.user,
      },
    });
  }
}));

authRouter.post('/mfa/verify', mfaVerifyRateLimiter, validateRequest(mfaVerifySchema), asyncHandler(async (req: Request, res: Response) => {
  const { mfaToken, code, deviceFingerprint, deviceName } = req.body;
  const result = await authService.completeMfaLogin(mfaToken, code, getContext(req), {
    deviceFingerprint,
    deviceName,
  });

  res.cookie('refreshToken', result.tokens.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: (result.tokens.rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000,
    path: '/api/v1/auth',
  });

  res.json({
    success: true,
    data: {
      accessToken: result.tokens.accessToken,
      expiresIn: result.tokens.expiresIn,
      tokenType: result.tokens.tokenType,
      user: result.user,
    },
  });
}));

authRouter.post('/refresh', asyncHandler(async (req: Request, res: Response) => {
  const rawRefresh = req.cookies?.refreshToken ?? req.body?.refreshToken;
  const refreshToken = typeof rawRefresh === 'string' ? rawRefresh.trim() : '';
  if (!refreshToken) {
    res.status(401).json({ success: false, errors: [{ code: 'NO_REFRESH_TOKEN', message: 'No refresh token' }] });
    return;
  }

  // Always derive identity strictly from the server-side refreshToken DB record (by SHA-256 hash).
  // Never decode or trust unverified JWT payloads from the Authorization header.
  const owner = await tokenService.resolveRefreshTokenOwner(refreshToken);
  if (!owner) {
    res.status(401).json({ success: false, errors: [{ code: 'TOKEN_INVALID', message: 'Invalid token' }] });
    return;
  }
  const { userId, companyId } = owner;

  const deviceFingerprint =
    (typeof req.body?.deviceFingerprint === 'string' && req.body.deviceFingerprint) ||
    (typeof req.headers['x-device-fingerprint'] === 'string' && req.headers['x-device-fingerprint']) ||
    undefined;
  const deviceName = typeof req.body?.deviceName === 'string' ? req.body.deviceName : undefined;
  let tokens;
  try {
    tokens = await authService.refreshTokens(refreshToken, userId, companyId, getContext(req), {
      deviceFingerprint,
      deviceName,
    });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === 'IP_BLOCKED') {
      res.clearCookie('refreshToken', { path: '/api/v1/auth' });
    }
    throw err;
  }

  // Set tenant context so RLS allows user/role queries below
  await setTenantContext(companyId);

  // Fetch user data to include in response (needed by frontend to restore auth state)
  const { permissionResolver } = await import('../users/helpers/permission-resolver');
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { company: { select: { code: true, name: true } } },
  });
  const userRoles = await prisma.userRole.findMany({
    where: { userId },
    include: { role: { select: { name: true } } },
  });
  const roles = userRoles.map((ur) => ur.role.name);
  const permissions = await permissionResolver.getEffectivePermissions(userId);

  res.cookie('refreshToken', tokens.refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: (tokens.rememberMe ? 30 : 1) * 24 * 60 * 60 * 1000,
    path: '/api/v1/auth',
  });

  // Surface idle screen-lock state so a reloaded tab re-opens the Locked screen instead of the app
  let sessionLocked = false;
  try {
    const verifiedNew = tokenService.verifyAccessToken(tokens.accessToken);
    sessionLocked = verifiedNew.sessionId ? await tokenService.isSessionLocked(verifiedNew.sessionId) : false;
  } catch { /* ignore */ }

  res.json({
    success: true,
    data: {
      accessToken: tokens.accessToken,
      expiresIn: tokens.expiresIn,
      tokenType: tokens.tokenType,
      sessionLocked,
      user: user ? {
        id: user.id,
        email: user.email,
        companyId: user.companyId,
        companyCode: user.company.code,
        companyName: user.company.name,
        roles,
        permissions,
        mustChangePassword: user.mustChangePassword,
      } : undefined,
    },
  });
}));

authRouter.post('/password/reset-request', authSensitiveRateLimiter, validateRequest(passwordResetRequestSchema), asyncHandler(async (req: Request, res: Response) => {
  await authService.requestPasswordReset(req.body.email, getContext(req));
  // Always return success to prevent email enumeration
  res.json({ success: true, data: { message: 'If that email exists, a reset link has been sent.' } });
}));

// Public endpoint so ResetPasswordPage can render the company's live password policy checklist
authRouter.get('/password/reset-policy', asyncHandler(async (req: Request, res: Response) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token) {
    res.json({ success: true, data: { valid: false, requirements: null } });
    return;
  }
  const crypto = await import('crypto');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const resetToken = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: { user: { select: { companyId: true } } },
  });
  if (!resetToken || resetToken.usedAt || resetToken.expiresAt < new Date()) {
    res.json({ success: true, data: { valid: false, requirements: null } });
    return;
  }
  const policy = await prisma.passwordPolicy.findUnique({
    where: { companyId: resetToken.user.companyId },
  });
  res.json({
    success: true,
    data: {
      valid: true,
      requirements: {
        minLength: policy?.minLength ?? DEFAULT_PASSWORD_POLICY.minLength,
        requireUppercase: policy?.requireUppercase ?? DEFAULT_PASSWORD_POLICY.requireUppercase,
        requireLowercase: policy?.requireLowercase ?? DEFAULT_PASSWORD_POLICY.requireLowercase,
        requireNumber: policy?.requireNumber ?? DEFAULT_PASSWORD_POLICY.requireNumber,
        requireSpecial: policy?.requireSpecial ?? DEFAULT_PASSWORD_POLICY.requireSpecial,
        historyCount: policy?.historyCount ?? DEFAULT_PASSWORD_POLICY.historyCount,
      },
    },
  });
}));

authRouter.post('/password/reset', authSensitiveRateLimiter, validateRequest(passwordResetSchema), asyncHandler(async (req: Request, res: Response) => {
  const { token, newPassword, confirmPassword } = req.body;
  if (newPassword !== confirmPassword) {
    res.status(422).json({ success: false, errors: [{ code: 'PASSWORD_MISMATCH', message: 'Passwords do not match' }] });
    return;
  }
  await authService.resetPassword(token, newPassword, getContext(req));
  res.json({ success: true });
}));

// ─── Authenticated Routes ──────────────────────

authRouter.post('/logout', validateRequest(logoutSchema), asyncHandler(async (req: Request, res: Response) => {
  const refreshToken = req.cookies?.refreshToken;
  const ctx = getContext(req);
  const fp = (typeof req.headers['x-device-fingerprint'] === 'string' && req.headers['x-device-fingerprint']) || null;
  activityTraceService.recordSingleFireAndForget({
    companyId: req.user!.companyId,
    userId: req.user!.sub,
    sessionId: req.user!.sessionId,
    fingerprint: fp,
    userAgent: ctx.userAgent,
    ipAddress: ctx.ipAddress,
    eventType: 'logout',
    module: 'Security',
    path: '/logout',
    label: req.body.allDevices ? 'Signed out from all devices' : 'Signed out',
  });
  await authService.logout(req.user!.sub, refreshToken, req.body.allDevices || false, ctx, {
    jti: req.user!.jti,
    exp: req.user!.exp,
    sessionId: req.user!.sessionId,
  });
  await tokenService.unlockSession(req.user!.sessionId);
  res.clearCookie('refreshToken', { path: '/api/v1/auth' });
  res.status(204).send();
}));

// ─── Idle Session Lock Screen ──────────────────────────

authRouter.get('/session/status', asyncHandler(async (req: Request, res: Response) => {
  const [locked, user, resident, policy] = await Promise.all([
    tokenService.isSessionLocked(req.user!.sessionId),
    prisma.user.findUnique({
      where: { id: req.user!.sub },
      select: {
        email: true,
        profile: { select: { firstName: true, lastName: true } },
        company: { select: { code: true, name: true } },
      },
    }),
    prisma.resident.findFirst({
      where: { companyId: req.user!.companyId, userId: req.user!.sub, isActive: true },
      select: { firstName: true, lastName: true },
    }),
    prisma.passwordPolicy.findUnique({
      where: { companyId: req.user!.companyId },
      select: { sessionTimeoutMins: true },
    }),
  ]);
  const firstName = (resident?.firstName || user?.profile?.firstName || '').trim() || null;
  const lastName = (resident?.lastName || user?.profile?.lastName || '').trim() || null;
  const fullName = user?.profile ? `${user.profile.firstName} ${user.profile.lastName}`.trim() : '';
  res.json({
    success: true,
    data: {
      locked,
      email: user?.email ?? req.user!.email,
      firstName,
      lastName,
      fullName: fullName || user?.email || req.user!.email,
      companyCode: user?.company?.code ?? null,
      companyName: user?.company?.name ?? null,
      sessionTimeoutMins: policy?.sessionTimeoutMins ?? 480,
    },
  });
}));

authRouter.post('/session/lock', asyncHandler(async (req: Request, res: Response) => {
  const alreadyLocked = await tokenService.isSessionLocked(req.user!.sessionId);
  if (!alreadyLocked) {
    await tokenService.lockSession(req.user!.sessionId);
    await auditService.log({
      userId: req.user!.sub,
      companyId: req.user!.companyId,
      eventType: AuthEventType.SESSION_LOCKED,
      status: 'success',
      context: getContext(req),
      metadata: { reason: 'idle_timeout' },
    });
  }
  res.json({ success: true, data: { locked: true } });
}));

authRouter.post('/session/unlock', asyncHandler(async (req: Request, res: Response) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) {
    res.status(422).json({ success: false, errors: [{ code: 'VALIDATION', message: 'Password is required' }] });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: req.user!.sub },
    select: { id: true, email: true, passwordHash: true, isActive: true, isLocked: true, deletedAt: true },
  });

  const terminate = async (message: string, reason: string) => {
    await tokenService.revokeSessionByFamily(req.user!.sub, req.user!.sessionId, reason);
    await tokenService.unlockSession(req.user!.sessionId);
    res.clearCookie('refreshToken', { path: '/api/v1/auth' });
    res.status(403).json({ success: false, errors: [{ code: 'SESSION_TERMINATED', message }] });
  };

  if (!user || !user.isActive || user.deletedAt || user.isLocked || !user.passwordHash) {
    await terminate('Your account is no longer available. Please sign in again.', 'unlock_account_unavailable');
    return;
  }

  const valid = await passwordService.compare(password, user.passwordHash);
  if (!valid) {
    const policy = await prisma.passwordPolicy.findUnique({
      where: { companyId: req.user!.companyId },
      select: { maxFailedAttempts: true },
    });
    const maxAttempts = policy?.maxFailedAttempts ?? 5;
    const failures = await tokenService.incrementUnlockFailures(req.user!.sessionId);
    await auditService.log({
      userId: user.id,
      email: user.email,
      companyId: req.user!.companyId,
      eventType: AuthEventType.LOGIN_FAILURE,
      status: 'failure',
      context: getContext(req),
      metadata: { reason: 'session_unlock_failed', attempts: failures, maxAttempts },
    });
    emitToCompany(req.user!.companyId, 'security:updated', { tags: ['AuditLogs'] });

    if (failures >= maxAttempts) {
      await terminate('Too many incorrect attempts. You have been signed out for security.', 'unlock_attempts_exceeded');
      return;
    }
    const remaining = maxAttempts - failures;
    res.status(422).json({
      success: false,
      errors: [{
        code: 'INVALID_PASSWORD',
        message: `Incorrect password. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      }],
    });
    return;
  }

  await tokenService.unlockSession(req.user!.sessionId);
  await auditService.log({
    userId: user.id,
    email: user.email,
    companyId: req.user!.companyId,
    eventType: AuthEventType.SESSION_UNLOCKED,
    status: 'success',
    context: getContext(req),
  });
  res.json({ success: true, data: { locked: false } });
}));

authRouter.post('/password/change', validateRequest(passwordChangeSchema), asyncHandler(async (req: Request, res: Response) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  if (newPassword !== confirmPassword) {
    res.status(422).json({ success: false, errors: [{ code: 'PASSWORD_MISMATCH', message: 'Passwords do not match' }] });
    return;
  }
  await authService.changePassword(req.user!.sub, currentPassword, newPassword, getContext(req));
  res.clearCookie('refreshToken', { path: '/api/v1/auth' });
  res.json({ success: true });
}));

// ─── MFA Management ────────────────────────────

authRouter.post('/mfa/setup', asyncHandler(async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
  if (!user) { res.status(404).json({ success: false }); return; }
  const setup = await mfaService.generateMfaSetup({ id: user.id, email: user.email });
  res.json({ success: true, data: setup });
}));

authRouter.post('/mfa/enable', validateRequest(mfaEnableSchema), asyncHandler(async (req: Request, res: Response) => {
  const { secret, code, backupCodes } = req.body;
  await mfaService.enableMfa(req.user!.sub, secret, code, backupCodes);
  await auditService.log({
    userId: req.user!.sub,
    companyId: req.user!.companyId,
    eventType: AuthEventType.MFA_ENABLED,
    status: 'success',
    context: getContext(req),
  });
  emitToUser(req.user!.sub, 'security:updated', { tags: ['Me', 'AuditLogs'] });
  res.json({ success: true, data: { mfaEnabled: true } });
}));

authRouter.post('/mfa/disable', validateRequest(mfaDisableSchema), asyncHandler(async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
  if (!user) { res.status(404).json({ success: false }); return; }
  await mfaService.disableMfa(req.user!.sub, user.mfaSecret, req.body.code);
  await auditService.log({
    userId: req.user!.sub,
    companyId: req.user!.companyId,
    eventType: AuthEventType.MFA_DISABLED,
    status: 'success',
    context: getContext(req),
  });
  emitToUser(req.user!.sub, 'security:updated', { tags: ['Me', 'AuditLogs'] });
  res.json({ success: true, data: { mfaEnabled: false } });
}));

authRouter.post('/mfa/backup-codes/regenerate', validateRequest(mfaRegenerateBackupCodesSchema), asyncHandler(async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
  if (!user) { res.status(404).json({ success: false }); return; }
  const backupCodes = await mfaService.regenerateBackupCodesWithVerification(
    req.user!.sub,
    user.mfaSecret,
    req.body.code,
  );
  await auditService.log({
    userId: req.user!.sub,
    companyId: req.user!.companyId,
    eventType: AuthEventType.MFA_VERIFY_SUCCESS,
    status: 'success',
    context: getContext(req),
    metadata: { action: 'backup_codes_regenerated' },
  });
  emitToUser(req.user!.sub, 'security:updated', { tags: ['Me', 'AuditLogs'] });
  res.json({ success: true, data: { backupCodes, remainingCount: backupCodes.length } });
}));

// ─── MFA Adoption Overview & Admin Reset (Super Admin) ───

authRouter.get('/mfa/users', superAdminOnly, asyncHandler(async (req: Request, res: Response) => {
  const users = await prisma.user.findMany({
    where: { companyId: req.user!.companyId, isActive: true, deletedAt: null },
    select: {
      id: true,
      email: true,
      mfaEnabled: true,
      mfaBackupCodes: true,
      lastLoginAt: true,
      isLocked: true,
      profile: { select: { firstName: true, lastName: true } },
      userRoles: {
        where: { role: { isActive: true } },
        select: { role: { select: { name: true } } },
      },
    },
    orderBy: [{ mfaEnabled: 'asc' }, { email: 'asc' }],
  });

  const data = users.map((u) => {
    const fullName = u.profile ? `${u.profile.firstName} ${u.profile.lastName}`.trim() : '';
    return {
      id: u.id,
      email: u.email,
      fullName: fullName || u.email,
      roles: u.userRoles.map((ur) => ur.role.name),
      mfaEnabled: u.mfaEnabled,
      mfaBackupCodesCount: u.mfaBackupCodes.length,
      lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
      isLocked: u.isLocked,
    };
  });

  const enabled = data.filter((u) => u.mfaEnabled).length;
  res.json({
    success: true,
    data,
    meta: { total: data.length, enabled, disabled: data.length - enabled },
  });
}));

authRouter.post('/mfa/users/:id/reset', superAdminOnly, validateRequest(uuidParamSchema), asyncHandler(async (req: Request, res: Response) => {
  const targetUserId = String(req.params.id);
  const targetUser = await prisma.user.findFirst({
    where: { id: targetUserId, companyId: req.user!.companyId, deletedAt: null },
    select: { id: true, email: true, mfaEnabled: true },
  });
  if (!targetUser) {
    res.status(404).json({ success: false, errors: [{ code: 'NOT_FOUND', message: 'User not found' }] });
    return;
  }

  await prisma.user.update({
    where: { id: targetUser.id },
    data: { mfaEnabled: false, mfaSecret: null, mfaBackupCodes: [] },
  });

  await auditService.log({
    userId: targetUser.id,
    email: targetUser.email,
    companyId: req.user!.companyId,
    eventType: AuthEventType.MFA_DISABLED,
    status: 'success',
    context: getContext(req),
    metadata: { reason: 'admin_mfa_reset', resetBy: req.user!.sub },
  });

  emitToUser(targetUser.id, 'security:updated', { tags: ['Me'] });
  emitToCompany(req.user!.companyId, 'security:updated', { tags: ['MfaUsers', 'AuditLogs'] });
  res.json({ success: true, data: { id: targetUser.id, mfaEnabled: false } });
}));

// ─── Devices ───────────────────────────────────

authRouter.get('/devices', asyncHandler(async (req: Request, res: Response) => {
  const fpHeader = typeof req.headers['x-device-fingerprint'] === 'string' ? req.headers['x-device-fingerprint'] : undefined;
  const isSuperAdmin = req.user!.roles.includes('Super Admin');
  const scope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
  const devices = isSuperAdmin && scope !== 'mine'
    ? await deviceService.getCompanyDevices(req.user!.companyId, req.user!.sub, req.user!.sessionId, fpHeader)
    : await deviceService.getUserDevices(req.user!.sub, req.user!.sessionId, fpHeader);
  res.json({ success: true, data: devices });
}));

authRouter.delete('/devices/others', asyncHandler(async (req: Request, res: Response) => {
  const fpHeader = typeof req.headers['x-device-fingerprint'] === 'string' ? req.headers['x-device-fingerprint'] : undefined;
  const result = await deviceService.revokeOtherDevices(req.user!.sub, req.user!.sessionId, fpHeader);
  if (result.revokedCount > 0) {
    await auditService.log({
      userId: req.user!.sub,
      companyId: req.user!.companyId,
      eventType: AuthEventType.DEVICE_REVOKED,
      status: 'success',
      context: getContext(req),
      metadata: { scope: 'other_devices', revokedCount: result.revokedCount },
    });
    await forceLogoutDeviceSockets(req.user!.sub, {
      fingerprints: result.revokedFingerprints,
      sessionIds: result.revokedSessionIds,
      message: 'This device was signed out from another session.',
    });
    emitToUser(req.user!.sub, 'devices:updated', {
      action: 'revoke_others',
      revokedCount: result.revokedCount,
    });
    emitToCompany(req.user!.companyId, 'security:updated', {
      tags: ['Devices', 'AuditLogs'],
    });
  }
  res.json({ success: true, data: { revokedCount: result.revokedCount } });
}));

authRouter.patch('/devices/:deviceId', superAdminOnly, validateRequest(renameDeviceSchema), asyncHandler(async (req: Request, res: Response) => {
  const deviceId = String(req.params.deviceId);
  const updated = await deviceService.renameCompanyDevice(
    deviceId,
    req.user!.companyId,
    String(req.body.deviceName),
  );
  if (!updated) {
    res.status(404).json({ success: false, errors: [{ code: 'NOT_FOUND', message: 'Device not found' }] });
    return;
  }
  emitToCompany(req.user!.companyId, 'security:updated', { tags: ['Devices'] });
  res.json({ success: true, data: updated });
}));

authRouter.delete('/devices/:deviceId', validateRequest(deviceIdParamSchema), asyncHandler(async (req: Request, res: Response) => {
  const deviceId = String(req.params.deviceId);
  const isSuperAdmin = req.user!.roles.includes('Super Admin');

  if (isSuperAdmin) {
    const revoked = await deviceService.revokeCompanyDevice(deviceId, req.user!.companyId);
    if (!revoked) {
      res.status(404).json({ success: false, message: 'Device not found' });
      return;
    }
    const isSelf = revoked.targetUserId === req.user!.sub;
    await auditService.log({
      userId: req.user!.sub,
      companyId: req.user!.companyId,
      eventType: AuthEventType.DEVICE_REVOKED,
      status: 'success',
      context: getContext(req),
      metadata: isSelf
        ? { deviceId }
        : { deviceId, targetUserId: revoked.targetUserId, revokedBy: req.user!.sub },
    });
    await forceLogoutDeviceSockets(revoked.targetUserId, {
      fingerprints: revoked.revokedFingerprints,
      sessionIds: revoked.revokedSessionIds,
      message: isSelf
        ? 'This device was revoked from Security Settings.'
        : 'This device was revoked by an administrator.',
    });
    emitToUser(revoked.targetUserId, 'devices:updated', { action: 'revoke', deviceId });
    emitToCompany(req.user!.companyId, 'security:updated', {
      tags: ['Devices', 'AuditLogs'],
    });
    res.status(204).send();
    return;
  }

  const revoked = await deviceService.revokeDevice(deviceId, req.user!.sub);
  await auditService.log({
    userId: req.user!.sub,
    companyId: req.user!.companyId,
    eventType: AuthEventType.DEVICE_REVOKED,
    status: 'success',
    context: getContext(req),
    metadata: { deviceId },
  });
  await forceLogoutDeviceSockets(req.user!.sub, {
    fingerprints: revoked.revokedFingerprints,
    sessionIds: revoked.revokedSessionIds,
    message: 'This device was revoked from Security Settings.',
  });
  emitToUser(req.user!.sub, 'devices:updated', { action: 'revoke', deviceId });
  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['Devices', 'AuditLogs'],
  });
  res.status(204).send();
}));

// ─── Audit Logs ────────────────────────────────

authRouter.get('/audit-logs', asyncHandler(async (req: Request, res: Response) => {
  const { userId, scope, eventType, status, from, to, search, page = '1', limit = '20' } = req.query;
  const isSuperAdmin = req.user!.roles.includes('Super Admin');
  const targetUserId = isSuperAdmin
    ? (scope === 'mine'
        ? req.user!.sub
        : (typeof userId === 'string' && userId.trim() ? userId.trim() : undefined))
    : req.user!.sub;

  const result = await auditService.getLogs({
    userId: targetUserId,
    companyId: req.user!.companyId,
    eventType: eventType as string,
    status: status as string,
    search: typeof search === 'string' && search.trim() ? search.trim() : undefined,
    from: from ? new Date(from as string) : undefined,
    to: to ? new Date(to as string) : undefined,
    page: parseInt(page as string),
    limit: parseInt(limit as string),
  });
  res.json({ success: true, ...result });
}));

// ─── User Activity Trace Map (Visual Journey) ──

authRouter.post('/activity-trace/batch', asyncHandler(async (req: Request, res: Response) => {
  const events = Array.isArray(req.body?.events) ? req.body.events : [];
  const ctx = getContext(req);
  const fp =
    (typeof req.headers['x-device-fingerprint'] === 'string' && req.headers['x-device-fingerprint']) ||
    (typeof req.body?.deviceFingerprint === 'string' ? req.body.deviceFingerprint : null);
  const count = await activityTraceService.recordBatch({
    companyId: req.user!.companyId,
    userId: req.user!.sub,
    sessionId: req.user!.sessionId,
    fingerprint: fp,
    userAgent: ctx.userAgent,
    ipAddress: ctx.ipAddress,
    events,
  });
  res.json({ success: true, data: { recorded: count } });
}));

authRouter.get('/activity-trace/sessions', superAdminOnly, asyncHandler(async (req: Request, res: Response) => {
  const { days, from, to, userId, search, eventType, limit } = req.query;
  const fromDate = typeof from === 'string' && from.trim() ? new Date(from) : undefined;
  const toDate = typeof to === 'string' && to.trim() ? new Date(to) : undefined;
  const currentFingerprint =
    typeof req.headers['x-device-fingerprint'] === 'string'
      ? req.headers['x-device-fingerprint'].trim()
      : undefined;
  const data = await activityTraceService.getSessions(req.user!.companyId, {
    days: days ? parseInt(days as string, 10) : 7,
    from: fromDate && !isNaN(fromDate.getTime()) ? fromDate : undefined,
    to: toDate && !isNaN(toDate.getTime()) ? toDate : undefined,
    userId: typeof userId === 'string' && userId.trim() ? userId.trim() : undefined,
    search: typeof search === 'string' && search.trim() ? search.trim() : undefined,
    eventType: typeof eventType === 'string' && eventType.trim() ? eventType.trim() : undefined,
    limit: limit ? parseInt(limit as string, 10) : 40,
    currentUserId: req.user!.sub,
    currentSessionId: req.user!.sessionId,
    currentFingerprint,
  });
  res.json({ success: true, data });
}));

authRouter.get('/activity-trace/timeline', superAdminOnly, asyncHandler(async (req: Request, res: Response) => {
  const { sessionId, userId, days, from, to, eventType, search, limit } = req.query;
  const fromDate = typeof from === 'string' && from.trim() ? new Date(from) : undefined;
  const toDate = typeof to === 'string' && to.trim() ? new Date(to) : undefined;
  const data = await activityTraceService.getTimeline(req.user!.companyId, {
    sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : undefined,
    userId: typeof userId === 'string' && userId.trim() ? userId.trim() : undefined,
    days: days ? parseInt(days as string, 10) : 7,
    from: fromDate && !isNaN(fromDate.getTime()) ? fromDate : undefined,
    to: toDate && !isNaN(toDate.getTime()) ? toDate : undefined,
    eventType: typeof eventType === 'string' && eventType.trim() ? eventType.trim() : undefined,
    search: typeof search === 'string' && search.trim() ? search.trim() : undefined,
    limit: limit ? parseInt(limit as string, 10) : 300,
  });
  res.json({ success: true, data });
}));

// ─── IP Policies (Admin) ──────────────────────

authRouter.get('/ip-policies', adminOnly, asyncHandler(async (req: Request, res: Response) => {
  const policies = await ipPolicyService.getPolicies(req.user!.companyId);
  const currentIp = ipPolicyService.normalizeIp(getContext(req).ipAddress);
  const currentIpAllowed = await ipPolicyService.checkIp(req.user!.companyId, req.user!.sub, currentIp);
  res.json({ success: true, data: policies, meta: { currentIp, currentIpAllowed } });
}));

authRouter.post('/ip-policies', adminOnly, validateRequest(createIpPolicySchema), asyncHandler(async (req: Request, res: Response) => {
  const { cidr, policyType: rawPolicyType, description, userId, isActive } = req.body;
  const policyType: 'allow' | 'deny' =
    rawPolicyType === 'block' || rawPolicyType === 'blacklist'
      ? 'deny'
      : rawPolicyType === 'whitelist'
        ? 'allow'
        : rawPolicyType;
  const trimmedCidr = String(cidr).trim();
  const currentIp = ipPolicyService.normalizeIp(getContext(req).ipAddress);

  // Prevent administrator from locking out their own current IP
  const wouldLockSelf = await ipPolicyService.wouldBlockIp(
    req.user!.companyId,
    req.user!.sub,
    currentIp,
    { mode: 'create', policyType, cidr: trimmedCidr, userId: userId || null, isActive },
  );
  if (wouldLockSelf) {
    res.status(400).json({
      success: false,
      errors: [
        {
          code: 'SELF_IP_BLOCKED',
          message: `Cannot apply this rule because it would block your own current IP address (${currentIp}). Allow your current IP first.`,
        },
      ],
    });
    return;
  }

  const trimmedDescription = typeof description === 'string' ? description.trim() : undefined;
  const policy = await ipPolicyService.createPolicy({
    cidr: trimmedCidr,
    policyType,
    description: trimmedDescription || undefined,
    userId: userId || undefined,
    isActive,
    companyId: req.user!.companyId,
    createdBy: req.user!.sub,
  });

  // Immediately revoke sessions & kick active sockets from newly blocked IPs
  const [revokedSessions, kickedSockets] = await Promise.all([
    ipPolicyService.revokeBlockedSessions(req.user!.companyId),
    enforceCompanyIpPolicyOnSockets(req.user!.companyId),
  ]);
  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['IpPolicies', 'AuditLogs'],
  });

  res.status(201).json({
    success: true,
    data: policy,
    meta: { revokedSessions, kickedSockets },
  });
}));

authRouter.patch('/ip-policies/:id/toggle', adminOnly, validateRequest(toggleIpPolicySchema), asyncHandler(async (req: Request, res: Response) => {
  const policyId = String(req.params.id);
  const nextActive = Boolean(req.body.isActive);
  const currentIp = ipPolicyService.normalizeIp(getContext(req).ipAddress);

  // Prevent administrator from locking out their own current IP
  const wouldLockSelf = await ipPolicyService.wouldBlockIp(
    req.user!.companyId,
    req.user!.sub,
    currentIp,
    { mode: 'toggle', id: policyId, isActive: nextActive },
  );
  if (wouldLockSelf) {
    res.status(400).json({
      success: false,
      errors: [
        {
          code: 'SELF_IP_BLOCKED',
          message: `Cannot change this rule because it would block your own current IP address (${currentIp}).`,
        },
      ],
    });
    return;
  }

  const updated = await ipPolicyService.togglePolicy(
    policyId,
    req.user!.companyId,
    nextActive,
  );
  if (!updated) {
    res.status(404).json({ success: false, errors: [{ code: 'NOT_FOUND', message: 'IP policy not found' }] });
    return;
  }

  const [revokedSessions, kickedSockets] = await Promise.all([
    ipPolicyService.revokeBlockedSessions(req.user!.companyId),
    enforceCompanyIpPolicyOnSockets(req.user!.companyId),
  ]);
  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['IpPolicies', 'AuditLogs'],
  });

  const currentIpAllowed = await ipPolicyService.checkIp(req.user!.companyId, req.user!.sub, currentIp);
  res.json({
    success: true,
    data: updated,
    meta: { currentIp, currentIpAllowed, revokedSessions, kickedSockets },
  });
}));

authRouter.delete('/ip-policies/:id', adminOnly, validateRequest(uuidParamSchema), asyncHandler(async (req: Request, res: Response) => {
  const policyId = String(req.params.id);
  const currentIp = ipPolicyService.normalizeIp(getContext(req).ipAddress);

  // Prevent deleting an Allow rule that would leave the administrator's own IP blocked by remaining Allow rules
  const wouldLockSelf = await ipPolicyService.wouldBlockIp(
    req.user!.companyId,
    req.user!.sub,
    currentIp,
    { mode: 'delete', id: policyId },
  );
  if (wouldLockSelf) {
    res.status(400).json({
      success: false,
      errors: [
        {
          code: 'SELF_IP_BLOCKED',
          message: `Cannot delete this rule because other active Allow rules would block your own current IP (${currentIp}).`,
        },
      ],
    });
    return;
  }

  await ipPolicyService.deletePolicy(policyId, req.user!.companyId);
  await Promise.all([
    ipPolicyService.revokeBlockedSessions(req.user!.companyId),
    enforceCompanyIpPolicyOnSockets(req.user!.companyId),
  ]);
  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['IpPolicies', 'AuditLogs'],
  });
  res.status(204).send();
}));

// ─── Locked Accounts (Admin) ──────────────────

authRouter.get('/locked-accounts', adminOnly, asyncHandler(async (req: Request, res: Response) => {
  const [users, lockedDevices, policy] = await Promise.all([
    prisma.user.findMany({
      where: { companyId: req.user!.companyId, isLocked: true, deletedAt: null },
      select: {
        id: true,
        email: true,
        manualLock: true,
        failedAttempts: true,
        lockedAt: true,
        lockedUntil: true,
        lockedReason: true,
        profile: { select: { firstName: true, lastName: true } },
      },
      orderBy: { lockedAt: 'desc' },
    }),
    prisma.userDevice.findMany({
      where: {
        isLocked: true,
        revokedAt: null,
        user: { companyId: req.user!.companyId, deletedAt: null },
      },
      select: {
        id: true,
        userId: true,
        deviceName: true,
        deviceType: true,
        os: true,
        browser: true,
        lastIp: true,
        lockedAt: true,
        lockedUntil: true,
        lockedReason: true,
        user: {
          select: {
            id: true,
            email: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
      },
      orderBy: { lockedAt: 'desc' },
    }),
    prisma.passwordPolicy.findUnique({
      where: { companyId: req.user!.companyId },
      select: { lockoutDurationMins: true },
    }),
  ]);

  const lockoutMins = policy?.lockoutDurationMins ?? 30;
  const now = Date.now();
  const userRows = users.map((u) => {
    const fullName = u.profile
      ? `${u.profile.firstName} ${u.profile.lastName}`.trim()
      : u.email;
    const autoUnlockMs = u.lockedUntil
      ? u.lockedUntil.getTime()
      : !u.manualLock && u.lockedAt
        ? u.lockedAt.getTime() + lockoutMins * 60 * 1000
        : null;
    const autoUnlockAt = autoUnlockMs ? new Date(autoUnlockMs).toISOString() : null;
    return {
      id: u.id,
      targetType: 'user' as const,
      email: u.email,
      fullName: fullName || u.email,
      deviceId: null as string | null,
      deviceName: null as string | null,
      deviceType: null as string | null,
      os: null as string | null,
      browser: null as string | null,
      lastIp: null as string | null,
      isManualLock: u.manualLock,
      failedAttempts: u.failedAttempts,
      lockedAt: u.lockedAt ? u.lockedAt.toISOString() : null,
      lockedReason: u.lockedReason || (u.manualLock ? 'Locked by administrator' : 'Too many failed login attempts'),
      autoUnlockAt,
      isExpired: autoUnlockMs !== null ? now >= autoUnlockMs : false,
    };
  });

  const deviceRows = lockedDevices.map((d) => {
    const fullName = d.user?.profile
      ? `${d.user.profile.firstName} ${d.user.profile.lastName}`.trim()
      : d.user?.email || '';
    const autoUnlockMs = d.lockedUntil ? d.lockedUntil.getTime() : null;
    const autoUnlockAt = autoUnlockMs ? new Date(autoUnlockMs).toISOString() : null;
    return {
      id: d.id,
      targetType: 'device' as const,
      email: d.user?.email || '',
      fullName: fullName || d.user?.email || 'Unknown User',
      deviceId: d.id,
      deviceName: d.deviceName || 'Unknown Device',
      deviceType: d.deviceType || 'desktop',
      os: d.os || null,
      browser: d.browser || null,
      lastIp: d.lastIp || null,
      isManualLock: true,
      failedAttempts: 0,
      lockedAt: d.lockedAt ? d.lockedAt.toISOString() : null,
      lockedReason: d.lockedReason || 'Device locked by administrator',
      autoUnlockAt,
      isExpired: autoUnlockMs !== null ? now >= autoUnlockMs : false,
    };
  });

  const data = [...userRows, ...deviceRows].sort((a, b) => {
    const ta = a.lockedAt ? new Date(a.lockedAt).getTime() : 0;
    const tb = b.lockedAt ? new Date(b.lockedAt).getTime() : 0;
    return tb - ta;
  });

  res.json({ success: true, data });
}));

authRouter.get('/lockable-users', superAdminOnly, asyncHandler(async (req: Request, res: Response) => {
  const users = await prisma.user.findMany({
    where: {
      companyId: req.user!.companyId,
      isActive: true,
      isLocked: false,
      deletedAt: null,
      id: { not: req.user!.sub },
      NOT: {
        userRoles: {
          some: { role: { name: 'Super Admin', isActive: true } },
        },
      },
    },
    select: {
      id: true,
      email: true,
      profile: { select: { firstName: true, lastName: true } },
      userRoles: {
        where: { role: { isActive: true } },
        select: { role: { select: { name: true } } },
      },
    },
    orderBy: { email: 'asc' },
  });

  const data = users.map((u) => {
    const fullName = u.profile ? `${u.profile.firstName} ${u.profile.lastName}`.trim() : '';
    return {
      id: u.id,
      email: u.email,
      fullName: fullName || u.email,
      roles: u.userRoles.map((ur) => ur.role.name),
    };
  });

  res.json({ success: true, data });
}));

authRouter.post('/locked-accounts/lock', superAdminOnly, validateRequest(lockAccountSchema), asyncHandler(async (req: Request, res: Response) => {
  const targetUserId = String(req.body.userId);
  const reason = typeof req.body.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Locked by administrator';

  if (targetUserId === req.user!.sub) {
    res.status(400).json({
      success: false,
      errors: [{ code: 'SELF_LOCK_FORBIDDEN', message: 'You cannot lock your own account.' }],
    });
    return;
  }

  const targetUser = await prisma.user.findFirst({
    where: { id: targetUserId, companyId: req.user!.companyId, deletedAt: null },
    select: {
      id: true,
      email: true,
      profile: { select: { firstName: true, lastName: true } },
      userRoles: {
        where: { role: { name: 'Super Admin', isActive: true } },
        select: { id: true },
      },
    },
  });
  if (!targetUser) {
    res.status(404).json({ success: false, errors: [{ code: 'NOT_FOUND', message: 'User not found' }] });
    return;
  }
  if (targetUser.userRoles.length > 0) {
    res.status(400).json({
      success: false,
      errors: [{ code: 'SUPER_ADMIN_LOCK_FORBIDDEN', message: 'Super Admin accounts cannot be locked.' }],
    });
    return;
  }

  const rawDuration = req.body.durationMinutes;
  const durationMinutes =
    typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
      ? Math.round(rawDuration)
      : null;
  const now = new Date();
  const lockedUntil = durationMinutes ? new Date(now.getTime() + durationMinutes * 60 * 1000) : null;

  await prisma.user.update({
    where: { id: targetUser.id },
    data: {
      isLocked: true,
      manualLock: true,
      lockedAt: now,
      lockedUntil,
      lockedReason: reason,
    },
  });

  // Immediately revoke all sessions and disconnect live sockets of the locked user
  const durationText = durationMinutes ? ` for ${durationMinutes} minute${durationMinutes === 1 ? '' : 's'}` : '';
  await tokenService.revokeAllUserTokens(targetUser.id);
  await forceLogoutUserSockets(
    targetUser.id,
    'ACCOUNT_LOCKED',
    `Your account has been locked by an administrator${durationText}: ${reason}`,
  );

  await auditService.log({
    userId: targetUser.id,
    email: targetUser.email,
    companyId: req.user!.companyId,
    eventType: AuthEventType.ACCOUNT_LOCKED,
    status: 'success',
    context: getContext(req),
    metadata: {
      manual: true,
      reason,
      durationMinutes,
      lockedUntil: lockedUntil ? lockedUntil.toISOString() : null,
      lockedBy: req.user!.sub,
    },
  });

  const targetName = targetUser.profile
    ? `${targetUser.profile.firstName} ${targetUser.profile.lastName}`.trim()
    : '';
  const targetLabel = targetName ? `${targetName} (${targetUser.email})` : targetUser.email;
  await authService.notifySecurityAlert(
    req.user!.companyId,
    'security_account_locked',
    'Account Manually Locked',
    `${targetLabel} was manually locked by an administrator${durationText} (${reason}).`,
  );

  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['LockedAccounts', 'Devices', 'AuditLogs', 'MfaUsers'],
  });
  res.json({
    success: true,
    data: {
      id: targetUser.id,
      isLocked: true,
      isManualLock: true,
      autoUnlockAt: lockedUntil ? lockedUntil.toISOString() : null,
    },
  });
}));

authRouter.post('/devices/:deviceId/lock', superAdminOnly, validateRequest(lockDeviceSchema), asyncHandler(async (req: Request, res: Response) => {
  const deviceId = String(req.params.deviceId);
  const reason = typeof req.body.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Device locked by administrator';

  const device = await prisma.userDevice.findFirst({
    where: { id: deviceId, revokedAt: null, user: { companyId: req.user!.companyId, deletedAt: null } },
    select: {
      id: true,
      userId: true,
      deviceName: true,
      fingerprint: true,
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
  });

  if (!device) {
    res.status(404).json({ success: false, errors: [{ code: 'NOT_FOUND', message: 'Device not found' }] });
    return;
  }
  if (device.userId === req.user!.sub || (device.user?.userRoles?.length ?? 0) > 0) {
    res.status(400).json({
      success: false,
      errors: [{ code: 'SUPER_ADMIN_DEVICE_LOCK_FORBIDDEN', message: 'Super Admin or your own devices cannot be locked.' }],
    });
    return;
  }

  const rawDuration = req.body.durationMinutes;
  const durationMinutes =
    typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
      ? Math.round(rawDuration)
      : null;
  const now = new Date();
  const lockedUntil = durationMinutes ? new Date(now.getTime() + durationMinutes * 60 * 1000) : null;

  await prisma.userDevice.update({
    where: { id: device.id },
    data: {
      isLocked: true,
      lockedAt: now,
      lockedUntil,
      lockedReason: reason,
    },
  });

  const durationText = durationMinutes ? ` for ${durationMinutes} minute${durationMinutes === 1 ? '' : 's'}` : '';
  const revokedSessionIds = await tokenService.revokeDeviceTokens(device.userId, device.id);
  await forceLogoutDeviceSockets(device.userId, {
    fingerprints: device.fingerprint ? [device.fingerprint] : [],
    sessionIds: revokedSessionIds,
    message: `This device has been locked by an administrator${durationText}: ${reason}`,
  });
  emitToUser(device.userId, 'devices:updated', { action: 'locked' });

  await auditService.log({
    userId: device.userId,
    email: device.user?.email,
    companyId: req.user!.companyId,
    eventType: AuthEventType.ACCOUNT_LOCKED,
    status: 'success',
    context: getContext(req),
    metadata: {
      targetType: 'device',
      deviceId: device.id,
      deviceName: device.deviceName || 'Unknown Device',
      manual: true,
      reason,
      durationMinutes,
      lockedUntil: lockedUntil ? lockedUntil.toISOString() : null,
      lockedBy: req.user!.sub,
    },
  });

  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['LockedAccounts', 'Devices', 'AuditLogs'],
  });
  res.json({
    success: true,
    data: {
      id: device.id,
      targetType: 'device',
      isLocked: true,
      autoUnlockAt: lockedUntil ? lockedUntil.toISOString() : null,
    },
  });
}));

authRouter.post('/devices/:deviceId/unlock', adminOnly, validateRequest(deviceIdParamSchema), asyncHandler(async (req: Request, res: Response) => {
  const deviceId = String(req.params.deviceId);
  const device = await prisma.userDevice.findFirst({
    where: { id: deviceId, user: { companyId: req.user!.companyId, deletedAt: null } },
    select: { id: true, userId: true, deviceName: true, user: { select: { email: true } } },
  });

  if (!device) {
    res.status(404).json({ success: false, errors: [{ code: 'NOT_FOUND', message: 'Device not found' }] });
    return;
  }

  await prisma.userDevice.update({
    where: { id: device.id },
    data: { isLocked: false, lockedAt: null, lockedUntil: null, lockedReason: null },
  });

  await auditService.log({
    userId: device.userId,
    email: device.user?.email,
    companyId: req.user!.companyId,
    eventType: AuthEventType.ACCOUNT_UNLOCKED,
    status: 'success',
    context: getContext(req),
    metadata: {
      targetType: 'device',
      deviceId: device.id,
      deviceName: device.deviceName || 'Unknown Device',
      reason: 'admin_manual_unlock',
      unlockedBy: req.user!.sub,
    },
  });

  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['LockedAccounts', 'Devices', 'AuditLogs'],
  });
  res.json({ success: true, data: { id: device.id, unlocked: true } });
}));

authRouter.post('/locked-accounts/unlock-all', adminOnly, asyncHandler(async (req: Request, res: Response) => {
  const [lockedUsers, lockedDevices] = await Promise.all([
    prisma.user.findMany({
      where: { companyId: req.user!.companyId, isLocked: true, deletedAt: null },
      select: { id: true, email: true },
    }),
    prisma.userDevice.findMany({
      where: { isLocked: true, revokedAt: null, user: { companyId: req.user!.companyId, deletedAt: null } },
      select: { id: true, userId: true, deviceName: true, user: { select: { email: true } } },
    }),
  ]);

  if (lockedUsers.length === 0 && lockedDevices.length === 0) {
    res.json({ success: true, data: { unlockedCount: 0 } });
    return;
  }

  if (lockedUsers.length > 0) {
    const ids = lockedUsers.map((u) => u.id);
    await prisma.user.updateMany({
      where: { id: { in: ids }, companyId: req.user!.companyId },
      data: { isLocked: false, manualLock: false, lockedAt: null, lockedUntil: null, lockedReason: null, failedAttempts: 0 },
    });
  }
  if (lockedDevices.length > 0) {
    const devIds = lockedDevices.map((d) => d.id);
    await prisma.userDevice.updateMany({
      where: { id: { in: devIds } },
      data: { isLocked: false, lockedAt: null, lockedUntil: null, lockedReason: null },
    });
  }

  const ctx = getContext(req);
  await Promise.all([
    ...lockedUsers.map((u) =>
      auditService.log({
        userId: u.id,
        email: u.email,
        companyId: req.user!.companyId,
        eventType: AuthEventType.ACCOUNT_UNLOCKED,
        status: 'success',
        context: ctx,
        metadata: { targetType: 'user', reason: 'admin_unlock_all', unlockedBy: req.user!.sub },
      }),
    ),
    ...lockedDevices.map((d) =>
      auditService.log({
        userId: d.userId,
        email: d.user?.email,
        companyId: req.user!.companyId,
        eventType: AuthEventType.ACCOUNT_UNLOCKED,
        status: 'success',
        context: ctx,
        metadata: {
          targetType: 'device',
          deviceId: d.id,
          deviceName: d.deviceName || 'Unknown Device',
          reason: 'admin_unlock_all',
          unlockedBy: req.user!.sub,
        },
      }),
    ),
  ]);

  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['LockedAccounts', 'Devices', 'AuditLogs', 'MfaUsers'],
  });
  res.json({ success: true, data: { unlockedCount: lockedUsers.length + lockedDevices.length } });
}));

authRouter.post('/locked-accounts/:id/unlock', adminOnly, validateRequest(uuidParamSchema), asyncHandler(async (req: Request, res: Response) => {
  const userId = String(req.params.id);
  const user = await prisma.user.findFirst({
    where: { id: userId, companyId: req.user!.companyId, deletedAt: null },
    select: { id: true, email: true, isLocked: true },
  });

  if (!user) {
    res.status(404).json({ success: false, errors: [{ code: 'NOT_FOUND', message: 'User not found' }] });
    return;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { isLocked: false, manualLock: false, lockedAt: null, lockedUntil: null, lockedReason: null, failedAttempts: 0 },
  });

  await auditService.log({
    userId: user.id,
    email: user.email,
    companyId: req.user!.companyId,
    eventType: AuthEventType.ACCOUNT_UNLOCKED,
    status: 'success',
    context: getContext(req),
    metadata: { reason: 'admin_manual_unlock', unlockedBy: req.user!.sub },
  });
  emitToCompany(req.user!.companyId, 'security:updated', {
    tags: ['LockedAccounts', 'AuditLogs', 'MfaUsers'],
  });

  res.json({ success: true, data: { id: user.id, unlocked: true } });
}));

// ─── Password Policy ──────────────────────────

// Read-only requirements for any authenticated user (used by Change Password checklist & read-only Password Policy view)
authRouter.get('/password-policy/requirements', asyncHandler(async (req: Request, res: Response) => {
  const data = await authSettingsService.getPasswordPolicyRequirements(req.user!.companyId);
  res.json({ success: true, data });
}));

authRouter.get('/password-policy', adminOnly, asyncHandler(async (req: Request, res: Response) => {
  const data = await authSettingsService.getPasswordPolicy(req.user!.companyId);
  res.json({ success: true, data });
}));

authRouter.put('/password-policy', adminOnly, validateRequest(updatePasswordPolicySchema), asyncHandler(async (req: Request, res: Response) => {
  const { policy, enforcedRevokedDevices } = await authSettingsService.updatePasswordPolicy(
    req.user!.companyId,
    req.user!.sub,
    req.body as Record<string, unknown>,
    getContext(req),
  );
  res.json({ success: true, data: policy, meta: { enforcedRevokedDevices } });
}));

// ─── Security Alert Preferences (Super Admin Only) ──

authRouter.get('/security-alerts', superAdminOnly, asyncHandler(async (req: Request, res: Response) => {
  const data = await authSettingsService.getSecurityAlerts(req.user!.sub);
  res.json({ success: true, data });
}));

authRouter.put('/security-alerts', superAdminOnly, validateRequest(updateSecurityAlertsSchema), asyncHandler(async (req: Request, res: Response) => {
  const data = await authSettingsService.updateSecurityAlerts(
    req.user!.sub,
    req.body as Record<string, { inApp: boolean; email: boolean } | undefined>,
  );
  res.json({ success: true, data });
}));

// ─── Current User (Me) ────────────────────────

authRouter.get('/me', asyncHandler(async (req: Request, res: Response) => {
  const data = await authSettingsService.getCurrentUserProfile(
    req.user!.sub,
    req.user!.companyId,
    req.user!.roles,
  );
  if (!data) { res.status(404).json({ success: false }); return; }
  res.json({ success: true, data });
}));

// ─── Email Verification ────────────────────────

authRouter.post('/send-verification', authSensitiveRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  const result = await authSettingsService.sendEmailVerification(req.user!.sub);
  if (!result.found) { res.status(404).json({ success: false }); return; }
  res.json({ success: true, data: { message: result.message } });
}));

authRouter.post('/verify-email', authSensitiveRateLimiter, validateRequest(verifyEmailSchema), asyncHandler(async (req: Request, res: Response) => {
  const result = await authSettingsService.verifyEmailToken(req.body.token);
  if (!result.ok) {
    res.status(400).json({ success: false, errors: [{ message: result.message }] });
    return;
  }
  res.json({ success: true, data: { message: result.message } });
}));

// ═══════════════════════════════════════════════════
// SSO — SINGLE SIGN-ON (delegated to sso.routes.ts)
// ═══════════════════════════════════════════════════
authRouter.use('/sso', ssoRouter);
