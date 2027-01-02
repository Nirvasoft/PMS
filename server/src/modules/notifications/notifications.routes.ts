import { Router, type Request, type Response } from 'express';
import { asyncHandler } from '../../middleware';
import { param, parsePagination, isSuperAdminRoles } from '../../common/http/requestHelpers';
import { prisma } from '../../common/database';
import { emitToUser } from '../../common/socket';
import { notificationService } from './services/notification.service';
import { templateService } from './services/template.service';
import { AppError } from '../../common/errors';
import { requireModuleAccess } from '../auth/guards/roleGuard';

const notifAdminGuard = requireModuleAccess({
  read: ['notifications.logs', 'notifications.manage', 'notifications.send'],
  write: ['notifications.send', 'notifications.manage'],
});

const SUPER_ADMIN_SECURITY_TEMPLATES = [
  {
    code: 'security_new_device_login',
    name: 'User Sign-In Activity',
    description: 'Notify Super Admins whenever any user or Super Admin signs in from any device or IP.',
    isCritical: true,
    channels: ['in_app', 'email'],
  },
  {
    code: 'security_login_failed',
    name: 'Failed Login Attempt',
    description: 'Notify Super Admins whenever an invalid password or MFA verification code is submitted.',
    isCritical: true,
    channels: ['in_app', 'email'],
  },
  {
    code: 'security_account_locked',
    name: 'Account Lockout',
    description: 'Notify Super Admins when repeated failed login attempts temporarily lock any user account.',
    isCritical: true,
    channels: ['in_app', 'email'],
  },
  {
    code: 'security_password_changed',
    name: 'Password Changed',
    description: 'Notify Super Admins whenever any user changes their account password.',
    isCritical: true,
    channels: ['in_app', 'email'],
  },
  {
    code: 'security_ip_blocked',
    name: 'Blocked IP Access Attempt',
    description: 'Notify Super Admins when a login or session is blocked by an active IP policy rule.',
    isCritical: true,
    channels: ['in_app', 'email'],
  },
] as const;

export const notificationsRouter = Router();

// ─── Send Notification (admin / internal) ──────

notificationsRouter.post('/send', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const result = await notificationService.send({
    ...req.body,
    // Always enforce caller's companyId — never allow cross-tenant notification spoofing
    companyId: req.user!.companyId,
  });
  res.status(202).json({ success: true, data: result });
}));

// ─── In-App Notifications (user's own) ─────────

notificationsRouter.get('/in-app', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.sub;
  const isSuperAdmin = isSuperAdminRoles(req.user!.roles);
  const { isRead } = req.query;

  const baseFilter: Record<string, unknown> = { userId };
  if (!isSuperAdmin) {
    baseFilter.NOT = { entityType: 'security_alert' };
  }

  const where: Record<string, unknown> = { ...baseFilter };
  if (isRead !== undefined) where.isRead = isRead === 'true';

  const { page: pageNum, limit: limitNum, skip } = parsePagination(req.query as Record<string, unknown>, {
    defaultLimit: 20,
    maxLimit: 100,
  });

  const [data, total, unreadCount] = await Promise.all([
    prisma.inAppNotification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limitNum,
    }),
    prisma.inAppNotification.count({ where }),
    prisma.inAppNotification.count({ where: { ...baseFilter, isRead: false } }),
  ]);

  res.json({
    success: true,
    data,
    meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum), unreadCount },
  });
}));

notificationsRouter.put('/in-app/:id/read', asyncHandler(async (req: Request, res: Response) => {
  const notif = await prisma.inAppNotification.findFirst({
    where: { id: param(req, 'id'), userId: req.user!.sub },
  });
  if (!notif) throw AppError.notFound('Notification');

  await prisma.inAppNotification.update({
    where: { id: notif.id },
    data: { isRead: true, readAt: new Date() },
  });
  res.json({ success: true });
}));

notificationsRouter.post('/in-app/read-all', asyncHandler(async (req: Request, res: Response) => {
  await prisma.inAppNotification.updateMany({
    where: { userId: req.user!.sub, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  res.json({ success: true });
}));

notificationsRouter.delete('/in-app/:id', asyncHandler(async (req: Request, res: Response) => {
  await prisma.inAppNotification.deleteMany({
    where: { id: param(req, 'id'), userId: req.user!.sub },
  });
  res.status(204).send();
}));

// ─── Notification Preferences ──────────────────

notificationsRouter.get('/preferences', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.sub;

  // Get all templates (Super Admin sees built-in security_* alerts; non-Super Admin never sees security_*)
  const isSuperAdmin = req.user!.roles.includes('Super Admin');
  const allTemplates = await templateService.findAll(req.user!.companyId);
  const baseTemplates = isSuperAdmin
    ? allTemplates
    : allTemplates.filter(t => !t.code.toLowerCase().startsWith('security_'));

  const existingCodes = new Set(baseTemplates.map(t => t.code));
  const templates = isSuperAdmin
    ? [
        ...baseTemplates,
        ...SUPER_ADMIN_SECURITY_TEMPLATES
          .filter(st => !existingCodes.has(st.code))
          .map(st => ({
            code: st.code,
            name: st.name,
            description: st.description,
            isCritical: st.isCritical,
            channels: [...st.channels],
          })),
      ]
    : baseTemplates;

  // Get user prefs
  const prefs = await prisma.notificationPreference.findMany({
    where: { userId },
  });
  const prefMap = new Map(prefs.map(p => [p.templateCode, p]));

  // Merge: template list with user prefs (defaults if no pref exists)
  const merged = templates.map(t => {
    const p = prefMap.get(t.code);
    return {
      templateCode: t.code,
      name: t.name,
      description: t.description ?? null,
      isCritical: Boolean(t.isCritical),
      channels: t.channels,
      emailEnabled: p?.emailEnabled ?? true,
      smsEnabled: p?.smsEnabled ?? false,
      pushEnabled: p?.pushEnabled ?? true,
      inAppEnabled: p?.inAppEnabled ?? true,
    };
  });

  const anyPref = prefs.find(p => p.quietHoursStart && p.quietHoursEnd) ?? prefs[0];
  res.json({
    success: true,
    data: {
      preferences: merged,
      quietHoursStart: anyPref?.quietHoursStart || null,
      quietHoursEnd: anyPref?.quietHoursEnd || null,
    },
  });
}));

notificationsRouter.put('/preferences', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.sub;
  const isSuperAdmin = req.user!.roles.includes('Super Admin');
  const { preferences, quietHoursStart, quietHoursEnd } = req.body;

  let touchedSecurityAlert = false;
  if (Array.isArray(preferences)) {
    for (const p of preferences) {
      const code = String(p.templateCode || '');
      const isSecurityCode = code.toLowerCase().startsWith('security_');
      if (isSecurityCode && !isSuperAdmin) continue;
      if (isSecurityCode) touchedSecurityAlert = true;

      await prisma.notificationPreference.upsert({
        where: { userId_templateCode: { userId, templateCode: code } },
        create: {
          userId,
          templateCode: code,
          emailEnabled: p.emailEnabled ?? true,
          smsEnabled: p.smsEnabled ?? false,
          pushEnabled: p.pushEnabled ?? true,
          inAppEnabled: p.inAppEnabled ?? true,
          quietHoursStart: quietHoursStart || null,
          quietHoursEnd: quietHoursEnd || null,
        },
        update: {
          emailEnabled: p.emailEnabled,
          smsEnabled: p.smsEnabled,
          pushEnabled: p.pushEnabled,
          inAppEnabled: p.inAppEnabled,
          quietHoursStart: quietHoursStart || null,
          quietHoursEnd: quietHoursEnd || null,
        },
      });
    }
  }

  if (touchedSecurityAlert) {
    emitToUser(userId, 'security:updated', { tags: ['SecurityAlerts'] });
  }

  res.json({ success: true });
}));

// ─── Notification Logs (admin) ─────────────────

notificationsRouter.get('/logs', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const { recipientId, channel, status, page = '1', limit = '50' } = req.query;
  const companyId = req.user!.companyId;

  const where: Record<string, unknown> = { companyId };
  if (recipientId) where.recipientId = recipientId;
  if (channel) where.channel = channel;
  if (status) where.status = status;

  const pageNum = parseInt(page as string);
  const limitNum = parseInt(limit as string);

  const [data, total] = await Promise.all([
    prisma.notificationLog.findMany({
      where,
      include: {
        recipient: {
          select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.notificationLog.count({ where }),
  ]);

  res.json({
    success: true,
    data,
    meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
  });
}));

notificationsRouter.post('/logs/:id/retry', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const log = await prisma.notificationLog.findUnique({ where: { id: param(req, 'id') } });
  if (!log) throw AppError.notFound('Notification log');

  // Re-send via the main service
  await notificationService.send({
    templateCode: log.templateCode || '',
    companyId: log.companyId || req.user!.companyId,
    recipientIds: log.recipientId ? [log.recipientId] : [],
    channels: [log.channel],
    entityType: log.entityType || undefined,
    entityId: log.entityId || undefined,
  });

  // Mark original as retried
  await prisma.notificationLog.update({
    where: { id: log.id },
    data: { retryCount: { increment: 1 } },
  });

  res.json({ success: true });
}));

// ─── Templates (admin CRUD) ───────────────────

export const templatesRouter = Router();

templatesRouter.use(notifAdminGuard);

templatesRouter.get('/', asyncHandler(async (req: Request, res: Response) => {
  const data = await templateService.findAll(req.user!.companyId);
  res.json({ success: true, data });
}));

templatesRouter.post('/', asyncHandler(async (req: Request, res: Response) => {
  const data = await templateService.create({
    ...req.body,
    companyId: req.body.companyId || req.user!.companyId,
  });
  res.status(201).json({ success: true, data });
}));

templatesRouter.put('/:id', asyncHandler(async (req: Request, res: Response) => {
  const data = await templateService.update(param(req, 'id'), req.body);
  res.json({ success: true, data });
}));

templatesRouter.delete('/:id', asyncHandler(async (req: Request, res: Response) => {
  const template = await prisma.notificationTemplate.findUnique({ where: { id: param(req, 'id') } });
  if (!template) throw AppError.notFound('Template');
  await prisma.notificationTemplate.delete({ where: { id: template.id } });
  res.status(204).send();
}));

// ─── Scheduled Notifications ──────────────────

notificationsRouter.post('/schedule', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const { templateCode, recipientIds, variables, channels, scheduledAt, recurrenceCron, entityType, entityId } = req.body;

  if (!templateCode || !recipientIds?.length || !scheduledAt) {
    throw AppError.validation('templateCode, recipientIds, and scheduledAt are required');
  }

  const scheduled = await prisma.scheduledNotification.create({
    data: {
      companyId: req.user!.companyId,
      templateCode,
      recipientIds,
      variables: variables || {},
      channels: channels || [],
      scheduledAt: new Date(scheduledAt),
      recurrenceCron: recurrenceCron || null,
      entityType,
      entityId,
      createdBy: req.user!.sub,
    },
  });

  res.status(201).json({ success: true, data: scheduled });
}));

notificationsRouter.get('/schedule', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const { status, page = '1', limit = '20' } = req.query;
  const companyId = req.user!.companyId;

  const where: Record<string, unknown> = { companyId };
  if (status) where.status = status;

  const pageNum = parseInt(page as string);
  const limitNum = parseInt(limit as string);

  const [data, total] = await Promise.all([
    prisma.scheduledNotification.findMany({
      where,
      orderBy: { scheduledAt: 'asc' },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
      include: {
        creator: {
          select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } },
        },
      },
    }),
    prisma.scheduledNotification.count({ where }),
  ]);

  res.json({
    success: true,
    data,
    meta: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
  });
}));

notificationsRouter.delete('/schedule/:id', notifAdminGuard, asyncHandler(async (req: Request, res: Response) => {
  const item = await prisma.scheduledNotification.findFirst({
    where: { id: param(req, 'id'), companyId: req.user!.companyId },
  });
  if (!item) throw AppError.notFound('Scheduled notification');
  if (item.status === 'sent') throw AppError.validation('Cannot cancel an already-sent notification');

  await prisma.scheduledNotification.update({
    where: { id: item.id },
    data: { status: 'cancelled' },
  });

  res.json({ success: true });
}));

// ─── Push Device Tokens ───────────────────────

notificationsRouter.post('/push-tokens', asyncHandler(async (req: Request, res: Response) => {
  const { token, platform, deviceName } = req.body;
  const userId = req.user!.sub;

  if (!token || !platform) {
    throw AppError.validation('token and platform are required');
  }

  if (!['ios', 'android', 'web'].includes(platform)) {
    throw AppError.validation('platform must be ios, android, or web');
  }

  const deviceToken = await prisma.pushDeviceToken.upsert({
    where: { userId_token: { userId, token } },
    create: { userId, token, platform, deviceName: deviceName || null },
    update: { platform, deviceName: deviceName || null, lastUsedAt: new Date() },
  });

  res.status(201).json({ success: true, data: deviceToken });
}));

notificationsRouter.get('/push-tokens', asyncHandler(async (req: Request, res: Response) => {
  const tokens = await prisma.pushDeviceToken.findMany({
    where: { userId: req.user!.sub },
    orderBy: { lastUsedAt: 'desc' },
  });

  res.json({ success: true, data: tokens });
}));

notificationsRouter.delete('/push-tokens/:token', asyncHandler(async (req: Request, res: Response) => {
  const token = decodeURIComponent(param(req, 'token'));
  const userId = req.user!.sub;

  await prisma.pushDeviceToken.deleteMany({
    where: { userId, token },
  });

  res.status(204).send();
}));
