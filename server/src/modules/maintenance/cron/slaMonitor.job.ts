import { scheduleManagedCron } from '../../../common/cronRegistry';
import { slaService } from '../sla.service';
import { logger } from '../../../common/logger';
import { withDistributedLock } from '../../../common/distributedLock';

/**
 * SLA Monitor Cron Job
 *
 * Runs every 15 minutes to:
 * 1. Send pre-breach warnings (2h before SLA deadline)
 * 2. Detect and record SLA breaches on maintenance tickets
 *
 * FUTURE-READY: This cron wrapper can be replaced with a Bull/BullMQ
 * queue processor without changing the core logic in slaService.
 */
export function startSlaMonitorJob() {
  // Every 15 minutes
  scheduleManagedCron('*/15 * * * *', async () => {
    await withDistributedLock('cron:maintenance_sla_monitor', 5 * 60_000, async () => {
      try {
        // Warnings first — fire before breach is recorded in same cycle
        await slaService.checkWarnings();
        await slaService.checkBreaches();
      } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
        logger.error(`SLA monitor job failed: ${_errObj.message}`);
      }
    });
  });

  logger.info('SLA monitor cron job started (every 15 minutes)');
}
