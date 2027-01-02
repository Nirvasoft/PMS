import cron, { type ScheduledTask } from 'node-cron';
import { logger } from './logger';

/**
 * Central registry for standalone `node-cron` tasks outside `cronManager`.
 * Ensures every scheduled job is cleanly stopped during SIGTERM/SIGINT graceful
 * shutdown so callbacks never fire after Prisma / Redis disconnect.
 */
const registeredTasks: ScheduledTask[] = [];

export function registerCronTask(task: ScheduledTask): ScheduledTask {
  registeredTasks.push(task);
  return task;
}

/** Drop-in wrapper around `cron.schedule` that registers the task for graceful shutdown. */
export const scheduleManagedCron: typeof cron.schedule = ((...args: Parameters<typeof cron.schedule>) => {
  const task = cron.schedule(...args);
  registeredTasks.push(task);
  return task;
}) as typeof cron.schedule;

export function stopAllRegisteredCrons(): void {
  let stopped = 0;
  for (const task of registeredTasks.splice(0)) {
    try {
      task.stop();
      stopped++;
    } catch (err) {
      logger.warn(`Failed to stop cron task during shutdown: ${(err as Error).message}`);
    }
  }
  if (stopped > 0) {
    logger.info(`Stopped ${stopped} standalone cron task(s)`);
  }
}

export function getRegisteredCronCount(): number {
  return registeredTasks.length;
}
