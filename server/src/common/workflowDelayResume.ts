import { scheduleManagedCron } from './cronRegistry';
import { prisma, setTenantContext } from './database';
import { logger } from './logger';
import { withDistributedLock } from './distributedLock';
import { WorkflowEngine } from '../modules/workflow/services/engine.service';

const engine = new WorkflowEngine();

/**
 * Workflow Delay Resume Cron — runs every minute.
 *
 * Protected by a distributed lock so multiple server instances never resume
 * the same delayed workflow instance twice.
 */
export function startWorkflowDelayResumeJob() {
  scheduleManagedCron('* * * * *', async () => {
    await withDistributedLock('cron:workflow_delay_resume', 55_000, async () => {
      try {
        const now = new Date();

        // Find all delayed instances across all companies whose delay has expired
        const delayedInstances = await prisma.workflowInstance.findMany({
          where: {
            status: 'running',
            delayedUntil: { lte: now },
            delayNodeId: { not: null },
          },
          select: { id: true, companyId: true },
          take: 20,
        });

        if (delayedInstances.length === 0) return;

        logger.info(`Delay resume: processing ${delayedInstances.length} delayed instance(s)`);

        for (const inst of delayedInstances) {
          try {
            await setTenantContext(inst.companyId);
            await engine.resumeDelayedInstance(inst.id);
            logger.info(`Delay resume: instance ${inst.id} resumed`);
          } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
            logger.error(`Delay resume failed for instance ${inst.id}: ${_errObj.message}`);
          }
        }
      } catch (err) {
        logger.error('Workflow delay resume job error:', err);
      }
    });
  });

  logger.info('Workflow delay resume cron started (every minute)');
}
