/**
 * Run `prisma migrate deploy` (or `prisma db push` with `--push`) across every database
 * configured in `databases.json` (or fallback to `.env` `DATABASE_URL`).
 *
 * Usage:
 *   cd server
 *   npm run db:migrate:all                 # migrate deploy all DBs
 *   npm run db:migrate:all -- 001          # migrate deploy only orgId 001
 *   npm run db:migrate:all -- --push 002   # push full schema to a brand-new DB (orgId 002)
 */
import 'dotenv/config';
import { execFileSync } from 'child_process';
import path from 'path';
import {
  loadTenantConfig,
  isMultiDbEnabled,
  getAllOrgIds,
  getDatabaseUrlForOrg,
  getOrgDatabaseInfo,
  getConfigFolderPath,
} from '../src/common/tenantConfig';

loadTenantConfig();

const prismaCli = path.resolve(__dirname, '../node_modules/prisma/build/index.js');
const serverRoot = path.resolve(__dirname, '..');
const rawArgs = process.argv.slice(2);
const usePush = rawArgs.includes('--push');
const onlyOrgId = rawArgs.find((a) => !a.startsWith('--'))?.trim();
const prismaArgs = usePush ? ['db', 'push', '--skip-generate'] : ['migrate', 'deploy'];

function runMigrate(label: string, databaseUrl: string): boolean {
  console.log(`\n▶ ${usePush ? 'Pushing schema' : 'Migrating'} [${label}]...`);
  try {
    execFileSync(process.execPath, [prismaCli, ...prismaArgs], {
      cwd: serverRoot,
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    console.log(`✅ ${usePush ? 'Schema pushed' : 'Migrated'} [${label}] successfully`);
    return true;
  } catch {
    console.error(`❌ ${usePush ? 'Schema push' : 'Migration'} failed for [${label}]`);
    return false;
  }
}

if (!isMultiDbEnabled()) {
  const defaultUrl = process.env.DATABASE_URL;
  if (!defaultUrl) {
    console.error(`No databases.json found in ${getConfigFolderPath()} and DATABASE_URL is not set.`);
    process.exit(1);
  }
  const ok = runMigrate('default (.env DATABASE_URL)', defaultUrl);
  process.exit(ok ? 0 : 1);
}

const orgIds = onlyOrgId ? [onlyOrgId] : getAllOrgIds();
let succeeded = 0;
let failed = 0;

console.log(`Found ${orgIds.length} configured database(s) in ${getConfigFolderPath()}`);

for (const orgId of orgIds) {
  const info = getOrgDatabaseInfo(orgId);
  const label = `${orgId} (${info?.host || 'localhost'}:${info?.port || 5432}/${info?.database || 'unknown'})`;
  const url = getDatabaseUrlForOrg(orgId);
  if (runMigrate(label, url)) succeeded++;
  else failed++;
}

console.log(`\nSummary: ${succeeded} succeeded, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
