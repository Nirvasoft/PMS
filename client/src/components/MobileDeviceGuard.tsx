import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Building2, Monitor, Smartphone } from 'lucide-react';
import { useAppSelector } from '../store';
import { isPortalOnlyUser } from './RouteGuards';
import './MobileDeviceGuard.css';

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '2.17.0';

/** Mobile-friendly routes that remain accessible on phones (including auth & tenant portal) */
const MOBILE_EXEMPT_PATTERNS: RegExp[] = [
  /^\/$/,
  /^\/login(\/|$)/i,
  /^\/forgot-password(\/|$)/i,
  /^\/reset-password(\/|$)/i,
  /^\/accept-invite(\/|$)/i,
  /^\/verify-email(\/|$)/i,
  /^\/sso\/complete(\/|$)/i,
  /^\/mall\/navigate(\/|$)/i,
  /^\/shared\/documents(\/|$)/i,
  /^\/portal(\/|$)/i,
  /^\/admin\/facility\/assets\/[^/]+\/scan(\/|$)/i,
  /^\/admin\/security\/patrol\/scan(\/|$)/i,
];

/** Matches mobile phones only (intentionally excludes iPad & Android tablets) */
const PHONE_UA_REGEX =
  /iPhone|iPod|Android.*Mobile|Windows Phone|IEMobile|BlackBerry|Opera Mini|webOS/i;

function isExemptPath(pathname: string): boolean {
  return MOBILE_EXEMPT_PATTERNS.some((pattern) => pattern.test(pathname));
}

function detectPhoneView(): boolean {
  if (typeof window === 'undefined') return false;

  // 1. Viewport width under 768px (phone breakpoint — tablets >= 768px are allowed)
  if (window.innerWidth < 768) return true;

  // 2. Physical phone user-agent (also catches landscape phones whose width may exceed 768px)
  const ua = navigator.userAgent || '';
  if (PHONE_UA_REGEX.test(ua)) return true;

  // 3. Landscape phone with "Request Desktop Site" enabled: coarse touch pointer + short edge < 560px
  const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  if (isCoarsePointer && Math.min(window.innerWidth, window.innerHeight) < 560) {
    return true;
  }

  return false;
}

interface MobileDeviceGuardProps {
  children: ReactNode;
}

export default function MobileDeviceGuard({ children }: MobileDeviceGuardProps) {
  const { pathname } = useLocation();
  const { user, isLoading } = useAppSelector((s) => s.auth);
  const [isPhone, setIsPhone] = useState<boolean>(() => detectPhoneView());

  useEffect(() => {
    const handleCheck = () => {
      setIsPhone(detectPhoneView());
    };

    handleCheck();
    window.addEventListener('resize', handleCheck, { passive: true });
    window.addEventListener('orientationchange', handleCheck, { passive: true });
    return () => {
      window.removeEventListener('resize', handleCheck);
      window.removeEventListener('orientationchange', handleCheck);
    };
  }, []);

  const isTenantUser = Boolean(user && isPortalOnlyUser(user.roles ?? [], user.permissions ?? []));

  if (!isPhone || isExemptPath(pathname) || isLoading || isTenantUser) {
    return <>{children}</>;
  }

  return (
    <div className="auth-page auth-page--login mobile-block-page">
      <header className="auth-topbar">
        <div className="auth-topbar-brand">
          <div className="auth-topbar-badge">
            <Building2 size={18} strokeWidth={1.9} />
          </div>
          <span className="auth-topbar-title">PMS</span>
        </div>
      </header>

      <main className="auth-main mobile-block-main">
        <div className="mobile-block-card" role="alert">
          <div className="mobile-block-visual" aria-hidden="true">
            <div className="mobile-block-desktop-icon">
              <Monitor size={36} strokeWidth={1.6} />
            </div>
            <div className="mobile-block-phone-badge">
              <Smartphone size={15} strokeWidth={2} />
            </div>
          </div>

          <h1 className="mobile-block-title">Desktop or Tablet Required</h1>
          <p className="mobile-block-desc">
            PMS is designed for larger screens and is not available on mobile phones.
            Please open this page on a desktop, laptop, or tablet.
          </p>
        </div>

        <footer className="auth-version" data-no-translate="true">
          © {new Date().getFullYear()} · PMS {APP_VERSION}
        </footer>
      </main>
    </div>
  );
}
