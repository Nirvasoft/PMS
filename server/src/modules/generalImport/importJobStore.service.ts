import { randomUUID } from 'crypto';
import { redis, isRedisEnabled } from '../../common/redis';
import { logger } from '../../common/logger';

export interface ImportJobRecord {
  id: string;
  companyId: string;
  status: 'running' | 'completed' | 'failed';
  result?: unknown;
  error?: { message: string; code?: string };
  createdAt: number;
}

const JOB_TTL_SECONDS = 30 * 60;
const JOB_TTL_MS = JOB_TTL_SECONDS * 1000;
const REDIS_PREFIX = 'pms:general_import:job:';

// Fallback store when Redis is unavailable (e.g. local dev without Redis)
const localFallbackJobs = new Map<string, ImportJobRecord>();

function pruneLocalFallback(): void {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of localFallbackJobs.entries()) {
    if (job.createdAt < cutoff) {
      localFallbackJobs.delete(id);
    }
  }
}

class ImportJobStoreService {
  private key(jobId: string): string {
    return `${REDIS_PREFIX}${jobId}`;
  }

  private async save(job: ImportJobRecord): Promise<void> {
    if (isRedisEnabled) {
      try {
        await redis.set(this.key(job.id), JSON.stringify(job), 'EX', JOB_TTL_SECONDS);
        return;
      } catch (err) {
        logger.warn(`ImportJobStore Redis write failed, falling back to memory: ${(err as Error).message}`);
      }
    }
    pruneLocalFallback();
    localFallbackJobs.set(job.id, job);
  }

  async create(companyId: string): Promise<ImportJobRecord> {
    const job: ImportJobRecord = {
      id: randomUUID(),
      companyId,
      status: 'running',
      createdAt: Date.now(),
    };
    await this.save(job);
    return job;
  }

  async complete(jobId: string, companyId: string, result: unknown): Promise<void> {
    const job: ImportJobRecord = {
      id: jobId,
      companyId,
      status: 'completed',
      result,
      createdAt: Date.now(),
    };
    await this.save(job);
  }

  async fail(jobId: string, companyId: string, err: unknown): Promise<void> {
    const job: ImportJobRecord = {
      id: jobId,
      companyId,
      status: 'failed',
      error: {
        message: (err as Error)?.message || 'Import job failed',
        code: (err as { code?: string })?.code,
      },
      createdAt: Date.now(),
    };
    await this.save(job);
  }

  async getAndConsumeIfFinished(jobId: string, companyId: string): Promise<ImportJobRecord | null> {
    let job: ImportJobRecord | null = null;
    const useRedis = isRedisEnabled;

    if (useRedis) {
      try {
        const raw = await redis.get(this.key(jobId));
        if (raw) {
          job = JSON.parse(raw) as ImportJobRecord;
        }
      } catch (err) {
        logger.warn(`ImportJobStore Redis read failed: ${(err as Error).message}`);
      }
    }

    if (!job) {
      pruneLocalFallback();
      job = localFallbackJobs.get(jobId) ?? null;
    }

    if (!job || job.companyId !== companyId) {
      return null;
    }

    if (job.status === 'completed' || job.status === 'failed') {
      localFallbackJobs.delete(jobId);
      if (useRedis) {
        await redis.del(this.key(jobId)).catch(() => {});
      }
    }

    return job;
  }
}

export const importJobStore = new ImportJobStoreService();
