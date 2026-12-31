/**
 * Shared AES-256-GCM Secret Encryption & Masking Utility
 *
 * Encrypts sensitive integration/SSO/API credentials at rest using authenticated
 * AES-256-GCM (`gcm:<ivHex>:<tagHex>:<cipherHex>`), while transparently reading
 * legacy plaintext records during migration and masking secret values for API responses.
 */
import crypto from 'crypto';
import { config } from './config';
import { logger } from './logger';

const ENC_PREFIX = 'gcm:';
export const MASKED_SECRET_VALUE = '••••••••';

const SECRET_KEY_PATTERNS = [
  /secret/i,
  /password/i,
  /passwd/i,
  /token/i,
  /api[_-]?key/i,
  /private[_-]?key/i,
  /access[_-]?key/i,
  /auth/i,
  /credential/i,
];

function getEncryptionKey(): Buffer {
  const raw = config.encryption.key || config.jwt.secret;
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isEncryptedSecret(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith(ENC_PREFIX)) return false;
  const parts = value.split(':');
  return parts.length === 4 && parts[1].length === 24 && parts[2].length === 32;
}

export function encryptSecret(plainText: string): string {
  if (!plainText) return '';
  if (isEncryptedSecret(plainText)) return plainText;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts an AES-256-GCM secret. If the stored value is legacy plaintext
 * (not starting with `gcm:`), returns it as-is for zero-downtime migration.
 */
export function decryptSecret(stored: string | null | undefined): string {
  if (!stored) return '';
  if (!isEncryptedSecret(stored)) return stored;
  try {
    const [, ivHex, tagHex, dataHex] = stored.split(':');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch (err) {
    logger.warn('Failed to decrypt stored secret', {
      error: err instanceof Error ? err.message : String(err),
    });
    return '';
  }
}

export function isSecretFieldName(key: string): boolean {
  return SECRET_KEY_PATTERNS.some((re) => re.test(key));
}

export function isMaskedPlaceholder(value: unknown): boolean {
  return typeof value === 'string' && /^•+$/.test(value.trim());
}

/**
 * Encrypts all secret string fields in a credentials JSON object before saving to DB.
 * If `existingRaw` is provided and an incoming field is a masked placeholder (`••••••`),
 * preserves the existing stored encrypted value instead of overwriting it with dots.
 */
export function encryptCredentialsObject(
  incoming: Record<string, unknown> | null | undefined,
  existingRaw?: Record<string, unknown> | null,
): Record<string, unknown> {
  if (!incoming || typeof incoming !== 'object') return {};
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(incoming)) {
    if (typeof v === 'string' && isSecretFieldName(k)) {
      if (isMaskedPlaceholder(v) && existingRaw && typeof existingRaw[k] === 'string') {
        result[k] = existingRaw[k];
      } else if (v.trim().length > 0) {
        result[k] = encryptSecret(v);
      } else {
        result[k] = '';
      }
    } else {
      result[k] = v;
    }
  }
  return result;
}

/**
 * Decrypts all encrypted string fields in a credentials JSON object for internal outbound use.
 */
export function decryptCredentialsObject(
  stored: Record<string, unknown> | null | undefined,
): Record<string, string> {
  if (!stored || typeof stored !== 'object') return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(stored)) {
    if (typeof v === 'string') {
      result[k] = isEncryptedSecret(v) ? decryptSecret(v) : v;
    } else if (v != null) {
      result[k] = String(v);
    }
  }
  return result;
}

/**
 * Masks all secret fields in a credentials JSON object before sending in an API response.
 * Non-secret fields (e.g. `clientID`, `domain`, `apiUrl`) remain readable for UI editing.
 */
export function maskCredentialsObject(
  stored: unknown,
): Record<string, unknown> | null {
  if (!stored || typeof stored !== 'object') return null;
  const masked: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
    if (isSecretFieldName(k) && typeof v === 'string' && v.length > 0) {
      masked[k] = MASKED_SECRET_VALUE;
    } else {
      masked[k] = v;
    }
  }
  return masked;
}
