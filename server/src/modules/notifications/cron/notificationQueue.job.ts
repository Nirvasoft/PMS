import { prisma } from '../../../common/database';
import { logger } from '../../../common/logger';

let queueTimer: NodeJS.Timeout | null = null;
let isProcessing = false;

/**
 * Notification Queue Processor — runs every 10 seconds.
 * Picks pending items from notification_queue, dispatches them,
 * and handles retry with exponential backoff.
 *
 * - Overlap guard: a tick is skipped while the previous run is still in progress,
 *   so the same pending items are never dispatched twice.
 * - Idempotent start: calling it again while already running is a no-op.
 */
export function startNotificationQueueJob() {
  if (queueTimer) return;

  // Run every 10 seconds using setInterval (node-cron min is 1 minute)
  queueTimer = setInterval(async () => {
    if (isProcessing) {
      logger.debug('Notification queue processor still running — skipping this tick');
      return;
    }
    isProcessing = true;
    try {
      await processQueue();
    } catch (err) {
      logger.error('Notification queue processor error:', err);
    } finally {
      isProcessing = false;
    }
  }, 10_000);

  logger.info('Notification queue processor started (every 10s)');
}

/**
 * Stops the notification queue processor (used during graceful shutdown so no tick
 * fires after the database connection has been closed).
 */
export function stopNotificationQueueJob() {
  if (queueTimer) {
    clearInterval(queueTimer);
    queueTimer = null;
  }
}

async function processQueue() {
  // Atomically claim up to 20 due items using FOR UPDATE SKIP LOCKED so multiple
  // server instances never pick or dispatch the same notification twice.
  // Also reclaims stale 'processing' rows whose 10-minute lease expired after a crash.
  const claimedRows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH claimed AS (
      SELECT id
      FROM notification_queue
      WHERE (
        status = 'pending'
        OR (status = 'failed' AND next_retry_at IS NOT NULL AND next_retry_at <= NOW())
        OR (status = 'processing' AND next_retry_at IS NOT NULL AND next_retry_at <= NOW())
      )
        AND attempts < max_attempts
      ORDER BY priority DESC, created_at ASC
      LIMIT 20
      FOR UPDATE SKIP LOCKED
    )
    UPDATE notification_queue nq
    SET status = 'processing',
        attempts = nq.attempts + 1,
        next_retry_at = NOW() + INTERVAL '10 minutes'
    FROM claimed
    WHERE nq.id = claimed.id
    RETURNING nq.id
  `;

  if (claimedRows.length === 0) return;

  const claimedIds = claimedRows.map((r) => r.id);
  const items = await prisma.notificationQueueItem.findMany({
    where: { id: { in: claimedIds } },
    orderBy: [
      { priority: 'desc' },
      { createdAt: 'asc' },
    ],
  });

  if (items.length === 0) return;

  // Lazy import to avoid circular dependency
  const { notificationService } = await import('../services/notification.service');

  for (const item of items) {
    try {
      // Dispatch using the service's internal sendImmediate method
      await notificationService.sendImmediate({
        templateCode: item.templateCode,
        companyId: item.companyId,
        recipientIds: item.recipientIds as string[],
        variables: (item.variables as Record<string, unknown>) || {},
        channels: item.channels.length > 0 ? item.channels : undefined,
        entityType: item.entityType || undefined,
        entityId: item.entityId || undefined,
      });

      // Mark as sent and clear processing lease
      await prisma.notificationQueueItem.update({
        where: { id: item.id },
        data: { status: 'sent', processedAt: new Date(), nextRetryAt: null, errorMessage: null },
      });
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      // `attempts` was already incremented atomically when the row was claimed above
      const currentAttempts = item.attempts;
      const backoffMs = Math.min(
        1000 * 60 * Math.pow(3, Math.max(0, currentAttempts - 1)), // 1m, 3m, 9m
        1000 * 60 * 15,                                            // cap at 15 minutes
      );

      await prisma.notificationQueueItem.update({
        where: { id: item.id },
        data: {
          status: 'failed',
          errorMessage: _errObj.message?.substring(0, 500) || 'Unknown error',
          nextRetryAt: currentAttempts < item.maxAttempts
            ? new Date(Date.now() + backoffMs)
            : null,
        },
      });

      logger.error(`Queue item ${item.id} failed (attempt ${currentAttempts}/${item.maxAttempts}):`, _errObj.message);
    }
  }
}
