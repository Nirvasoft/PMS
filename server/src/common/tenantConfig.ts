import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from './config';
import { logger } from './logger';

export interface DatabaseEntryConfig {
  /** Optional full PostgreSQL connection URL (overrides host/port/database/user/password) */
  url?: string;
  /** Inherit host/port/user/password/ssl from process.env.DATABASE_URL */
  useDefaultDatabase?: boolean;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  /** Plaintext password or AES-256-GCM encrypted string prefixed with "enc:v1:" */
  password?: string;
  ssl?: boolean;
  schema?: string;
  poolSize?: number;
  poolTimeout?: number;
}

export interface TenantSeedConfig {
  code: string;
  name: string;
  adminEmail: string;
  currency?: string;
  timezone?: string;
  mustChangePassword?: boolean;
}

export interface TenantManifestEntry {
  domains: string[];
  /** If true, uses the database from process.env.DATABASE_URL as-is */
  useDefaultDatabase?: boolean;
  /** Database name on the DATABASE_URL PostgreSQL cluster (e.g. "pms_demo") */
  database?: string;
  /** Automatically CREATE DATABASE if missing on startup */
  autoCreate?: boolean;
  poolSize?: number;
  poolTimeout?: number;
  /** Optional initial company/admin seed when the database is brand-new (0 companies) */
  seed?: TenantSeedConfig;
}

export interface TenantsManifest {
  defaultOrgId?: string;
  defaultTimezone?: string;
  tenants: Record<string, TenantManifestEntry>;
}

export interface CommonFileConfig {
  defaultOrgId?: string;
  allowEnvFallback?: boolean;
  defaultTimezone?: string;
}

const ENC_PREFIX = 'enc:v1:';

function getDbConfigKey(): Buffer {
  const raw = config.encryption.key;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

/** Encrypt a database password for `databases.json` (`enc:v1:<iv>:<tag>:<data>`). */
export function encryptDbPassword(plainPassword: string): string {
  const key = getDbConfigKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainPassword, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/** Decrypt a password prefixed with `enc:v1:`. Plaintext values are returned as-is. */
export function decryptDbPassword(rawPassword?: string): string {
  if (!rawPassword) return '';
  if (!rawPassword.startsWith(ENC_PREFIX)) return rawPassword;

  const parts = rawPassword.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted DB password (expected enc:v1:<iv>:<tag>:<data>)');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = getDbConfigKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * Resolve config folder path (`FOLDER_CFG` env override, otherwise `<serverRoot>/config`).
 */
export function getConfigFolderPath(): string {
  const envDir = process.env.FOLDER_CFG?.trim();
  if (envDir) return path.resolve(envDir);
  return path.resolve(__dirname, '../../config');
}

// ─── In-Memory Registry ──────────────────────────────────────────────────────

let loaded = false;
let domainToOrgMap = new Map<string, string>();
let orgToDomainMap = new Map<string, string>();
let orgDatabaseMap = new Map<string, DatabaseEntryConfig>();
let tenantManifestMap = new Map<string, TenantManifestEntry>();
let commonFileConfig: CommonFileConfig = { allowEnvFallback: true };

function readJsonFileOrEnv<T>(
  filePath: string,
  envKey?: string,
): { data: T | null; source: 'file' | 'env' | null } {
  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (raw) {
      return { data: JSON.parse(raw) as T, source: 'file' };
    }
  }
  if (envKey) {
    const envRaw = process.env[envKey]?.trim();
    if (envRaw) {
      return { data: JSON.parse(envRaw) as T, source: 'env' };
    }
  }
  return { data: null, source: null };
}

/**
 * Build a PostgreSQL URL from process.env.DATABASE_URL, optionally swapping the DB name.
 */
function deriveUrlFromEnvDatabase(overrideDbName?: string): string | null {
  const base = process.env.DATABASE_URL?.trim();
  if (!base) return null;
  const url = new URL(base);
  if (overrideDbName) {
    url.pathname = `/${encodeURIComponent(overrideDbName)}`;
  }
  return url.toString();
}

/**
 * Load (or reload) multi-DB configuration.
 *
 * Resolution order:
 *   1. `tenants.json` (zero-secret manifest — derives connection from `DATABASE_URL`)
 *   2. Optional overrides from `domains.json` / `databases.json` / `common_config.json`
 *      or `PMS_DOMAINS_JSON` / `PMS_DATABASES_JSON` / `PMS_COMMON_CONFIG_JSON`
 */
export function loadTenantConfig(forceReload = false): void {
  if (loaded && !forceReload) return;

  const configDir = getConfigFolderPath();
  const tenantsPath = path.join(configDir, 'tenants.json');
  const domainsPath = path.join(configDir, 'domains.json');
  const databasesPath = path.join(configDir, 'databases.json');
  const commonPath = path.join(configDir, 'common_config.json');

  const nextDomainToOrg = new Map<string, string>();
  const nextOrgToDomain = new Map<string, string>();
  const nextOrgDb = new Map<string, DatabaseEntryConfig>();
  const nextManifest = new Map<string, TenantManifestEntry>();
  let nextCommon: CommonFileConfig = { allowEnvFallback: true };
  let sourceLabel = configDir;

  try {
    // 1. Load zero-secret `tenants.json` (works identically on local & DigitalOcean)
    const manifestRes = readJsonFileOrEnv<TenantsManifest>(tenantsPath, 'PMS_TENANTS_JSON');
    if (manifestRes.data?.tenants && typeof manifestRes.data.tenants === 'object') {
      if (manifestRes.source === 'env') sourceLabel = 'env (PMS_TENANTS_JSON)';
      if (manifestRes.data.defaultOrgId) {
        nextCommon.defaultOrgId = manifestRes.data.defaultOrgId;
      }
      if (manifestRes.data.defaultTimezone) {
        nextCommon.defaultTimezone = manifestRes.data.defaultTimezone;
      }

      for (const [rawOrgId, entry] of Object.entries(manifestRes.data.tenants)) {
        const orgId = rawOrgId.trim();
        if (!orgId || orgId.startsWith('_') || !entry || typeof entry !== 'object') continue;

        nextManifest.set(orgId, entry);
        const derivedUrl = entry.useDefaultDatabase
          ? deriveUrlFromEnvDatabase()
          : entry.database
            ? deriveUrlFromEnvDatabase(entry.database)
            : null;

        if (derivedUrl) {
          nextOrgDb.set(orgId, {
            url: derivedUrl,
            useDefaultDatabase: entry.useDefaultDatabase,
            database: entry.database,
            poolSize: entry.poolSize,
            poolTimeout: entry.poolTimeout,
          });
        }

        if (Array.isArray(entry.domains)) {
          for (const rawDomain of entry.domains) {
            const cleanDomain = String(rawDomain || '').trim().toLowerCase();
            if (!cleanDomain) continue;
            nextDomainToOrg.set(cleanDomain, orgId);
            if (!nextOrgToDomain.has(orgId)) {
              nextOrgToDomain.set(orgId, String(rawDomain).trim());
            }
          }
        }
      }
    }

    // 2. Optional overrides from separate-host files or env vars
    const commonRes = readJsonFileOrEnv<CommonFileConfig>(commonPath, 'PMS_COMMON_CONFIG_JSON');
    if (commonRes.data && typeof commonRes.data === 'object') {
      nextCommon = { ...nextCommon, ...commonRes.data };
    }

    const dbsRes = readJsonFileOrEnv<Record<string, DatabaseEntryConfig>>(databasesPath, 'PMS_DATABASES_JSON');
    if (dbsRes.source === 'env') sourceLabel = 'env (PMS_DATABASES_JSON)';
    if (dbsRes.data && typeof dbsRes.data === 'object') {
      for (const [orgId, entry] of Object.entries(dbsRes.data)) {
        const cleanOrgId = orgId.trim();
        if (!cleanOrgId || cleanOrgId.startsWith('_') || !entry || typeof entry !== 'object') continue;
        nextOrgDb.set(cleanOrgId, entry);
      }
    }

    const domainsRes = readJsonFileOrEnv<Record<string, string>>(domainsPath, 'PMS_DOMAINS_JSON');
    if (domainsRes.data && typeof domainsRes.data === 'object') {
      for (const [domain, orgId] of Object.entries(domainsRes.data)) {
        const cleanDomain = domain.trim().toLowerCase();
        const cleanOrgId = String(orgId ?? '').trim();
        if (!cleanDomain || cleanDomain.startsWith('_') || !cleanOrgId) continue;
        nextDomainToOrg.set(cleanDomain, cleanOrgId);
        if (!nextOrgToDomain.has(cleanOrgId)) {
          nextOrgToDomain.set(cleanOrgId, domain.trim());
        }
      }
    }
  } catch (err: any) {
    logger.error(`Failed to load tenant config from ${sourceLabel}: ${err?.message || err}`);
    throw err;
  }

  domainToOrgMap = nextDomainToOrg;
  orgToDomainMap = nextOrgToDomain;
  orgDatabaseMap = nextOrgDb;
  tenantManifestMap = nextManifest;
  commonFileConfig = nextCommon;
  loaded = true;

  if (orgDatabaseMap.size > 0) {
    logger.info(
      `🗂️ Multi-DB config loaded from ${sourceLabel}: ${orgDatabaseMap.size} database(s), ${domainToOrgMap.size} domain mapping(s)`,
    );
  }
}

export function reloadTenantConfig(): void {
  loadTenantConfig(true);
}

/** True when at least one org database is configured */
export function isMultiDbEnabled(): boolean {
  if (!loaded) loadTenantConfig();
  return orgDatabaseMap.size > 0;
}

/** Resolve a user-entered domain/companyCode (or direct orgId) to its configured orgId */
export function resolveOrgIdByDomain(domainOrCode?: string | null): string | null {
  if (!loaded) loadTenantConfig();
  if (!domainOrCode || orgDatabaseMap.size === 0) return null;

  const normalized = domainOrCode.trim().toLowerCase();
  if (!normalized) return null;

  const mapped = domainToOrgMap.get(normalized);
  if (mapped && orgDatabaseMap.has(mapped)) {
    return mapped;
  }

  const exactOrg = domainOrCode.trim();
  if (orgDatabaseMap.has(exactOrg)) {
    return exactOrg;
  }

  return null;
}

export function hasOrgDatabase(orgId?: string | null): boolean {
  if (!loaded) loadTenantConfig();
  if (!orgId) return false;
  return orgDatabaseMap.has(orgId);
}

export function getAllOrgIds(): string[] {
  if (!loaded) loadTenantConfig();
  return Array.from(orgDatabaseMap.keys());
}

export function getTenantManifestEntries(): Array<{ orgId: string; entry: TenantManifestEntry }> {
  if (!loaded) loadTenantConfig();
  return Array.from(tenantManifestMap.entries()).map(([orgId, entry]) => ({ orgId, entry }));
}

export function getDomainForOrg(orgId?: string | null): string | null {
  if (!loaded) loadTenantConfig();
  if (!orgId) return null;
  return orgToDomainMap.get(orgId) ?? null;
}

export function getDefaultOrgId(): string | null {
  if (!loaded) loadTenantConfig();
  if (orgDatabaseMap.size === 0) return null;
  if (commonFileConfig.defaultOrgId && orgDatabaseMap.has(commonFileConfig.defaultOrgId)) {
    return commonFileConfig.defaultOrgId;
  }
  if (orgDatabaseMap.size === 1) {
    return Array.from(orgDatabaseMap.keys())[0];
  }
  return null;
}

export function getCommonConfig(): CommonFileConfig {
  if (!loaded) loadTenantConfig();
  return commonFileConfig;
}

export function getOrgDatabaseInfo(orgId: string): { host?: string; port?: number; database?: string } | null {
  if (!loaded) loadTenantConfig();
  const entry = orgDatabaseMap.get(orgId);
  if (!entry) return null;
  if (entry.url) {
    try {
      const parsed = new URL(entry.url);
      return {
        host: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : 5432,
        database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
      };
    } catch {
      return { database: entry.database || orgId };
    }
  }
  return {
    host: entry.host || 'localhost',
    port: entry.port || 5432,
    database: entry.database,
  };
}

/**
 * Build the Prisma PostgreSQL connection URL for a given `orgId`,
 * applying decryption and smart connection-pool limits.
 */
export function getDatabaseUrlForOrg(orgId: string): string {
  if (!loaded) loadTenantConfig();
  const entry = orgDatabaseMap.get(orgId);
  if (!entry) {
    throw new Error(`No database configuration found for orgId "${orgId}"`);
  }

  let url: URL;
  if (entry.url) {
    url = new URL(entry.url);
    if (entry.password) {
      url.password = decryptDbPassword(entry.password);
    }
  } else {
    const host = entry.host || 'localhost';
    const port = entry.port || 5432;
    const database = entry.database;
    const user = entry.user || 'postgres';
    const password = decryptDbPassword(entry.password);

    if (!database) {
      throw new Error(`Missing "database" field for orgId "${orgId}"`);
    }

    url = new URL(`postgresql://${host}:${port}/${encodeURIComponent(database)}`);
    url.username = user;
    if (password) {
      url.password = password;
    }
    if (entry.schema) {
      url.searchParams.set('schema', entry.schema);
    }
    if (entry.ssl) {
      url.searchParams.set('sslmode', 'require');
    }
  }

  // Smart default pool sizing: trim per-DB pool when hosting 8+ databases
  const smartDefaultPoolSize = orgDatabaseMap.size >= 8 ? 5 : 10;
  const defaultPoolSize = process.env.DB_POOL_SIZE || String(smartDefaultPoolSize);
  const defaultPoolTimeout = process.env.DB_POOL_TIMEOUT || '20';
  if (!url.searchParams.has('connection_limit')) {
    url.searchParams.set('connection_limit', String(entry.poolSize ?? defaultPoolSize));
  }
  if (!url.searchParams.has('pool_timeout')) {
    url.searchParams.set('pool_timeout', String(entry.poolTimeout ?? defaultPoolTimeout));
  }

  return url.toString();
}
