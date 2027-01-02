/**
 * Shared stale-chunk recovery utilities for Vite/Rolldown deployments.
 * Consolidates identical chunk-error detection and cache-busting reload logic
 * previously duplicated across App.tsx and DashboardPage.tsx.
 */

const CHUNK_LOAD_ERROR_RE =
  /fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|failed to load module script|unable to preload css|unexpected token '<'|disallowed mime type|mime type of "text\/html"|chunkloaderror|loading chunk [\w-]+ failed|loading css chunk [\w-]+ failed/i;

const DEFAULT_COOLDOWN_MS = 30_000;

export function isChunkLoadError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? '');
  return CHUNK_LOAD_ERROR_RE.test(msg);
}

export function canAutoReloadChunk(storageKeyPrefix = 'pms-chunk-reload-ts', cooldownMs = DEFAULT_COOLDOWN_MS): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    const pathKey = `${storageKeyPrefix}:${window.location.pathname}`;
    const last = Number(sessionStorage.getItem(pathKey) || '0');
    return Date.now() - last > cooldownMs;
  } catch {
    return false;
  }
}

export function triggerCacheBustingReload(): void {
  const rootUrl = `${window.location.origin}/index.html?_t=${Date.now()}`;
  Promise.allSettled([
    fetch(rootUrl, { cache: 'reload', credentials: 'same-origin' }),
    fetch(window.location.href, { cache: 'reload', credentials: 'same-origin' }),
  ]).finally(() => {
    window.location.reload();
  });
}

export function reloadOnceOnStaleChunk(
  error: unknown,
  storageKeyPrefix = 'pms-chunk-reload-ts',
): boolean {
  if (!isChunkLoadError(error)) return false;
  if (!canAutoReloadChunk(storageKeyPrefix)) return false;
  try {
    const pathKey = `${storageKeyPrefix}:${window.location.pathname}`;
    sessionStorage.setItem(pathKey, String(Date.now()));
    triggerCacheBustingReload();
    return true;
  } catch {
    return false;
  }
}
