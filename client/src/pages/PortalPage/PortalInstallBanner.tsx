import { useEffect, useState } from 'react';
import { Download, Share, X, Smartphone } from 'lucide-react';
import {
  isIosDevice,
  isStandalonePwa,
  getDeferredInstallPrompt,
  clearDeferredInstallPrompt,
  onDeferredInstallPromptChange,
  type BeforeInstallPromptEvent,
} from '../../utils/portalPush';

const DISMISS_KEY = 'pms_portal_install_banner_dismissed';

export default function PortalInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    getDeferredInstallPrompt(),
  );
  const [installing, setInstalling] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  const standalone = isStandalonePwa();
  const isIos = isIosDevice();

  useEffect(() => {
    return onDeferredInstallPromptChange((evt) => {
      setDeferredPrompt(evt);
    });
  }, []);

  if (standalone || dismissed) return null;

  const showAndroidPrompt = Boolean(deferredPrompt);
  const showIosGuide = !showAndroidPrompt && isIos;

  if (!showAndroidPrompt && !showIosGuide) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage quota errors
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
          {showAndroidPrompt ? (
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
        {showAndroidPrompt && (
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
          onClick={handleDismiss}
          aria-label="Dismiss install banner"
          title="Dismiss"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
