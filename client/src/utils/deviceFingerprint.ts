import { formatUserAgent } from './userAgent';

const DEVICE_FP_KEY = 'pms_device_fingerprint';

let inMemoryFallbackFp: string | null = null;

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'dev-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
}

/**
 * Returns a persistent per-browser device fingerprint UUID stored in localStorage.
 * Falls back to an in-memory UUID if storage is restricted (e.g. private browsing).
 */
export function getDeviceFingerprint(): string {
  try {
    const existing = localStorage.getItem(DEVICE_FP_KEY);
    if (existing && existing.trim()) return existing.trim();
    const created = generateUuid();
    localStorage.setItem(DEVICE_FP_KEY, created);
    return created;
  } catch {
    if (!inMemoryFallbackFp) inMemoryFallbackFp = generateUuid();
    return inMemoryFallbackFp;
  }
}

/**
 * Returns a concise human-readable device name such as "Edge • Windows".
 */
export function getDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const label = formatUserAgent(navigator.userAgent);
  return label === '—' ? 'Web Browser' : label;
}
