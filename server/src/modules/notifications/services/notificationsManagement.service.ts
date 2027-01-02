import { prisma } from '../../../common/database';
import { emitToUser } from '../../../common/socket';
import { AppError } from '../../../common/errors';
import { isSuperAdminRoles } from '../../../common/http/requestHelpers';
import { notificationService } from './notification.service';
import { templateService } from './template.service';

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

export class NotificationsManagementService {
  async listInApp(
    userId: string,
    roles: string[],
    opts: { isRead?: string; page: number; limit: number; skip: number },
  ) {
    const isSuperAdmin = isSuperAdminRoles(roles);
    const baseFilter: Record<string, unknown> = { userId };
    if (!isSuperAdmin) {
      baseFilter.NOT = { entityType: 'security_alert' };
    }

    const where: Record<string, unknown> = { ...baseFilter };
    if (opts.isRead !== undefined) where.isRead = opts.isRead === 'true';

    const [data, total, unreadCount] = await Promise.all([
      prisma.inAppNotification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: opts.skip,
        take: opts.limit,
      }),
      prisma.inAppNotification.count({ where }),
      prisma.inAppNotification.count({ where: { ...baseFilter, isRead: false } }),
    ]);

    return {
      data,
      meta: {
        total,
        page: opts.page,
        limit: opts.limit,
        totalPages: Math.ceil(total / opts.limit),
        unreadCount,
      },
    };
  }

  async markInAppRead(id: string, userId: string): Promise<void> {
    const notif = await prisma.inAppNotification.findFirst({ where: { id, userId } });
    if (!notif) throw AppError.notFound('Notification');

    await prisma.inAppNotification.update({
      where: { id: notif.id },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async markAllInAppRead(userId: string): Promise<void> {
    await prisma.inAppNotification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
  }

  async deleteInApp(id: string, userId: string): Promise<void> {
    await prisma.inAppNotification.deleteMany({ where: { id, userId } });
  }

  async getUserPreferences(userId: string, companyId: string, roles: string[]) {
    const isSuperAdmin = isSuperAdminRoles(roles);
    const allTemplates = await templateService.findAll(companyId);
    const baseTemplates = isSuperAdmin
      ? allTemplates
      : allTemplates.filter((t) => !t.code.toLowerCase().startsWith('security_'));

    const existingCodes = new Set(baseTemplates.map((t) => t.code));
    const templates = isSuperAdmin
      ? [
          ...baseTemplates,
          ...SUPER_ADMIN_SECURITY_TEMPLATES.filter((st) => !existingCodes.has(st.code)).map((st) => ({
            code: st.code,
            name: st.name,
            description: st.description,
            isCritical: st.isCritical,
            channels: [...st.channels],
          })),
        ]
      : baseTemplates;

    const prefs = await prisma.notificationPreference.findMany({ where: { userId } });
    const prefMap = new Map(prefs.map((p) => [p.templateCode, p]));

    const merged = templates.map((t) => {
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

    const anyPref = prefs.find((p) => p.quietHoursStart && p.quietHoursEnd) ?? prefs[0];
    return {
      preferences: merged,
      quietHoursStart: anyPref?.quietHoursStart || null,
      quietHoursEnd: anyPref?.quietHoursEnd || null,
    };
  }

  async updateUserPreferences(
    userId: string,
    roles: string[],
    body: {
      preferences?: Array<{
        templateCode?: string;
        emailEnabled?: boolean;
        smsEnabled?: boolean;
        pushEnabled?: boolean;
        inAppEnabled?: boolean;
      }>;
      quietHoursStart?: string | null;
      quietHoursEnd?: string | null;
    },
  ): Promise<void> {
    const isSuperAdmin = isSuperAdminRoles(roles);
    const { preferences, quietHoursStart, quietHoursEnd } = body;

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
  }

  async listLogs(
    companyId: string,
    opts: { recipientId?: string; channel?: string; status?: string; page: number; limit: number; skip: number },
  ) {
    const where: Record<string, unknown> = { companyId };
    if (opts.recipientId) where.recipientId = opts.recipientId;
    if (opts.channel) where.channel = opts.channel;
    if (opts.status) where.status = opts.status;

    const [data, total] = await Promise.all([
      prisma.notificationLog.findMany({
        where,
        include: {
          recipient: {
            select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: opts.skip,
        take: opts.limit,
      }),
      prisma.notificationLog.count({ where }),
    ]);

    return {
      data,
      meta: { total, page: opts.page, limit: opts.limit, totalPages: Math.ceil(total / opts.limit) },
    };
  }

  async retryLog(id: string, companyId: string): Promise<void> {
    const log = await prisma.notificationLog.findFirst({ where: { id, companyId } });
    if (!log) throw AppError.notFound('Notification log');

    await notificationService.send({
      templateCode: log.templateCode || '',
      companyId: log.companyId || companyId,
      recipientIds: log.recipientId ? [log.recipientId] : [],
      channels: [log.channel],
      entityType: log.entityType || undefined,
      entityId: log.entityId || undefined,
    });

    await prisma.notificationLog.update({
      where: { id: log.id },
      data: { retryCount: { increment: 1 } },
    });
  }

  async deleteTemplate(id: string, companyId: string): Promise<void> {
    const template = await prisma.notificationTemplate.findFirst({
      where: { id, companyId },
    });
    if (!template) throw AppError.notFound('Template');
    await prisma.notificationTemplate.delete({ where: { id: template.id } });
  }

  async createScheduledNotification(
    companyId: string,
    userId: string,
    body: {
      templateCode?: string;
      recipientIds?: string[];
      variables?: Record<string, unknown>;
      channels?: string[];
      scheduledAt?: string;
      recurrenceCron?: string;
      entityType?: string;
      entityId?: string;
    },
  ) {
    const { templateCode, recipientIds, variables, channels, scheduledAt, recurrenceCron, entityType, entityId } = body;
    if (!templateCode || !recipientIds?.length || !scheduledAt) {
      throw AppError.validation('templateCode, recipientIds, and scheduledAt are required');
    }

    return prisma.scheduledNotification.create({
      data: {
        companyId,
        templateCode,
        recipientIds,
        variables: (variables || {}) as any,
        channels: channels || [],
        scheduledAt: new Date(scheduledAt),
        recurrenceCron: recurrenceCron || null,
        entityType,
        entityId,
        createdBy: userId,
      },
    });
  }

  async listScheduledNotifications(
    companyId: string,
    opts: { status?: string; page: number; limit: number; skip: number },
  ) {
    const where: Record<string, unknown> = { companyId };
    if (opts.status) where.status = opts.status;

    const [data, total] = await Promise.all([
      prisma.scheduledNotification.findMany({
        where,
        orderBy: { scheduledAt: 'asc' },
        skip: opts.skip,
        take: opts.limit,
        include: {
          creator: {
            select: { id: true, email: true, profile: { select: { firstName: true, lastName: true } } },
          },
        },
      }),
      prisma.scheduledNotification.count({ where }),
    ]);

    return {
      data,
      meta: { total, page: opts.page, limit: opts.limit, totalPages: Math.ceil(total / opts.limit) },
    };
  }

  async cancelScheduledNotification(id: string, companyId: string): Promise<void> {
    const item = await prisma.scheduledNotification.findFirst({ where: { id, companyId } });
    if (!item) throw AppError.notFound('Scheduled notification');
    if (item.status === 'sent') throw AppError.validation('Cannot cancel an already-sent notification');

    await prisma.scheduledNotification.update({
      where: { id: item.id },
      data: { status: 'cancelled' },
    });
  }

  async upsertPushToken(userId: string, body: { token?: string; platform?: string; deviceName?: string }) {
    const { token, platform, deviceName } = body;
    if (!token || !platform) {
      throw AppError.validation('token and platform are required');
    }
    if (!['ios', 'android', 'web'].includes(platform)) {
      throw AppError.validation('platform must be ios, android, or web');
    }

    return prisma.pushDeviceToken.upsert({
      where: { userId_token: { userId, token } },
      create: { userId, token, platform, deviceName: deviceName || null },
      update: { platform, deviceName: deviceName || null, lastUsedAt: new Date() },
    });
  }

  async listPushTokens(userId: string) {
    return prisma.pushDeviceToken.findMany({
      where: { userId },
      orderBy: { lastUsedAt: 'desc' },
    });
  }

  async deletePushToken(userId: string, encodedToken: string): Promise<void> {
    const token = decodeURIComponent(encodedToken);
    await prisma.pushDeviceToken.deleteMany({ where: { userId, token } });
  }
}

export const notificationsManagementService = new NotificationsManagementService();
