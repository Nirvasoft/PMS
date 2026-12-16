/**
 * Request gate for the idle screen lock.
 * While the session is locked, API calls wait here instead of failing with 423,
 * so pages keep their data and resume transparently after unlock.
 */
let pending: Promise<void> | null = null;
let resolveFn: (() => void) | null = null;

export function waitForSessionUnlock(): Promise<void> {
  if (!pending) {
    pending = new Promise<void>((resolve) => {
      resolveFn = resolve;
    });
  }
  return pending;
}

export function releaseSessionLockGate(): void {
  if (resolveFn) resolveFn();
  pending = null;
  resolveFn = null;
}

/** Cross-tab broadcast key (written by the tab that locks/unlocks) */
export const SESSION_LOCK_EVENT_KEY = 'pms-session-lock-event';

export function broadcastSessionLock(locked: boolean): void {
  try {
    localStorage.setItem(SESSION_LOCK_EVENT_KEY, JSON.stringify({ locked, at: Date.now() }));
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}
