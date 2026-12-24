import { useEffect, useState } from 'react';
import { BellRing, Download, Share, X, Smartphone } from 'lucide-react';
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
  getDeferredInstallPrompt,
  clearDeferredInstallPrompt,
  onDeferredInstallPromptChange,
  type BeforeInstallPromptEvent,
} from '../../utils/portalPush';

const INSTALL_DISMISS_KEY = 'pms_portal_install_banner_dismissed';
const PUSH_DISMISS_KEY = 'pms_portal_push_banner_dismissed';
export const PUSH_OPT_OUT_KEY = 'pms_portal_push_opted_out';

export default function PortalInstallBanner() {
  const { data: vapidData } = useGetPortalPushVapidKeyQuery();
  const [subscribePush, { isLoading: enablingPush }] = useSubscribePortalPushMutation();

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    getDeferredInstallPrompt(),
  );
  const [installing, setInstalling] = useState(false);
  const [installDismissed, setInstallDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(INSTALL_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [pushDismissed, setPushDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PUSH_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [pushSubscribed, setPushSubscribed] = useState<boolean>(true); // default true until checked to avoid flash
  const [pushChecked, setPushChecked] = useState(false);

  const standalone = isStandalonePwa();
  const isIos = isIosDevice();
  const pushSupported = isPushSupported() && typeof window !== 'undefined' && window.isSecureContext;
  const permission = typeof Notification !== 'undefined' ? Notification.permission : 'denied';

  useEffect(() => {
    return onDeferredInstallPromptChange((evt) => {
      setDeferredPrompt(evt);
    });
  }, []);

  // Check existing subscription & auto-subscribe silently if permission is already granted
  useEffect(() => {
    if (!pushSupported) {
      setPushChecked(true);
      return;
    }
    let active = true;
    const optedOut = (() => {
      try {
        return localStorage.getItem(PUSH_OPT_OUT_KEY) === '1';
      } catch {
        return false;
      }
    })();

    (async () => {
      try {
        const existing = await getExistingPushSubscription();
        if (!active) return;

        if (existing) {
          setPushSubscribed(true);
          // Re-sync with server silently
          const json = existing.toJSON();
          if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
            subscribePush({
              endpoint: json.endpoint,
              keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
            }).catch(() => {});
          }
          return;
        }

        // If user already granted notification permission earlier and hasn't opted out,
        // auto-subscribe in the background so phone notifications stay ON automatically.
        if (permission === 'granted' && !optedOut && vapidData?.publicKey) {
          try {
            const sub = await subscribeBrowserPush(vapidData.publicKey);
            await subscribePush(sub).unwrap();
            if (active) setPushSubscribed(true);
            return;
          } catch {
            // Fall through to show banner if auto-subscribe fails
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
  }, [pushSupported, permission, vapidData?.publicKey, subscribePush]);

  // Step 1: Install App Banner (shown first if app is not installed yet)
  const showAndroidInstall = !standalone && !installDismissed && Boolean(deferredPrompt);
  const showIosInstall = !standalone && !installDismissed && !showAndroidInstall && isIos;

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
          clearDeferredInstallPrompt();
        }
      } finally {
        setInstalling(false);
      }
    };

    return (
      <div className="portal-install-banner" role="region" aria-label="Install Tenant Portal App">
        <div className="portal-install-left">
          <div className="portal-install-icon">
            <Smartphone size={18} />
          </div>
          <div className="portal-install-text">
            <div className="portal-install-title">Install Tenant Portal App</div>
            {showAndroidInstall ? (
              <div className="portal-install-sub">
                Add to your Home Screen for 1-tap access and instant phone notifications.
              </div>
            ) : (
              <div className="portal-install-sub">
                Tap <Share size={12} style={{ display: 'inline', verticalAlign: '-2px' }} /> <strong>Share</strong>, then tap <strong>Add to Home Screen</strong> to receive phone notifications.
              </div>
            )}
          </div>
        </div>

        <div className="portal-install-actions">
          {showAndroidInstall && (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              disabled={installing}
              onClick={handleInstall}
            >
              <Download size={13} />
              <span>{installing ? 'Installing…' : 'Install'}</span>
            </button>
          )}
          <button
            type="button"
            className="portal-install-close"
            onClick={handleDismissInstall}
            aria-label="Dismiss install banner"
            title="Dismiss"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    );
  }

  // Step 2: 1-Tap Enable Phone Notifications Banner
  // Shown once installed (or on Android browser when install banner is dismissed) if not yet subscribed.
  const canPromptPush =
    pushChecked &&
    pushSupported &&
    !pushSubscribed &&
    !pushDismissed &&
    permission !== 'denied' &&
    Boolean(vapidData?.enabled && vapidData?.publicKey) &&
    (!isIos || standalone);

  if (!canPromptPush) return null;

  const handleEnablePush = async () => {
    if (!vapidData?.publicKey) return;
    try {
      const sub = await subscribeBrowserPush(vapidData.publicKey);
      await subscribePush(sub).unwrap();
      try {
        localStorage.removeItem(PUSH_OPT_OUT_KEY);
      } catch {
        // ignore
      }
      setPushSubscribed(true);
      toast.success('Phone notifications enabled!');
    } catch (err: any) {
      toast.error(err?.message || err?.data?.errors?.[0]?.message || 'Failed to enable notifications');
    }
  };

  const handleDismissPush = () => {
    setPushDismissed(true);
    try {
      localStorage.setItem(PUSH_DISMISS_KEY, '1');
    } catch {
      // ignore
    }
  };

  return (
    <div className="portal-install-banner" role="region" aria-label="Enable Phone Notifications">
      <div className="portal-install-left">
        <div className="portal-install-icon">
          <BellRing size={18} />
        </div>
        <div className="portal-install-text">
          <div className="portal-install-title">Enable Phone Notifications</div>
          <div className="portal-install-sub">
            Get instant alerts on your phone screen for new invoices, maintenance updates, and announcements.
          </div>
        </div>
      </div>

      <div className="portal-install-actions">
        <button
          type="button"
          className="pms-act-btn pms-act-btn--primary"
          disabled={enablingPush}
          onClick={handleEnablePush}
        >
          <BellRing size={13} />
          <span>{enablingPush ? 'Enabling…' : 'Enable'}</span>
        </button>
        <button
          type="button"
          className="portal-install-close"
          onClick={handleDismissPush}
          aria-label="Dismiss notifications banner"
          title="Dismiss"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
