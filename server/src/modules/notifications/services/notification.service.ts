import { prisma } from '../../../common/database';
import { logger } from '../../../common/logger';
import { emitNotification } from '../../../common/socket';
import { templateService } from './template.service';
import { webPushService } from './web-push.service';

export interface SendNotificationDto {
  templateCode: string;
  companyId: string;
  recipientIds: string[];
  channels?: string[];
  variables?: Record<string, unknown>;
  entityType?: string;
  entityId?: string;
}

/**
 * Main notification dispatch service.
 * All modules call this to send notifications — never call channels directly.
 */
export class NotificationService {

  /**
   * Primary entry point: enqueue notification for async dispatch.
   * Critical templates bypass the queue and dispatch immediately.
   */
  async send(dto: SendNotificationDto): Promise<{ queued: number }> {
    const { templateCode, companyId, recipientIds, variables = {}, entityType, entityId } = dto;

    // Resolve template to check if it's critical
    let template;
    try {
      template = await templateService.findByCode(templateCode, companyId);
    } catch {
      logger.warn(`Notification template '${templateCode}' not found — skipping`, { dto });
      return { queued: 0 };
    }

    // Critical templates dispatch immediately (zero latency)
    if (template.isCritical) {
      return this.sendImmediate(dto);
    }

    // Enqueue for async dispatch
    await prisma.notificationQueueItem.create({
      data: {
        companyId,
        templateCode,
        recipientIds: recipientIds as unknown as any,
        variables: (variables || {}) as any,
        channels: dto.channels || template.channels,
        entityType,
        entityId,
        priority: 0,
      },
    });

    return { queued: recipientIds.length };
  }

  /**
   * Direct synchronous dispatch — used by queue processor and for critical templates.
   * Resolves template, checks preferences + quiet hours, dispatches per channel.
   */
  async sendImmediate(dto: SendNotificationDto): Promise<{ queued: number }> {
    const { templateCode, companyId, recipientIds, variables = {}, entityType, entityId } = dto;
    if (!recipientIds || recipientIds.length === 0) return { queued: 0 };

    // Resolve template
    let template;
    try {
      template = await templateService.findByCode(templateCode, companyId);
    } catch {
      logger.warn(`Notification template '${templateCode}' not found — skipping`, { dto });
      return { queued: 0 };
    }

    // Ensure every recipientId maps to an existing User.id (notification_logs_recipient_id_fkey)
    const existingUsers = await prisma.user.findMany({
      where: { id: { in: recipientIds } },
      select: { id: true },
    });
    const validUserIds = new Set(existingUsers.map((u) => u.id));
    const unresolvedIds = recipientIds.filter((id) => !validUserIds.has(id));
    if (unresolvedIds.length > 0) {
      const residents = await prisma.resident.findMany({
        where: { companyId, tenantId: { in: unresolvedIds }, isActive: true, userId: { not: null } },
        select: { userId: true },
      });
      for (const r of residents) {
        if (r.userId) validUserIds.add(r.userId);
      }
    }

    const requestedChannels = dto.channels ?? template.channels;
    let queued = 0;

    for (const recipientId of validUserIds) {
      // Check user preferences
      const prefs = await this.getPreferences(recipientId, templateCode);
      const channels = this.resolveChannels(requestedChannels, prefs);

      // Quiet hours enforcement: skip non-critical notifications during quiet hours
      if (this.isInQuietHours(prefs) && !template.isCritical) {
        logger.info(`Notification suppressed (quiet hours) for user ${recipientId}: ${templateCode}`);
        continue;
      }

      for (const channel of channels) {
        try {
          await this.dispatchToChannel(
            channel, recipientId, template, variables, companyId, entityType, entityId,
          );
          queued++;
        } catch (err) {
          logger.error(`Notification dispatch failed`, { channel, recipientId, templateCode, err });
        }
      }
    }

    return { queued };
  }

  /** Dispatch to a specific channel */
  private async dispatchToChannel(
    channel: string,
    recipientId: string,
    template: Awaited<ReturnType<typeof templateService.findByCode>>,
    variables: Record<string, unknown>,
    companyId: string,
    entityType?: string,
    entityId?: string,
  ) {
    const renderedSubject = template.subject
      ? templateService.render(template.subject, variables)
      : template.name;
    const renderedBody = templateService.render(template.bodyText, variables);

    // Log the notification
    const log = await prisma.notificationLog.create({
      data: {
        companyId,
        templateId: template.id,
        templateCode: template.code,
        channel,
        recipientId,
        subject: renderedSubject,
        body: renderedBody,
        status: 'sent',
        provider: channel === 'in_app' ? 'in_app' : 'console',
        sentAt: new Date(),
        entityType,
        entityId,
      },
    });

    // Channel dispatch
    switch (channel) {
      case 'in_app':
        await this.sendInApp(recipientId, companyId, renderedSubject, renderedBody, entityType, entityId);
        break;
      case 'email':
        // Phase 1: log to console (no SendGrid integration yet)
        const user = await prisma.user.findUnique({
          where: { id: recipientId },
          select: { email: true },
        });
        logger.info(`📧 [EMAIL] To: ${user?.email} | Subject: ${renderedSubject} | Body: ${renderedBody.substring(0, 100)}`);
        break;
      case 'sms':
        logger.info(`📱 [SMS] To: ${recipientId} | Body: ${renderedBody.substring(0, 160)}`);
        break;
      case 'push':
        const pushBody = template.bodyPush
          ? templateService.render(template.bodyPush, variables)
          : renderedBody.substring(0, 240);
        logger.info(`🔔 [PUSH] To: ${recipientId} | ${pushBody}`);
        void webPushService.sendToPortalUser(recipientId, {
          title: renderedSubject,
          body: pushBody,
          url: '/portal',
          tag: `pms-${template.code}`,
        });
        break;
      default:
        logger.warn(`Unknown channel: ${channel}`);
    }

    return log;
  }

  /** Send an in-app notification (bell icon item) + emit via WebSocket */
  private async sendInApp(
    userId: string, companyId: string,
    title: string, body: string,
    entityType?: string, entityId?: string,
  ) {
    const notif = await prisma.inAppNotification.create({
      data: {
        companyId,
        userId,
        title,
        body,
        icon: this.getIconForEntity(entityType),
        actionType: entityType ? 'navigate' : null,
        actionUrl: this.getActionUrl(entityType, entityId),
        entityType,
        entityId,
      },
    });

    // Emit realtime notification via WebSocket
    emitNotification(userId, {
      id: notif.id,
      title: notif.title,
      body: notif.body,
      icon: notif.icon,
      actionUrl: notif.actionUrl,
    });

    // Also deliver Web Push to subscribed Tenant Portal devices (fire-and-forget)
    const portalUrl =
      entityType === 'invoice'
        ? '/portal/invoices'
        : entityType === 'maintenance_ticket' || entityType === 'ticket'
          ? '/portal/maintenance'
          : entityType === 'lease'
            ? '/portal/lease'
            : entityType === 'announcement'
              ? '/portal/community'
              : '/portal';
    void webPushService.sendToPortalUser(userId, {
      title: notif.title,
      body: notif.body,
      url: portalUrl,
      tag: `pms-noti-${notif.id}`,
    });
  }

  /** Get user preferences for a template */
  private async getPreferences(userId: string, templateCode: string) {
    const pref = await prisma.notificationPreference.findUnique({
      where: { userId_templateCode: { userId, templateCode } },
    });
    return pref ?? {
      emailEnabled: true,
      smsEnabled: false,
      pushEnabled: true,
      inAppEnabled: true,
      quietHoursStart: null,
      quietHoursEnd: null,
    };
  }

  /** Filter channels by user preferences */
  private resolveChannels(
    requested: string[],
    prefs: { emailEnabled: boolean; smsEnabled: boolean; pushEnabled: boolean; inAppEnabled: boolean },
  ): string[] {
    return requested.filter(ch => {
      switch (ch) {
        case 'email': return prefs.emailEnabled;
        case 'sms': return prefs.smsEnabled;
        case 'push': return prefs.pushEnabled;
        case 'in_app': return prefs.inAppEnabled;
        default: return true;
      }
    });
  }

  /**
   * Check if current time is within user's quiet hours.
   * Handles overnight ranges (e.g., 22:00 → 07:00).
   */
  private isInQuietHours(prefs: { quietHoursStart: string | null; quietHoursEnd: string | null }): boolean {
    if (!prefs.quietHoursStart || !prefs.quietHoursEnd) return false;

    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    const [startH, startM] = prefs.quietHoursStart.split(':').map(Number);
    const [endH, endM] = prefs.quietHoursEnd.split(':').map(Number);
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;

    if (startMinutes <= endMinutes) {
      // Same-day range (e.g., 09:00 → 17:00)
      return currentMinutes >= startMinutes && currentMinutes < endMinutes;
    } else {
      // Overnight range (e.g., 22:00 → 07:00)
      return currentMinutes >= startMinutes || currentMinutes < endMinutes;
    }
  }

  /** Map entity type to icon */
  private getIconForEntity(entityType?: string): string {
    const map: Record<string, string> = {
      lease: 'file-text',
      workflow: 'git-branch',
      maintenance: 'tool',
      maintenance_ticket: 'wrench',
      work_order: 'clipboard-list',
      invoice: 'dollar-sign',
      user: 'user',
    };
    return entityType ? (map[entityType] || 'bell') : 'bell';
  }

  /** Generate action URL for entity */
  private getActionUrl(entityType?: string, entityId?: string): string | null {
    if (!entityType || !entityId) return null;
    const map: Record<string, string> = {
      workflow_task: '/tasks',
      workflow: '/admin/workflows',
      user: `/admin/users/${entityId}`,
      property: `/admin/properties`,
      invoice: `/admin/billing/invoices/${entityId}`,
      maintenance_ticket: `/admin/maintenance/tickets/${entityId}`,
      work_order: '/admin/maintenance/tickets',
    };
    return map[entityType] || null;
  }
}

export const notificationService = new NotificationService();
