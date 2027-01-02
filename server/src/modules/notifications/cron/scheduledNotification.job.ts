import { scheduleManagedCron } from '../../../common/cronRegistry';
import { prisma } from '../../../common/database';
import { logger } from '../../../common/logger';
import { withDistributedLock } from '../../../common/distributedLock';

/**
 * Scheduled Notification Processor — runs every minute.
 * Checks for scheduled_notifications that are due, enqueues them
 * into the notification_queue, and handles recurring schedules.
 */
export function startScheduledNotificationJob() {
  scheduleManagedCron('* * * * *', async () => {
    await withDistributedLock('cron:scheduled_notifications', 55_000, async () => {
      try {
        await processScheduled();
      } catch (err) {
        logger.error('Scheduled notification processor error:', err);
      }
    });
  });

  logger.info('Scheduled notification processor started (every minute)');
}

async function processScheduled() {
  const now = new Date();

  // Find due pending scheduled notifications
  const dueItems = await prisma.scheduledNotification.findMany({
    where: {
      status: 'pending',
      scheduledAt: { lte: now },
    },
    take: 50,
  });

  if (dueItems.length === 0) return;

  for (const item of dueItems) {
    try {
      // Enqueue into the notification dispatch queue
      await prisma.notificationQueueItem.create({
        data: {
          companyId: item.companyId,
          templateCode: item.templateCode,
          recipientIds: item.recipientIds as any,
          variables: (item.variables || {}) as any,
          channels: item.channels,
          entityType: item.entityType,
          entityId: item.entityId,
          priority: 0,
        },
      });

      if (item.recurrenceCron) {
        // Recurring: calculate next scheduled time
        const nextAt = getNextCronDate(item.recurrenceCron);
        if (nextAt) {
          await prisma.scheduledNotification.update({
            where: { id: item.id },
            data: {
              scheduledAt: nextAt,
              sentAt: now,
              // Keep status 'pending' for next occurrence
            },
          });
          logger.info(`Scheduled notification ${item.id} enqueued, next at ${nextAt.toISOString()}`);
        } else {
          // Invalid cron — mark as sent
          await prisma.scheduledNotification.update({
            where: { id: item.id },
            data: { status: 'sent', sentAt: now },
          });
        }
      } else {
        // One-shot: mark as sent
        await prisma.scheduledNotification.update({
          where: { id: item.id },
          data: { status: 'sent', sentAt: now },
        });
        logger.info(`Scheduled notification ${item.id} enqueued (one-shot)`);
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      await prisma.scheduledNotification.update({
        where: { id: item.id },
        data: {
          status: 'failed',
          errorMessage: _errObj.message?.substring(0, 500) || 'Unknown error',
        },
      });
      logger.error(`Scheduled notification ${item.id} failed:`, _errObj.message);
    }
  }
}

/**
 * Calculate the next occurrence of a 5-field cron expression strictly after `from`.
 * Expands valid minutes and hours first and advances day-by-day up to 366 days so
 * non-zero minute schedules (e.g. `30 9 * * 1`) are never skipped.
 */
export function getNextCronDate(cronExpr: string, from: Date = new Date()): Date | null {
  try {
    const cron = require('node-cron');
    if (!cron.validate(cronExpr)) return null;

    const parts = cronExpr.trim().split(/\s+/);
    if (parts.length < 5) return null;
    const [minField, hourField, domField, monField, dowField] = parts;

    const validMinutes: number[] = [];
    for (let m = 0; m < 60; m++) {
      if (matchesField(m, minField, 0, 59)) validMinutes.push(m);
    }
    const validHours: number[] = [];
    for (let h = 0; h < 24; h++) {
      if (matchesField(h, hourField, 0, 23)) validHours.push(h);
    }
    if (validMinutes.length === 0 || validHours.length === 0) return null;

    // Start searching strictly after `from` (rounded up to next whole minute)
    const startMs = Math.floor(from.getTime() / 60_000) * 60_000 + 60_000;
    const start = new Date(startMs);
    const baseDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());

    for (let dayOffset = 0; dayOffset <= 366; dayOffset++) {
      const day = new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate() + dayOffset);
      const month = day.getMonth() + 1;
      const dom = day.getDate();
      const dow = day.getDay();

      if (!matchesField(month, monField, 1, 12)) continue;
      if (!matchesField(dom, domField, 1, 31)) continue;
      if (!matchesField(dow, dowField, 0, 6)) continue;

      for (const hour of validHours) {
        if (dayOffset === 0 && hour < start.getHours()) continue;
        for (const minute of validMinutes) {
          if (dayOffset === 0 && hour === start.getHours() && minute < start.getMinutes()) continue;
          const candidate = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0);
          if (candidate.getTime() >= startMs) {
            return candidate;
          }
        }
      }
    }

    return null;
  } catch {
    return null;
  }
}

function matchesField(value: number, field: string, _min: number, _max: number): boolean {
  if (field === '*') return true;

  // Handle step (*/n)
  if (field.startsWith('*/')) {
    const step = parseInt(field.substring(2));
    return step > 0 && value % step === 0;
  }

  // Handle comma-separated values
  const values = field.split(',');
  for (const v of values) {
    // Handle range (a-b)
    if (v.includes('-')) {
      const [start, end] = v.split('-').map(Number);
      if (value >= start && value <= end) return true;
    } else {
      if (parseInt(v) === value) return true;
    }
  }

  return false;
}
