/**
 * Cross-platform haptic feedback helper.
 *
 * - Android (Chrome / installed PWA): uses navigator.vibrate().
 * - iPhone (Safari / installed PWA, iOS 18+): navigator.vibrate is not supported, so we
 *   use the native "switch" checkbox trick, which makes iOS play a light system haptic.
 * - Desktop / unsupported browsers: silently does nothing.
 *
 * Browsers only allow vibration after the user has tapped the page at least once, so call
 * this from click handlers (not pointerdown, which is not a user activation on touch screens).
 */

let lastSuccessAt = 0;
let iosSwitchLabel: HTMLLabelElement | null = null;

function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function iosHaptic(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    if (!iosSwitchLabel || !document.body.contains(iosSwitchLabel)) {
      const label = document.createElement('label');
      label.setAttribute('aria-hidden', 'true');
      label.style.cssText =
        'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      input.tabIndex = -1;
      label.appendChild(input);
      document.body.appendChild(label);
      iosSwitchLabel = label;
    }
    iosSwitchLabel.click();
    return true;
  } catch {
    return false;
  }
}

/**
 * Trigger a haptic pulse. Repeated calls within a short window are merged so one tap
 * never buzzes twice.
 */
export function triggerHaptic(pattern: number | number[] = 40): void {
  const now = Date.now();
  if (now - lastSuccessAt < 120) return;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      const ok = navigator.vibrate(pattern);
      if (ok) {
        lastSuccessAt = now;
        return;
      }
    }
  } catch {
    // fall through to iOS fallback
  }

  if (isIos() && iosHaptic()) {
    lastSuccessAt = now;
  }
}

/** Stronger double pulse used when a new notification arrives while the app is open. */
export function triggerNotificationHaptic(): void {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  triggerHaptic([200, 100, 200]);
}
