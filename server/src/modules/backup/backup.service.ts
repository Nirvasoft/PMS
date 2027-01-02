import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { spawn } from 'child_process';
import { pipeline } from 'stream/promises';
import { type ScheduledTask } from 'node-cron';
import { scheduleManagedCron } from '../../common/cronRegistry';
import { prisma } from '../../common/database';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { withDistributedLock } from '../../common/distributedLock';
import { assertSafeSqlDumpFile } from './sqlDumpValidator';

const BACKUP_DIR = path.join(process.cwd(), 'private-storage', 'backups');
const LEGACY_BACKUP_DIR = path.join(process.cwd(), 'storage', 'backups');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

/**
 * Resolves a backup filename safely inside `private-storage/backups`,
 * falling back to legacy `storage/backups` for pre-existing backup archives.
 */
function resolveBackupFilePath(filename: string | null | undefined): string | null {
  const safeName = path.basename(String(filename || ''));
  if (!safeName || safeName === '.' || safeName === '..') return null;
  const primary = path.join(BACKUP_DIR, safeName);
  if (fs.existsSync(primary)) return primary;
  const legacy = path.join(LEGACY_BACKUP_DIR, safeName);
  if (fs.existsSync(legacy)) return legacy;
  return null;
}

export interface BackupScheduleConfig {
  enabled: boolean;
  frequency: 'daily' | 'weekly';
  runHour: number;
  runMinute: number;
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  retentionCount: number;
  lastRunAt: string | null;
}

function findPgBinary(binName: 'pg_dump' | 'psql'): string | null {
  const isWin = process.platform === 'win32';
  const exe = isWin ? `${binName}.exe` : binName;

  // 1. Check PATH
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate)) return candidate;
  }

  // 2. Check common PostgreSQL install locations
  const candidates: string[] = isWin
    ? [
        '18', '17', '16', '15', '14', '13',
      ].flatMap((v) => [
        `C:\\Program Files\\PostgreSQL\\${v}\\bin\\${exe}`,
        `C:\\Program Files (x86)\\PostgreSQL\\${v}\\bin\\${exe}`,
      ])
    : [
        `/usr/bin/${exe}`,
        `/usr/local/bin/${exe}`,
        `/opt/homebrew/bin/${exe}`,
        ...['17', '16', '15', '14'].map((v) => `/usr/lib/postgresql/${v}/bin/${exe}`),
      ];

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function buildTimestampStamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

class DataBackupService {
  private tablesReady: Promise<void> | null = null;
  private schedulerTask: ScheduledTask | null = null;
  private runningScheduled = false;

  private async ensureTables(): Promise<void> {
    if (!this.tablesReady) {
      this.tablesReady = (async () => {
        await prisma.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS "data_backup_jobs" (
            "id" UUID NOT NULL,
            "company_id" UUID NOT NULL,
            "filename" VARCHAR(255) NOT NULL,
            "format" VARCHAR(20) NOT NULL DEFAULT 'sql.gz',
            "engine" VARCHAR(30) NOT NULL DEFAULT 'pg_dump',
            "size_bytes" BIGINT NOT NULL DEFAULT 0,
            "table_count" INTEGER NOT NULL DEFAULT 0,
            "row_count" BIGINT NOT NULL DEFAULT 0,
            "trigger_type" VARCHAR(20) NOT NULL DEFAULT 'manual',
            "status" VARCHAR(20) NOT NULL DEFAULT 'completed',
            "error_message" TEXT,
            "notes" TEXT,
            "created_by" UUID,
            "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            CONSTRAINT "data_backup_jobs_pkey" PRIMARY KEY ("id")
          )
        `);
        await prisma.$executeRawUnsafe(`
          CREATE INDEX IF NOT EXISTS "data_backup_jobs_company_created_idx"
          ON "data_backup_jobs" ("company_id", "created_at" DESC)
        `);
        await prisma.$executeRawUnsafe(`
          CREATE TABLE IF NOT EXISTS "data_backup_schedule" (
            "id" UUID NOT NULL,
            "company_id" UUID NOT NULL,
            "enabled" BOOLEAN NOT NULL DEFAULT FALSE,
            "frequency" VARCHAR(20) NOT NULL DEFAULT 'daily',
            "run_hour" SMALLINT NOT NULL DEFAULT 2,
            "run_minute" SMALLINT NOT NULL DEFAULT 0,
            "day_of_week" SMALLINT NOT NULL DEFAULT 0,
            "retention_count" SMALLINT NOT NULL DEFAULT 7,
            "last_run_at" TIMESTAMPTZ(6),
            "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
            CONSTRAINT "data_backup_schedule_pkey" PRIMARY KEY ("id"),
            CONSTRAINT "data_backup_schedule_company_key" UNIQUE ("company_id")
          )
        `);
      })().catch((err) => {
        this.tablesReady = null;
        throw err;
      });
    }
    return this.tablesReady;
  }

  /**
   * Builds PostgreSQL client environment variables (`PGHOST`, `PGPORT`, `PGDATABASE`,
   * `PGUSER`, `PGPASSWORD`, `PGSSLMODE`) from `DATABASE_URL` so credentials are NEVER
   * passed in CLI arguments visible to OS process listings (`ps`).
   */
  private getPgChildEnv(): NodeJS.ProcessEnv {
    const rawUrl = process.env.DATABASE_URL?.trim();
    if (!rawUrl) {
      throw new AppError(500, 'DATABASE_URL_MISSING', 'DATABASE_URL is not configured');
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new AppError(500, 'DATABASE_URL_INVALID', 'DATABASE_URL is not a valid PostgreSQL URL');
    }

    const env: NodeJS.ProcessEnv = { ...process.env };
    if (parsed.hostname) env.PGHOST = parsed.hostname;
    if (parsed.port) env.PGPORT = parsed.port;
    const dbName = parsed.pathname.replace(/^\/+/, '');
    if (dbName) env.PGDATABASE = decodeURIComponent(dbName);
    if (parsed.username) env.PGUSER = decodeURIComponent(parsed.username);
    if (parsed.password) env.PGPASSWORD = decodeURIComponent(parsed.password);
    const sslMode = parsed.searchParams.get('sslmode');
    if (sslMode) env.PGSSLMODE = sslMode;
    return env;
  }

  private async runPgDump(pgDumpPath: string, outPath: string): Promise<void> {
    const pgEnv = this.getPgChildEnv();
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        pgDumpPath,
        ['--no-owner', '--no-privileges', '--clean', '--if-exists'],
        { stdio: ['ignore', 'pipe', 'pipe'], env: pgEnv },
      );

      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });

      const gzip = zlib.createGzip({ level: 6 });
      const fileStream = fs.createWriteStream(outPath);

      const pipePromise = pipeline(child.stdout, gzip, fileStream);

      child.on('error', (err) => reject(err));
      child.on('close', async (code) => {
        try {
          await pipePromise;
          if (code === 0) {
            resolve();
          } else {
            reject(new Error(stderr.trim() || `pg_dump exited with code ${code}`));
          }
        } catch (pipeErr) {
          reject(pipeErr);
        }
      });
    });
  }

  private async runJsonSnapshot(outPath: string): Promise<{ tableCount: number; rowCount: number }> {
    const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT IN ('data_backup_jobs', 'data_backup_schedule', '_prisma_migrations')
      ORDER BY tablename ASC
    `;

    const gzip = zlib.createGzip({ level: 6 });
    const fileStream = fs.createWriteStream(outPath);
    gzip.pipe(fileStream);

    const writeChunk = (str: string) =>
      new Promise<void>((resolve, reject) => {
        if (!gzip.write(str, 'utf8')) {
          gzip.once('drain', resolve);
          gzip.once('error', reject);
        } else {
          resolve();
        }
      });

    let totalRows = 0;
    await writeChunk(
      `{"version":1,"exportedAt":"${new Date().toISOString()}","tables":{`,
    );

    let firstTable = true;
    for (const { tablename } of tables) {
      if (!/^[a-zA-Z0-9_]+$/.test(tablename)) continue;
      // Skip large binary blob tables in JSON fallback to keep memory safe
      if (tablename === 'unit_photo_blobs') continue;

      const rows = await prisma.$queryRawUnsafe<any[]>(`SELECT * FROM "${tablename}"`);
      totalRows += rows.length;

      if (!firstTable) await writeChunk(',');
      firstTable = false;
      const safeJson = JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
      await writeChunk(`${JSON.stringify(tablename)}:${safeJson}`);
    }

    await writeChunk('}}');
    gzip.end();

    await new Promise<void>((resolve, reject) => {
      fileStream.on('finish', resolve);
      fileStream.on('error', reject);
    });

    return { tableCount: tables.length, rowCount: totalRows };
  }

  private async getDbCounts(): Promise<{ tableCount: number; rowCount: number }> {
    const res = await prisma.$queryRaw<Array<{ table_count: number; row_count: string }>>`
      SELECT
        COUNT(*)::int AS table_count,
        COALESCE(SUM(GREATEST(n_live_tup, 0)), 0)::text AS row_count
      FROM pg_stat_user_tables
      WHERE schemaname = 'public'
    `;
    return {
      tableCount: Number(res[0]?.table_count || 0),
      rowCount: Number(res[0]?.row_count || 0),
    };
  }

  async createBackup(
    companyId: string,
    actorUserId: string | null,
    options: { triggerType?: 'manual' | 'scheduled'; notes?: string; customName?: string } = {},
  ) {
    await this.ensureTables();
    fs.mkdirSync(BACKUP_DIR, { recursive: true });

    const id = crypto.randomUUID();
    const triggerType = options.triggerType || 'manual';
    const stamp = buildTimestampStamp();
    const pgDump = findPgBinary('pg_dump');

    const pad = (n: number) => String(n).padStart(2, '0');
    const now = new Date();
    const dateStamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
    const format = pgDump ? 'sql.gz' : 'json.gz';
    const engine = pgDump ? 'pg_dump' : 'json_snapshot';
    const rawCustom = String(options.customName || '')
      .trim()
      .replace(/\.(sql|json)(\.gz)?$/i, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60);
    const baseName = rawCustom || `backup_${dateStamp}`;
    const randomSuffix = crypto.randomBytes(6).toString('hex');
    const filename = `${baseName}_${randomSuffix}.${format}`;
    const outPath = path.join(BACKUP_DIR, filename);

    try {
      let tableCount = 0;
      let rowCount = 0;

      if (pgDump) {
        await this.runPgDump(pgDump, outPath);
        const counts = await this.getDbCounts();
        tableCount = counts.tableCount;
        rowCount = counts.rowCount;
      } else {
        const counts = await this.runJsonSnapshot(outPath);
        tableCount = counts.tableCount;
        rowCount = counts.rowCount;
      }

      const stat = fs.statSync(outPath);
      const sizeBytes = stat.size;
      const notes = (options.notes || '').trim().slice(0, 50) || null;

      await prisma.$executeRaw`
        INSERT INTO "data_backup_jobs" (
          "id", "company_id", "filename", "format", "engine",
          "size_bytes", "table_count", "row_count", "trigger_type",
          "status", "notes", "created_by"
        )
        VALUES (
          ${id}::uuid, ${companyId}::uuid, ${filename}, ${format}, ${engine},
          ${BigInt(sizeBytes)}, ${tableCount}, ${BigInt(rowCount)}, ${triggerType},
          'completed', ${notes}, ${actorUserId}::uuid
        )
      `;

      logger.info(`Data backup created: ${filename} (${sizeBytes} bytes, engine=${engine})`);

      return {
        id,
        filename,
        format,
        engine,
        sizeBytes,
        tableCount,
        rowCount,
        triggerType,
        status: 'completed',
        notes,
        createdAt: new Date().toISOString(),
      };
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      if (fs.existsSync(outPath)) {
        try { fs.unlinkSync(outPath); } catch { /* ignore */ }
      }
      const errMsg = String(_errObj.message || 'Backup failed').slice(0, 1000);
      await prisma.$executeRaw`
        INSERT INTO "data_backup_jobs" (
          "id", "company_id", "filename", "format", "engine",
          "size_bytes", "table_count", "row_count", "trigger_type",
          "status", "error_message", "notes", "created_by"
        )
        VALUES (
          ${id}::uuid, ${companyId}::uuid, ${filename}, ${format}, ${engine},
          0, 0, 0, ${triggerType},
          'failed', ${errMsg}, ${(options.notes || '').trim().slice(0, 500) || null}, ${actorUserId}::uuid
        )
      `.catch(() => {});
      throw new AppError(500, 'BACKUP_FAILED', `Backup failed: ${errMsg}`);
    }
  }

  async listBackups(companyId: string) {
    await this.ensureTables();

    const rows = await prisma.$queryRaw<any[]>`
      SELECT
        b."id",
        b."filename",
        b."format",
        b."engine",
        b."size_bytes"::text AS "sizeBytes",
        b."table_count" AS "tableCount",
        b."row_count"::text AS "rowCount",
        b."trigger_type" AS "triggerType",
        b."status",
        b."error_message" AS "errorMessage",
        b."notes",
        b."created_at" AS "createdAt",
        u."email" AS "createdByEmail"
      FROM "data_backup_jobs" b
      LEFT JOIN "users" u ON u."id" = b."created_by"
      WHERE b."company_id" = ${companyId}::uuid
      ORDER BY b."created_at" DESC
      LIMIT 100
    `;

    const schedule = await this.getSchedule(companyId);

    const backups = rows.map((r) => {
      const filePath = resolveBackupFilePath(r.filename);
      const fileExists = r.status === 'completed' && Boolean(filePath);
      return {
        id: r.id,
        filename: r.filename,
        format: r.format,
        engine: r.engine,
        sizeBytes: Number(r.sizeBytes || 0),
        tableCount: Number(r.tableCount || 0),
        rowCount: Number(r.rowCount || 0),
        triggerType: r.triggerType,
        status: r.status,
        errorMessage: r.errorMessage || null,
        notes: r.notes || null,
        createdAt: r.createdAt,
        createdByEmail: r.createdByEmail || (r.triggerType === 'scheduled' ? 'Auto Schedule' : 'Admin'),
        fileExists,
      };
    });

    const completed = backups.filter((b) => b.status === 'completed');
    const totalSizeBytes = completed.reduce((acc, b) => acc + b.sizeBytes, 0);

    return {
      backups,
      schedule,
      summary: {
        totalBackups: completed.length,
        totalSizeBytes,
        lastBackupAt: completed[0]?.createdAt || null,
        pgDumpAvailable: Boolean(findPgBinary('pg_dump')),
        psqlAvailable: Boolean(findPgBinary('psql')),
      },
    };
  }

  async getBackupForDownload(companyId: string, backupId: string): Promise<{ filePath: string; filename: string }> {
    await this.ensureTables();
    const rows = await prisma.$queryRaw<any[]>`
      SELECT "filename", "status"
      FROM "data_backup_jobs"
      WHERE "id" = ${backupId}::uuid AND "company_id" = ${companyId}::uuid
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) throw AppError.notFound('Backup');
    const safeName = path.basename(row.filename);
    const filePath = resolveBackupFilePath(safeName);
    if (!filePath) {
      throw AppError.notFound('Backup file on disk');
    }
    return { filePath, filename: safeName };
  }

  async deleteBackup(companyId: string, backupId: string) {
    await this.ensureTables();
    const rows = await prisma.$queryRaw<any[]>`
      SELECT "filename"
      FROM "data_backup_jobs"
      WHERE "id" = ${backupId}::uuid AND "company_id" = ${companyId}::uuid
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) throw AppError.notFound('Backup');

    const safeName = path.basename(row.filename);
    const filePath = resolveBackupFilePath(safeName);
    if (filePath) {
      try { fs.unlinkSync(filePath); } catch { /* ignore */ }
    }

    await prisma.$executeRaw`
      DELETE FROM "data_backup_jobs"
      WHERE "id" = ${backupId}::uuid AND "company_id" = ${companyId}::uuid
    `;
    return { deleted: true };
  }

  async restoreBackup(companyId: string, actorUserId: string, backupId: string, confirmText: string) {
    if (String(confirmText || '').trim() !== 'RESTORE') {
      throw AppError.validation('Type RESTORE in capital letters to confirm database restore.');
    }

    await this.ensureTables();
    const rows = await prisma.$queryRaw<any[]>`
      SELECT "filename", "format", "status"
      FROM "data_backup_jobs"
      WHERE "id" = ${backupId}::uuid AND "company_id" = ${companyId}::uuid
      LIMIT 1
    `;
    const row = rows[0];
    if (!row || row.status !== 'completed') throw AppError.notFound('Backup');

    const safeName = path.basename(row.filename);
    const filePath = resolveBackupFilePath(safeName);
    if (!filePath) {
      throw AppError.notFound('Backup file on disk');
    }

    // Create a safety backup before restoring
    await this.createBackup(companyId, actorUserId, {
      triggerType: 'manual',
      notes: `Auto pre-restore safety backup before restoring ${safeName}`,
    });

    if (row.format === 'sql.gz') {
      const psql = findPgBinary('psql');
      if (!psql) {
        throw AppError.validation('psql binary not found on server PATH. Install PostgreSQL client tools to restore .sql.gz backups.');
      }
      // Validate SQL dump before invoking psql (blocks backslash meta-commands & COPY PROGRAM)
      await assertSafeSqlDumpFile(filePath, true);
      const pgEnv = this.getPgChildEnv();
      await new Promise<void>((resolve, reject) => {
        const child = spawn(psql, ['-X', '-v', 'ON_ERROR_STOP=0'], {
          stdio: ['pipe', 'ignore', 'pipe'],
          env: pgEnv,
        });
        let stderr = '';
        child.stderr.on('data', (c) => { stderr += String(c); });
        const gunzip = zlib.createGunzip();
        const readStream = fs.createReadStream(filePath);
        pipeline(readStream, gunzip, child.stdin).catch(() => {});
        child.on('error', reject);
        child.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(stderr.trim() || `psql exited with code ${code}`));
        });
      });
      return { restored: true, filename: safeName };
    }

    throw AppError.validation('JSON snapshot files are for archival export. Install pg_dump/psql on the server for 1-click SQL restore.');
  }

  async restoreFromUploadedFile(
    companyId: string,
    actorUserId: string,
    uploadedPath: string,
    originalName: string,
    confirmText: string,
  ) {
    try {
      if (String(confirmText || '').trim() !== 'RESTORE') {
        throw AppError.validation('Type RESTORE in capital letters to confirm database restore.');
      }

      const lower = String(originalName || '').toLowerCase();
      const isGzip = lower.endsWith('.sql.gz') || lower.endsWith('.gz');
      const isPlainSql = lower.endsWith('.sql');
      if (!isGzip && !isPlainSql) {
        throw AppError.validation('Only .sql.gz or .sql backup files are supported for restore.');
      }

      const psql = findPgBinary('psql');
      if (!psql) {
        throw AppError.validation('psql binary not found on server PATH. Install PostgreSQL client tools to restore SQL backups.');
      }

      // Strictly validate uploaded SQL BEFORE creating safety backup or invoking psql
      // (blocks \! OS commands, \g |, \o |, \i, \copy, and SQL COPY FROM/TO PROGRAM)
      await assertSafeSqlDumpFile(uploadedPath, isGzip);

      // Create automatic pre-restore safety backup
      await this.createBackup(companyId, actorUserId, {
        triggerType: 'manual',
        notes: `Pre-restore safety before ${originalName.slice(0, 30)}`,
      });

      const pgEnv = this.getPgChildEnv();
      await new Promise<void>((resolve, reject) => {
        const child = spawn(psql, ['-X', '-v', 'ON_ERROR_STOP=0'], {
          stdio: ['pipe', 'ignore', 'pipe'],
          env: pgEnv,
        });
        let stderr = '';
        child.stderr.on('data', (c) => { stderr += String(c); });
        const readStream = fs.createReadStream(uploadedPath);
        const streamPromise = isGzip
          ? pipeline(readStream, zlib.createGunzip(), child.stdin)
          : pipeline(readStream, child.stdin);
        streamPromise.catch(() => {});
        child.on('error', reject);
        child.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(stderr.trim() || `psql exited with code ${code}`));
        });
      });

      return { restored: true, filename: originalName };
    } finally {
      if (uploadedPath && fs.existsSync(uploadedPath)) {
        try { fs.unlinkSync(uploadedPath); } catch { /* ignore */ }
      }
    }
  }

  async getSchedule(companyId: string): Promise<BackupScheduleConfig> {
    await this.ensureTables();
    const rows = await prisma.$queryRaw<any[]>`
      SELECT
        "enabled",
        "frequency",
        "run_hour" AS "runHour",
        "run_minute" AS "runMinute",
        "day_of_week" AS "dayOfWeek",
        "retention_count" AS "retentionCount",
        "last_run_at" AS "lastRunAt"
      FROM "data_backup_schedule"
      WHERE "company_id" = ${companyId}::uuid
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) {
      return {
        enabled: false,
        frequency: 'daily',
        runHour: 2,
        runMinute: 0,
        dayOfWeek: 0,
        retentionCount: 7,
        lastRunAt: null,
      };
    }
    return {
      enabled: Boolean(row.enabled),
      frequency: row.frequency === 'weekly' ? 'weekly' : 'daily',
      runHour: Number(row.runHour ?? 2),
      runMinute: Number(row.runMinute ?? 0),
      dayOfWeek: Number(row.dayOfWeek ?? 0),
      retentionCount: Number(row.retentionCount ?? 7),
      lastRunAt: row.lastRunAt || null,
    };
  }

  async updateSchedule(
    companyId: string,
    dto: Partial<BackupScheduleConfig>,
  ): Promise<BackupScheduleConfig> {
    await this.ensureTables();
    const id = crypto.randomUUID();
    const enabled = Boolean(dto.enabled);
    const frequency = dto.frequency === 'weekly' ? 'weekly' : 'daily';
    const runHour = Math.max(0, Math.min(23, Math.floor(Number(dto.runHour ?? 2))));
    const runMinute = Math.max(0, Math.min(59, Math.floor(Number(dto.runMinute ?? 0))));
    const dayOfWeek = Math.max(0, Math.min(6, Math.floor(Number(dto.dayOfWeek ?? 0))));
    const retentionCount = Math.max(1, Math.min(90, Math.floor(Number(dto.retentionCount ?? 7))));

    await prisma.$executeRaw`
      INSERT INTO "data_backup_schedule" (
        "id", "company_id", "enabled", "frequency", "run_hour", "run_minute", "day_of_week", "retention_count", "updated_at"
      )
      VALUES (
        ${id}::uuid, ${companyId}::uuid, ${enabled}, ${frequency}, ${runHour}, ${runMinute}, ${dayOfWeek}, ${retentionCount}, NOW()
      )
      ON CONFLICT ("company_id")
      DO UPDATE SET
        "enabled" = EXCLUDED."enabled",
        "frequency" = EXCLUDED."frequency",
        "run_hour" = EXCLUDED."run_hour",
        "run_minute" = EXCLUDED."run_minute",
        "day_of_week" = EXCLUDED."day_of_week",
        "retention_count" = EXCLUDED."retention_count",
        "updated_at" = NOW()
    `;

    return this.getSchedule(companyId);
  }

  private async enforceRetention(companyId: string, retentionCount: number): Promise<void> {
    const oldRows = await prisma.$queryRaw<Array<{ id: string; filename: string }>>`
      SELECT "id", "filename"
      FROM "data_backup_jobs"
      WHERE "company_id" = ${companyId}::uuid
        AND "trigger_type" = 'scheduled'
        AND "status" = 'completed'
      ORDER BY "created_at" DESC
      OFFSET ${retentionCount}
    `;
    for (const row of oldRows) {
      await this.deleteBackup(companyId, row.id).catch(() => {});
    }
  }

  /**
   * Start lightweight 1-minute ticker that executes enabled company backup schedules.
   */
  initScheduler(): void {
    if (this.schedulerTask) return;
    this.schedulerTask = scheduleManagedCron('* * * * *', async () => {
      if (this.runningScheduled) return;
      await withDistributedLock('cron:backup_scheduler', 55_000, async () => {
        this.runningScheduled = true;
        try {
          await this.ensureTables();
          const now = new Date();
          const h = now.getHours();
          const m = now.getMinutes();
          const dow = now.getDay();

          const dueSchedules = await prisma.$queryRaw<Array<{
            company_id: string;
            frequency: string;
            retention_count: number;
            last_run_at: Date | null;
          }>>`
            SELECT "company_id", "frequency", "retention_count", "last_run_at"
            FROM "data_backup_schedule"
            WHERE "enabled" = TRUE
              AND "run_hour" = ${h}
              AND "run_minute" = ${m}
              AND ("frequency" = 'daily' OR ("frequency" = 'weekly' AND "day_of_week" = ${dow}))
          `;

          for (const s of dueSchedules) {
            // Guard against double-run within the same minute
            if (s.last_run_at && now.getTime() - new Date(s.last_run_at).getTime() < 90_000) {
              continue;
            }
            try {
              await this.createBackup(s.company_id, null, {
                triggerType: 'scheduled',
                notes: `Scheduled ${s.frequency} backup`,
              });
              await prisma.$executeRaw`
                UPDATE "data_backup_schedule"
                SET "last_run_at" = NOW()
                WHERE "company_id" = ${s.company_id}::uuid
              `;
              await this.enforceRetention(s.company_id, Number(s.retention_count || 7));
            } catch (err) {
              logger.error('Scheduled backup failed', { companyId: s.company_id, err });
            }
          }
        } catch (err) {
          logger.warn('Backup scheduler tick error', { err });
        } finally {
          this.runningScheduled = false;
        }
      });
    });
    logger.info('Data Backup scheduler initialized');
  }
}

export const dataBackupService = new DataBackupService();
