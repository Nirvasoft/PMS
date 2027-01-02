import { useEffect, useState } from 'react';
import { BellRing, Download, Share, X, Smartphone, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetPortalPushVapidKeyQuery,
  useSubscribePortalPushMutation,
} from '../../store/api/portalApi';
import {
  isIosDevice,
  isPushSupported,
  isStandalonePwa,
  getExistingPushSubscription,
  subscribeBrowserPush,
  subscriptionMatchesVapidKey,
  getDeferredInstallPrompt,
  clearDeferredInstallPrompt,
  onDeferredInstallPromptChange,
  type BeforeInstallPromptEvent,
} from '../../utils/portalPush';

const INSTALL_DISMISS_KEY = 'pms_portal_install_banner_dismissed';
const PUSH_DISMISS_KEY = 'pms_portal_push_banner_dismissed_at';
const PUSH_DISMISS_TTL_MS = 24 * 60 * 60 * 1000; // Re-offer after 24h if dismissed earlier
const JUST_INSTALLED_KEY = 'pms_portal_just_installed_session';

function isPushRecentlyDismissed(): boolean {
  try {
    const raw = localStorage.getItem(PUSH_DISMISS_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts < PUSH_DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

export default function PortalInstallBanner() {
  const { data: vapidData } = useGetPortalPushVapidKeyQuery();
  const [subscribePush, { isLoading: enablingPush }] = useSubscribePortalPushMutation();

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    getDeferredInstallPrompt(),
  );
  const [installing, setInstalling] = useState(false);
  const [justInstalledInBrowser, setJustInstalledInBrowser] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(JUST_INSTALLED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [installDismissed, setInstallDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(INSTALL_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [pushDismissed, setPushDismissed] = useState<boolean>(() => isPushRecentlyDismissed());
  const [pushSubscribed, setPushSubscribed] = useState<boolean>(true);
  const [pushChecked, setPushChecked] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'denied',
  );
  const [recheckTick, setRecheckTick] = useState(0);

  const standalone = isStandalonePwa();
  const isIos = isIosDevice();
  const isMobileViewport = typeof window !== 'undefined' && window.innerWidth <= 960;
  const pushSupported = isPushSupported() && typeof window !== 'undefined' && window.isSecureContext;

  useEffect(() => {
    return onDeferredInstallPromptChange((evt) => {
      setDeferredPrompt(evt);
    });
  }, []);

  // Re-check permission & subscription when user returns from Android/Itel OS Settings
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        if (typeof Notification !== 'undefined') {
          setPermission(Notification.permission);
        }
        setRecheckTick((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, []);

  // Check existing subscription & auto-subscribe/rotate silently if permission is already granted
  useEffect(() => {
    if (!pushSupported) {
      setPushChecked(true);
      return;
    }
    if (!vapidData?.publicKey) {
      // Wait for server VAPID key before checking/rotating existing subscriptions
      return;
    }
    let active = true;

    (async () => {
      try {
        const existing = await getExistingPushSubscription();
        if (!active) return;

        if (existing) {
          // If the server's VAPID key changed (e.g. after an older deploy), silently rotate
          // the browser subscription so push notifications start working immediately!
          if (vapidData?.publicKey && !subscriptionMatchesVapidKey(existing, vapidData.publicKey)) {
            try {
              await existing.unsubscribe();
              const freshSub = await subscribeBrowserPush(vapidData.publicKey);
              await subscribePush(freshSub).unwrap();
              if (active) setPushSubscribed(true);
              return;
            } catch {
              // Fall through to prompt if silent rotation fails
            }
          } else {
            const json = existing.toJSON();
            if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
              try {
                await subscribePush({
                  endpoint: json.endpoint,
                  keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
                }).unwrap();
                if (active) setPushSubscribed(true);
                return;
              } catch {
                // Server did not record subscription yet — fall through so user can retry or next focus syncs
              }
            }
          }
        }

        if (permission === 'granted' && vapidData?.publicKey) {
          try {
            const sub = await subscribeBrowserPush(vapidData.publicKey);
            await subscribePush(sub).unwrap();
            if (active) setPushSubscribed(true);
            return;
          } catch {
            // Fall through to show prompt modal
          }
        }

        if (active) setPushSubscribed(false);
      } finally {
        if (active) setPushChecked(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [pushSupported, permission, vapidData?.publicKey, subscribePush, recheckTick]);

  // Step 1: Large Prominent Install App Modal (mobile only, when not yet installed)
  const showAndroidInstall = isMobileViewport && !standalone && !installDismissed && Boolean(deferredPrompt);
  const showIosInstall = isMobileViewport && !standalone && !installDismissed && !showAndroidInstall && isIos;

  if (showAndroidInstall || showIosInstall) {
    const handleDismissInstall = () => {
      setInstallDismissed(true);
      try {
        localStorage.setItem(INSTALL_DISMISS_KEY, '1');
      } catch {
        // ignore
      }
    };

    const handleInstall = async () => {
      if (!deferredPrompt) return;
      setInstalling(true);
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setJustInstalledInBrowser(true);
          try {
            sessionStorage.setItem(JUST_INSTALLED_KEY, '1');
          } catch {
            // ignore
          }
          clearDeferredInstallPrompt();
          toast.success('App installed! Open Tenant Portal from your Home Screen to enable notifications.');
        }
      } finally {
        setInstalling(false);
      }
    };

    return (
      <div
        className="portal-prompt-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Install Tenant Portal App"
        onClick={handleDismissInstall}
      >
        <div className="portal-prompt-modal" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="portal-prompt-x"
            onClick={handleDismissInstall}
            aria-label="Close"
          >
            <X size={16} />
          </button>

          <div className="portal-prompt-icon-badge">
            <Smartphone size={28} />
          </div>

          <h2 className="portal-prompt-title">Install Tenant Portal App</h2>
          <p className="portal-prompt-desc">
            Add Tenant Portal to your phone Home Screen for faster 1-tap access and instant lock-screen notifications.
          </p>

          <ul className="portal-prompt-bullets">
            <li>
              <CheckCircle2 size={15} />
              <span>Open directly from your Home Screen like a native app</span>
            </li>
            <li>
              <CheckCircle2 size={15} />
              <span>Receive real-time invoice &amp; maintenance alerts on your phone</span>
            </li>
          </ul>

          {showIosInstall && (
            <div className="portal-prompt-ios-box">
              <div>
                <strong>1.</strong> Tap <Share size={13} style={{ display: 'inline', verticalAlign: '-2px' }} /> <strong>Share</strong> at the bottom of Safari
              </div>
              <div>
                <strong>2.</strong> Scroll down and tap <strong>Add to Home Screen</strong>
              </div>
            </div>
          )}

          <div className="portal-prompt-actions">
            {showAndroidInstall ? (
              <button
                type="button"
                className="portal-prompt-btn-primary"
                disabled={installing}
                onClick={handleInstall}
              >
                <Download size={16} />
                <span>{installing ? 'Installing…' : 'Install App Now'}</span>
              </button>
            ) : (
              <button
                type="button"
                className="portal-prompt-btn-primary"
                onClick={handleDismissInstall}
              >
                <span>Got It</span>
              </button>
            )}
            <button
              type="button"
              className="portal-prompt-btn-secondary"
              onClick={handleDismissInstall}
            >
              Maybe Later
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Step 2: Large Prominent Enable Notifications Modal
  // Flow #1: When Install modal isn't showing (installed PWA, dismissed, or browser didn't offer install),
  // prompt for phone notifications — skipping only immediately after tapping Install in browser.
  const allowPushPromptHere = standalone
    ? true
    : !justInstalledInBrowser && !isIos;

  const canPromptPush =
    allowPushPromptHere &&
    pushChecked &&
    pushSupported &&
    !pushSubscribed &&
    !pushDismissed &&
    permission !== 'denied' &&
    Boolean(vapidData?.enabled && vapidData?.publicKey);

  if (!canPromptPush) return null;

  const handleEnablePush = async () => {
    if (!vapidData?.publicKey) return;
    try {
      const sub = await subscribeBrowserPush(vapidData.publicKey);
      await subscribePush(sub).unwrap();
      if (typeof Notification !== 'undefined') setPermission(Notification.permission);
      setPushSubscribed(true);
      window.dispatchEvent(new Event('pms-portal-push-updated'));
      toast.success('Phone notifications enabled!');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string; data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      if (typeof Notification !== 'undefined') setPermission(Notification.permission);
      toast.error(_errObj.message || _errObj.data?.errors?.[0]?.message || 'Failed to enable notifications');
    }
  };

  const handleDismissPush = () => {
    setPushDismissed(true);
    try {
      localStorage.setItem(PUSH_DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="portal-prompt-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Enable Phone Notifications"
      onClick={handleDismissPush}
    >
      <div className="portal-prompt-modal" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="portal-prompt-x"
          onClick={handleDismissPush}
          aria-label="Close"
        >
          <X size={16} />
        </button>

        <div className="portal-prompt-icon-badge">
          <BellRing size={28} />
        </div>

        <h2 className="portal-prompt-title">Enable Phone Notifications</h2>
        <p className="portal-prompt-desc">
          Stay updated with instant alerts on your phone screen — even when Tenant Portal is closed.
        </p>

        <ul className="portal-prompt-bullets">
          <li>
            <CheckCircle2 size={15} />
            <span>New monthly invoices &amp; payment slip verification alerts</span>
          </li>
          <li>
            <CheckCircle2 size={15} />
            <span>Maintenance ticket status updates &amp; building notices</span>
          </li>
        </ul>

        <div className="portal-prompt-actions">
          <button
            type="button"
            className="portal-prompt-btn-primary"
            disabled={enablingPush}
            onClick={handleEnablePush}
          >
            <BellRing size={16} />
            <span>{enablingPush ? 'Enabling…' : 'Enable Phone Notifications'}</span>
          </button>
          <button
            type="button"
            className="portal-prompt-btn-secondary"
            onClick={handleDismissPush}
          >
            Maybe Later
          </button>
        </div>
      </div>
    </div>
  );
}
