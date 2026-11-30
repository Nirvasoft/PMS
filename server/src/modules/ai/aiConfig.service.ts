import crypto from 'crypto';
import { prisma } from '../../common/database';
import { config } from '../../common/config';
import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { invalidateFeatureFlagCache } from '../../common/featureFlags';

export const DEFAULT_GEMINI_MODEL = 'gemini-flash-lite-latest';

export const GEMINI_MODEL_OPTIONS = [
  { value: DEFAULT_GEMINI_MODEL, label: 'Gemini Flash-Lite (Fast & Recommended)' },
  { value: 'gemini-flash-latest', label: 'Gemini Flash (Balanced)' },
  { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
] as const;

export function buildGeminiGenerateUrl(modelName: string, apiKey: string): string {
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
}

interface StoredCompanyAiConfig {
  enabled?: boolean;
  model?: string;
  geminiApiKeyEncrypted?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface CompanyAiRuntimeConfig {
  enabled: boolean;
  model: string;
  dbApiKey: string;
  envApiKey: string;
  effectiveApiKey: string;
  source: 'company' | 'env' | 'none';
  isUsable: boolean;
  updatedAt: string | null;
}

export interface AdminAiConfigView {
  enabled: boolean;
  model: string;
  hasDbApiKey: boolean;
  maskedDbApiKey: string | null;
  hasEnvFallback: boolean;
  maskedEnvApiKey: string | null;
  effectiveSource: 'company' | 'env' | 'none';
  isUsable: boolean;
  availableModels: ReadonlyArray<{ value: string; label: string }>;
  updatedAt: string | null;
}

export interface UpdateCompanyAiConfigDto {
  enabled?: boolean;
  model?: string;
  geminiApiKey?: string;
  clearApiKey?: boolean;
}

export interface TestGeminiResult {
  ok: boolean;
  model: string;
  latencyMs: number;
  source: 'input' | 'company' | 'env' | 'none';
  message: string;
}

const CACHE_TTL_MS = 30_000;
const runtimeCache = new Map<string, { value: CompanyAiRuntimeConfig; expiresAt: number }>();

function getAesKey(): Buffer {
  const raw = config.encryption.key || 'pms-ai-config-default-encryption-key';
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function encryptAiSecret(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `gcm:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptAiSecret(payload: string): string {
  try {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== 'gcm') return '';
    const iv = Buffer.from(parts[1], 'hex');
    const authTag = Buffer.from(parts[2], 'hex');
    const encrypted = Buffer.from(parts[3], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKey(), iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (err) {
    logger.warn('Failed to decrypt company Gemini API key', {
      error: err instanceof Error ? err.message : String(err),
    });
    return '';
  }
}

function maskApiKey(plain: string): string {
  const trimmed = plain.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return '••••••••';
  return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
}

function invalidateAiConfigCache(companyId?: string): void {
  if (companyId) {
    runtimeCache.delete(companyId);
  } else {
    runtimeCache.clear();
  }
}

function extractStoredAiConfig(settings: unknown): StoredCompanyAiConfig {
  if (!settings || typeof settings !== 'object') return {};
  const raw = (settings as Record<string, unknown>).aiConfig;
  if (!raw || typeof raw !== 'object') return {};
  return raw as StoredCompanyAiConfig;
}

export class AiConfigService {
  /**
   * Resolves effective runtime AI configuration for a company.
   * Default state is OFF (enabled: false) when unset.
   * Priority 1: Per-company encrypted Gemini API key in DB.
   * Priority 2: Server .env GEMINI_API_KEY fallback.
   */
  async getRuntimeConfig(companyId: string): Promise<CompanyAiRuntimeConfig> {
    const cached = runtimeCache.get(companyId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { settings: true },
    });

    const stored = extractStoredAiConfig(company?.settings);
    const enabled = stored.enabled === true;
    const model = (stored.model && stored.model.trim()) || config.ai.geminiModel || DEFAULT_GEMINI_MODEL;
    const dbApiKey = stored.geminiApiKeyEncrypted
      ? decryptAiSecret(stored.geminiApiKeyEncrypted).trim()
      : '';
    const envApiKey = (config.ai.geminiApiKey || '').trim();
    const effectiveApiKey = dbApiKey || envApiKey;
    const source: 'company' | 'env' | 'none' = dbApiKey ? 'company' : (envApiKey ? 'env' : 'none');

    const resolved: CompanyAiRuntimeConfig = {
      enabled,
      model,
      dbApiKey,
      envApiKey,
      effectiveApiKey,
      source,
      isUsable: enabled && Boolean(effectiveApiKey),
      updatedAt: stored.updatedAt || null,
    };

    runtimeCache.set(companyId, { value: resolved, expiresAt: Date.now() + CACHE_TTL_MS });
    return resolved;
  }

  /** Returns sanitized admin view (never returns plaintext API keys) */
  async getAdminConfigView(companyId: string): Promise<AdminAiConfigView> {
    const runtime = await this.getRuntimeConfig(companyId);
    return {
      enabled: runtime.enabled,
      model: runtime.model,
      hasDbApiKey: Boolean(runtime.dbApiKey),
      maskedDbApiKey: runtime.dbApiKey ? maskApiKey(runtime.dbApiKey) : null,
      hasEnvFallback: Boolean(runtime.envApiKey),
      maskedEnvApiKey: runtime.envApiKey ? maskApiKey(runtime.envApiKey) : null,
      effectiveSource: runtime.source,
      isUsable: runtime.isUsable,
      availableModels: GEMINI_MODEL_OPTIONS,
      updatedAt: runtime.updatedAt,
    };
  }

  /** Saves per-company AI Assistant settings with AES-256-GCM encrypted Gemini API key */
  async updateConfig(
    companyId: string,
    userId: string,
    dto: UpdateCompanyAiConfigDto,
  ): Promise<AdminAiConfigView> {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { settings: true },
    });
    if (!company) throw AppError.notFound('Company');

    const currentSettings = (company.settings && typeof company.settings === 'object'
      ? { ...(company.settings as Record<string, unknown>) }
      : {}) as Record<string, unknown>;
    const existingAi = extractStoredAiConfig(currentSettings);

    const nextAi: StoredCompanyAiConfig = {
      ...existingAi,
      enabled: dto.enabled !== undefined ? Boolean(dto.enabled) : Boolean(existingAi.enabled),
      model: dto.model !== undefined && dto.model.trim()
        ? dto.model.trim()
        : (existingAi.model || config.ai.geminiModel || DEFAULT_GEMINI_MODEL),
      updatedAt: new Date().toISOString(),
      updatedBy: userId,
    };

    if (dto.clearApiKey === true) {
      delete nextAi.geminiApiKeyEncrypted;
    } else if (typeof dto.geminiApiKey === 'string' && dto.geminiApiKey.trim().length > 0) {
      nextAi.geminiApiKeyEncrypted = encryptAiSecret(dto.geminiApiKey.trim());
    }

    const mergedSettings = {
      ...currentSettings,
      aiConfig: nextAi,
    };

    await prisma.company.update({
      where: { id: companyId },
      data: { settings: mergedSettings as unknown as Record<string, string | number | boolean> },
    });

    invalidateAiConfigCache(companyId);
    invalidateFeatureFlagCache(companyId);

    return this.getAdminConfigView(companyId);
  }

  /** Tests Gemini connectivity using either a newly entered API key or the company's resolved key */
  async testConnection(
    companyId: string,
    override?: { geminiApiKey?: string; model?: string },
  ): Promise<TestGeminiResult> {
    const runtime = await this.getRuntimeConfig(companyId);
    const inputKey = override?.geminiApiKey?.trim() || '';
    const apiKey = inputKey || runtime.effectiveApiKey;
    const source: TestGeminiResult['source'] = inputKey ? 'input' : runtime.source;
    const model = (override?.model && override.model.trim()) || runtime.model || DEFAULT_GEMINI_MODEL;

    if (!apiKey) {
      return {
        ok: false,
        model,
        latencyMs: 0,
        source: 'none',
        message: 'No Gemini API key entered or configured.',
      };
    }

    const startedAt = Date.now();
    const url = buildGeminiGenerateUrl(model, apiKey);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with: OK' }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 16 },
        }),
        signal: controller.signal,
      });

      const latencyMs = Date.now() - startedAt;

      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
          const errJson = (await response.json()) as { error?: { message?: string } };
          if (errJson?.error?.message) {
            detail = errJson.error.message;
          }
        } catch {
          // ignore JSON parse errors
        }

        const friendly = response.status === 400 || response.status === 401 || response.status === 403
          ? `Invalid or unauthorized Gemini API key (${detail}).`
          : response.status === 404
            ? `Model "${model}" is not available for this API key (${detail}).`
            : `Gemini API returned HTTP ${response.status}: ${detail}`;

        return { ok: false, model, latencyMs, source, message: friendly };
      }

      return {
        ok: true,
        model,
        latencyMs,
        source,
        message: `Connected to ${model} successfully.`,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        ok: false,
        model,
        latencyMs,
        source,
        message: isAbort
          ? 'Connection to Gemini timed out after 12 seconds.'
          : `Failed to reach Gemini API: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

export const aiConfigService = new AiConfigService();
