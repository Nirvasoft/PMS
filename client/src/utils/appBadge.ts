/**
 * App icon badge (unread notification count) for the installed Tenant Portal app.
 *
 * Uses the Badging API (navigator.setAppBadge / clearAppBadge). Supported on:
 * - iPhone / iPad installed web apps (iOS 16.4+)
 * - Installed desktop apps on Chrome / Edge (Windows, macOS)
 * Unsupported browsers silently ignore it.
 */

type BadgeNavigator = Navigator & {
  setAppBadge?: (count?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

export function syncAppBadge(count: number): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as BadgeNavigator;
  try {
    if (count > 0) {
      nav.setAppBadge?.(count)?.catch(() => {});
    } else {
      nav.clearAppBadge?.()?.catch(() => {});
    }
  } catch {
    // ignore unsupported browsers
  }
}

export function clearAppBadge(): void {
  syncAppBadge(0);
}
