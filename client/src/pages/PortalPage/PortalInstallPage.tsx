import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Building2,
  CheckCircle2,
  Download,
  ExternalLink,
  MoreVertical,
  Share,
  Smartphone,
} from 'lucide-react';
import {
  clearDeferredInstallPrompt,
  getDeferredInstallPrompt,
  isIosDevice,
  isStandalonePwa,
  onDeferredInstallPromptChange,
  type BeforeInstallPromptEvent,
} from '../../utils/portalPush';
import '../../styles/portal.css';
import {
  PORTAL_PREFILL_CODE_KEY,
  PORTAL_PREFILL_EMAIL_KEY,
} from '../../utils/portalPrefillKeys';

export { PORTAL_PREFILL_CODE_KEY, PORTAL_PREFILL_EMAIL_KEY };

export default function PortalInstallPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    getDeferredInstallPrompt(),
  );
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState(false);

  const codeParam = (searchParams.get('code') || '').trim().toUpperCase();
  const emailParam = (searchParams.get('email') || '').trim().toLowerCase();
  const isIos = isIosDevice();
  const standalone = isStandalonePwa();

  // Persist invite prefill params so opening the installed App icon auto-fills Login
  useEffect(() => {
    try {
      if (codeParam) localStorage.setItem(PORTAL_PREFILL_CODE_KEY, codeParam);
      if (emailParam) localStorage.setItem(PORTAL_PREFILL_EMAIL_KEY, emailParam);
    } catch {
      // ignore storage errors
    }
  }, [codeParam, emailParam]);

  // If user is already inside the installed PWA app, go straight to Portal / Login
  useEffect(() => {
    if (standalone) {
      navigate('/portal', { replace: true });
    }
  }, [standalone, navigate]);

  useEffect(() => {
    const unsub = onDeferredInstallPromptChange((evt) => {
      setDeferredPrompt(evt);
    });
    const onInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      unsub();
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        clearDeferredInstallPrompt();
        setInstalled(true);
      }
    } finally {
      setInstalling(false);
    }
  };

  const loginHref = (() => {
    const qs = new URLSearchParams();
    qs.set('portal', '1');
    if (codeParam) qs.set('code', codeParam);
    if (emailParam) qs.set('email', emailParam);
    return `/login?${qs.toString()}`;
  })();

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 18px',
        background: 'radial-gradient(circle at top, rgba(16, 185, 129, 0.16), #080f0d 62%)',
        color: '#f1f5f9',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 410,
          borderRadius: 22,
          padding: '32px 24px 24px',
          background: '#0f1c17',
          border: '1px solid rgba(16, 185, 129, 0.24)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
          textAlign: 'center',
        }}
      >
        {/* App Icon */}
        <div
          style={{
            width: 72,
            height: 72,
            borderRadius: 20,
            margin: '0 auto 18px',
            background: 'linear-gradient(135deg, #10b981, #059669)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#ffffff',
            boxShadow: '0 12px 28px rgba(16, 185, 129, 0.32)',
          }}
        >
          <Building2 size={36} strokeWidth={2} />
        </div>

        <h1 style={{ margin: '0 0 8px', fontSize: '1.42rem', fontWeight: 800, letterSpacing: '-0.02em' }}>
          {installed ? 'App Installed!' : 'Tenant Portal App'}
        </h1>

        <p style={{ margin: '0 0 22px', fontSize: '0.88rem', lineHeight: 1.55, color: '#94a3b8' }}>
          {installed
            ? 'Open the Tenant Portal icon on your phone Home Screen to sign in and enable phone notifications.'
            : 'Install Tenant Portal directly onto your phone for 1-tap access to invoices, payment slips, and alerts.'}
        </p>

        {installed ? (
          <div
            style={{
              padding: '16px',
              borderRadius: 14,
              background: 'rgba(16, 185, 129, 0.12)',
              border: '1px solid rgba(16, 185, 129, 0.35)',
              color: '#34d399',
              fontSize: '0.88rem',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              marginBottom: 18,
            }}
          >
            <CheckCircle2 size={18} />
            <span>Ready on your Home Screen</span>
          </div>
        ) : deferredPrompt ? (
          <button
            type="button"
            disabled={installing}
            onClick={handleInstall}
            style={{
              width: '100%',
              height: 52,
              borderRadius: 14,
              border: 'none',
              background: 'linear-gradient(135deg, #10b981, #059669)',
              color: '#ffffff',
              fontSize: '1rem',
              fontWeight: 700,
              cursor: installing ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              boxShadow: '0 12px 26px rgba(16, 185, 129, 0.3)',
              marginBottom: 16,
            }}
          >
            <Download size={19} />
            <span>{installing ? 'Installing…' : 'Install Tenant Portal App'}</span>
          </button>
        ) : isIos ? (
          <div
            style={{
              textAlign: 'left',
              padding: '14px 16px',
              borderRadius: 14,
              background: 'rgba(255, 255, 255, 0.04)',
              border: '1px solid rgba(148, 163, 184, 0.18)',
              fontSize: '0.85rem',
              lineHeight: 1.65,
              color: '#e2e8f0',
              marginBottom: 16,
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 6, color: '#34d399', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Smartphone size={15} /> Install on iPhone / iPad
            </div>
            <div>
              <strong>1.</strong> Tap <Share size={13} style={{ display: 'inline', verticalAlign: '-2px' }} /> <strong>Share</strong> at the bottom of Safari
            </div>
            <div>
              <strong>2.</strong> Tap <strong>Add to Home Screen</strong> → <strong>Add</strong>
            </div>
          </div>
        ) : (
          <div
            style={{
              textAlign: 'left',
              padding: '14px 16px',
              borderRadius: 14,
              background: 'rgba(255, 255, 255, 0.04)',
              border: '1px solid rgba(148, 163, 184, 0.18)',
              fontSize: '0.85rem',
              lineHeight: 1.65,
              color: '#e2e8f0',
              marginBottom: 16,
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 6, color: '#34d399', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Smartphone size={15} /> Install on Android
            </div>
            <div>
              <strong>1.</strong> Tap <MoreVertical size={13} style={{ display: 'inline', verticalAlign: '-2px' }} /> menu at top-right of Chrome
            </div>
            <div>
              <strong>2.</strong> Tap <strong>Add to Home screen</strong> → <strong>Install</strong>
            </div>
          </div>
        )}

        {(emailParam || codeParam) && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid rgba(148, 163, 184, 0.14)',
              fontSize: '0.78rem',
              color: '#94a3b8',
              marginBottom: 16,
            }}
          >
            Account ready: <strong style={{ color: '#e2e8f0' }}>{emailParam || codeParam}</strong>
          </div>
        )}

        <button
          type="button"
          onClick={() => navigate(loginHref)}
          style={{
            background: 'transparent',
            border: 'none',
            color: '#94a3b8',
            fontSize: '0.82rem',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '6px 10px',
          }}
        >
          <span>Already installed? Sign In</span>
          <ExternalLink size={13} />
        </button>
      </div>
    </div>
  );
}
