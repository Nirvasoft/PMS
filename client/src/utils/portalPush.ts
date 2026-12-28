/**
 * Tenant Portal Web Push & PWA Install helper (Service Worker + PushManager).
 */

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<(e: BeforeInstallPromptEvent | null) => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    installListeners.forEach((cb) => cb(deferredInstallPrompt));
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installListeners.forEach((cb) => cb(null));
  });

  // Register Service Worker early on page load so Chrome reliably fires beforeinstallprompt
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const registerSw = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {});
    };
    if (document.readyState === 'complete') {
      registerSw();
    } else {
      window.addEventListener('load', registerSw, { once: true });
    }
  }
}

export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredInstallPrompt;
}

export function clearDeferredInstallPrompt(): void {
  deferredInstallPrompt = null;
  installListeners.forEach((cb) => cb(null));
}

export function onDeferredInstallPromptChange(
  cb: (e: BeforeInstallPromptEvent | null) => void,
): () => void {
  installListeners.add(cb);
  return () => {
    installListeners.delete(cb);
  };
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    Boolean((navigator as { standalone?: boolean }).standalone)
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/** True if the browser's existing PushSubscription was created with the server's current VAPID public key */
export function subscriptionMatchesVapidKey(sub: PushSubscription, expectedPublicKey: string): boolean {
  try {
    const currentKeyBuf = sub.options?.applicationServerKey;
    if (!currentKeyBuf || !expectedPublicKey) return true;
    const currentBytes = new Uint8Array(currentKeyBuf);
    const expectedBytes = urlBase64ToUint8Array(expectedPublicKey);
    if (currentBytes.length !== expectedBytes.length) return false;
    for (let i = 0; i < currentBytes.length; i++) {
      if (currentBytes[i] !== expectedBytes[i]) return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function getPortalSwRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  const reg = existing || (await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }));
  // Wait for SW activation on slower Android devices (e.g. Itel / budget chipsets)
  try {
    const readyReg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration>((resolve) => window.setTimeout(() => resolve(reg), 4000)),
    ]);
    return readyReg || reg;
  } catch {
    return reg;
  }
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  try {
    const reg = await getPortalSwRegistration();
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeBrowserPush(vapidPublicKey: string): Promise<{
  endpoint: string;
  keys: { p256dh: string; auth: string };
}> {
  if (!isPushSupported()) {
    throw new Error('Push notifications are not supported in this browser.');
  }
  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was denied. Please allow notifications in your browser settings.');
  }

  const reg = await getPortalSwRegistration();
  await navigator.serviceWorker.ready;

  let sub = await reg.pushManager.getSubscription();
  // Always rotate if existing subscription was bound to a stale/older VAPID key
  if (sub && !subscriptionMatchesVapidKey(sub, vapidPublicKey)) {
    try {
      await sub.unsubscribe();
    } catch {
      // ignore unsubscribe error
    }
    sub = null;
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  }

  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('Failed to create push subscription keys.');
  }
  return {
    endpoint: json.endpoint,
    keys: {
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    },
  };
}
