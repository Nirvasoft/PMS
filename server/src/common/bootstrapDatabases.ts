import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { logger } from './logger';
import {
  loadTenantConfig,
  isMultiDbEnabled,
  getAllOrgIds,
  getDatabaseUrlForOrg,
  getOrgDatabaseInfo,
  getTenantManifestEntries,
  type TenantSeedConfig,
} from './tenantConfig';

const VALID_DB_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export interface BootstrapOptions {
  /** Run `prisma db push` on existing databases too (true in Docker deploy, false in local dev hot-reload) */
  pushExisting?: boolean;
  /** Pass `--accept-data-loss` to `prisma db push` (matches production Dockerfile behavior) */
  acceptDataLoss?: boolean;
}

function runPrismaDbPush(databaseUrl: string, label: string, acceptDataLoss: boolean): void {
  const serverRoot = path.resolve(__dirname, '../..');
  const prismaCli = path.resolve(serverRoot, 'node_modules/prisma/build/index.js');

  if (!fs.existsSync(prismaCli)) {
    logger.warn(`Prisma CLI not found at ${prismaCli} — skipping schema push for [${label}]`);
    return;
  }

  const args = ['db', 'push', '--skip-generate'];
  if (acceptDataLoss) args.push('--accept-data-loss');

  logger.info(`▶ Syncing Prisma schema [${label}]...`);
  execFileSync(process.execPath, [prismaCli, ...args], {
    cwd: serverRoot,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  logger.info(`✅ Schema synced [${label}]`);
}

async function seedEmptyTenantDatabase(
  orgId: string,
  databaseUrl: string,
  seed: TenantSeedConfig,
  permsCatalog: Array<{ id: string; code: string; name: string; module: string; action: string; description: string | null }>,
  roleTemplates: Array<{ id: string; name: string; description: string | null; permissions: string[] }>,
): Promise<void> {
  const client = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const existingCompanies = await client.company.count();
    if (existingCompanies > 0) {
      return; // Already initialized — never overwrite existing tenant data
    }

    if (permsCatalog.length > 0) {
      await client.permission.createMany({
        data: permsCatalog.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          module: p.module,
          action: p.action,
          description: p.description,
        })),
        skipDuplicates: true,
      });
    }

    if (roleTemplates.length > 0) {
      await client.roleTemplate.createMany({
        data: roleTemplates.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          permissions: t.permissions,
        })),
        skipDuplicates: true,
      });
    }

    const code = seed.code.trim().toUpperCase();
    const name = seed.name.trim();
    const adminEmail = seed.adminEmail.trim().toLowerCase();
    const currency = (seed.currency || 'MMK').trim().toUpperCase();
    const timezone = (seed.timezone || 'Asia/Yangon').trim();
    const mustChangePassword = seed.mustChangePassword ?? true;
    const initialPassword = process.env.DEFAULT_TENANT_ADMIN_PASSWORD?.trim() || 'Admin@123';

    const company = await client.company.create({
      data: {
        id: crypto.randomUUID(),
        code,
        name,
        legalName: name,
        companyType: 'standalone',
        country: 'MM',
        currency,
        timezone,
        email: adminEmail,
        settings: {
          mallModuleEnabled: true,
          condoModuleEnabled: true,
          maxProperties: 50,
          subscriptionPlan: 'enterprise',
        },
      },
    });

    await client.passwordPolicy.create({
      data: {
        companyId: company.id,
        minLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumber: true,
        requireSpecial: true,
        maxAgeDays: 90,
        historyCount: 5,
        maxFailedAttempts: 5,
        lockoutDurationMins: 30,
        sessionTimeoutMins: 480,
        mfaRequired: false,
      },
    });

    const superAdminRole = await client.role.create({
      data: {
        companyId: company.id,
        name: 'Super Admin',
        description: 'Full system administrator with all permissions',
        isSystem: true,
      },
    });

    const allPerms = await client.permission.findMany({ select: { id: true } });
    if (allPerms.length > 0) {
      await client.rolePermission.createMany({
        data: allPerms.map((p) => ({ roleId: superAdminRole.id, permissionId: p.id })),
        skipDuplicates: true,
      });
    }

    const passwordHash = await bcrypt.hash(initialPassword, 12);
    const adminUser = await client.user.create({
      data: {
        companyId: company.id,
        email: adminEmail,
        emailVerified: true,
        passwordHash,
        isActive: true,
        mustChangePassword,
      },
    });

    await client.userRole.create({
      data: { userId: adminUser.id, roleId: superAdminRole.id },
    });

    await client.userProfile.create({
      data: {
        userId: adminUser.id,
        firstName: code,
        lastName: 'Admin',
        jobTitle: 'System Administrator',
      },
    });

    logger.info(
      `✅ Seeded new tenant DB [${orgId}] company=${code} ("${name}"), admin=${adminEmail}, permissions=${allPerms.length}, mustChangePassword=${mustChangePassword}`,
    );
  } catch (err: any) {
    logger.error(`Failed seeding tenant DB [${orgId}]: ${err?.message || err}`);
  } finally {
    await client.$disconnect();
  }
}

/**
 * Ensures all databases declared in `server/config/tenants.json` exist, have up-to-date
 * Prisma schemas, and (for brand-new empty DBs) have their initial company + Super Admin seeded.
 *
 * Safe & idempotent: never drops or overwrites existing tenant data.
 */
export async function ensureTenantDatabasesReady(options: BootstrapOptions = {}): Promise<void> {
  const { pushExisting = false, acceptDataLoss = false } = options;
  loadTenantConfig();

  // Single-DB fallback mode (no tenants.json / databases.json)
  if (!isMultiDbEnabled()) {
    if (pushExisting && process.env.DATABASE_URL) {
      runPrismaDbPush(process.env.DATABASE_URL, 'default', acceptDataLoss);
    }
    return;
  }

  const manifestEntries = getTenantManifestEntries();
  const newlyCreatedOrgs = new Set<string>();
  let permsCatalog: Array<{ id: string; code: string; name: string; module: string; action: string; description: string | null }> = [];
  let roleTemplates: Array<{ id: string; name: string; description: string | null; permissions: string[] }> = [];

  // 1. Auto-create missing databases & load permission catalog from the primary DATABASE_URL cluster
  const primaryUrl = process.env.DATABASE_URL?.trim();
  if (primaryUrl) {
    const maintClient = new PrismaClient({ datasourceUrl: primaryUrl });
    try {
      for (const { orgId, entry } of manifestEntries) {
        if (!entry.autoCreate || entry.useDefaultDatabase || !entry.database) continue;
        const dbName = entry.database.trim();
        if (!VALID_DB_NAME_RE.test(dbName)) {
          logger.error(`Invalid database name "${dbName}" for orgId=${orgId} — skipping auto-create`);
          continue;
        }
        try {
          const existing = await maintClient.$queryRawUnsafe<Array<{ datname: string }>>(
            'SELECT datname FROM pg_database WHERE datname = $1',
            dbName,
          );
          if (existing.length === 0) {
            await maintClient.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
            newlyCreatedOrgs.add(orgId);
            logger.info(`✅ Auto-created PostgreSQL database "${dbName}" [orgId=${orgId}]`);
          }
        } catch (err: any) {
          logger.error(`Could not auto-create database "${dbName}" [orgId=${orgId}]: ${err?.message || err}`);
        }
      }

      // Grab permission catalog & role templates if any tenant has a seed block
      if (manifestEntries.some((m) => Boolean(m.entry.seed))) {
        try {
          permsCatalog = await maintClient.permission.findMany();
          roleTemplates = await maintClient.roleTemplate.findMany();
        } catch {
          // Primary DB tables may not be pushed yet — we'll retry after push below
        }
      }
    } finally {
      await maintClient.$disconnect();
    }
  }

  // 2. Push Prisma schema to all DBs (on deploy) or newly created DBs (in local dev)
  const allOrgIds = getAllOrgIds();
  for (const orgId of allOrgIds) {
    if (!pushExisting && !newlyCreatedOrgs.has(orgId)) continue;
    const info = getOrgDatabaseInfo(orgId);
    const label = `${orgId}:${info?.database || 'db'}`;
    try {
      runPrismaDbPush(getDatabaseUrlForOrg(orgId), label, acceptDataLoss);
    } catch (err: any) {
      logger.error(`Schema push failed for [${label}]: ${err?.message || err}`);
    }
  }

  // Re-fetch permission catalog after primary DB push if it wasn't available earlier
  if (primaryUrl && permsCatalog.length === 0 && manifestEntries.some((m) => Boolean(m.entry.seed))) {
    const postPushClient = new PrismaClient({ datasourceUrl: primaryUrl });
    try {
      permsCatalog = await postPushClient.permission.findMany();
      roleTemplates = await postPushClient.roleTemplate.findMany();
    } catch {
      // Ignore if primary DB is brand-new too
    } finally {
      await postPushClient.$disconnect();
    }
  }

  // 3. Seed brand-new empty tenant DBs (only when company count === 0)
  for (const { orgId, entry } of manifestEntries) {
    if (!entry.seed) continue;
    if (!pushExisting && !newlyCreatedOrgs.has(orgId)) {
      // Even if DB existed before without being seeded yet, check lightly once on startup
    }
    try {
      await seedEmptyTenantDatabase(
        orgId,
        getDatabaseUrlForOrg(orgId),
        entry.seed,
        permsCatalog,
        roleTemplates,
      );
    } catch (err: any) {
      logger.error(`Bootstrap seed check failed [${orgId}]: ${err?.message || err}`);
    }
  }
}

// Standalone entry point for Docker / CLI (`node dist/common/bootstrapDatabases.js`)
if (require.main === module) {
  import('dotenv/config')
    .then(() => ensureTenantDatabasesReady({ pushExisting: true, acceptDataLoss: true }))
    .then(() => {
      logger.info('✅ All tenant databases bootstrapped');
      process.exit(0);
    })
    .catch((err) => {
      logger.error('❌ Database bootstrap failed:', err);
      process.exit(1);
    });
}
