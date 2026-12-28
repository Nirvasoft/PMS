import { useState, useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Building2, MoreVertical, Sun, Moon, Languages, ChevronDown } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '../store';
import { toggleTheme } from '../store/slices/themeSlice';
import { useLanguage } from '../i18n/LanguageProvider';
import type { SupportedLang } from '../i18n/dictionary';

const AUTH_LANG_OPTIONS: { code: SupportedLang; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'my', label: 'မြန်မာ (Myanmar)' },
  { code: 'th', label: 'ไทย (Thai)' },
];

function AuthOptionsMenu() {
  const dispatch = useAppDispatch();
  const mode = useAppSelector((s) => s.theme.mode);
  const { lang, setLang } = useLanguage();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={menuRef} className="auth-menu-wrapper">
      <button
        type="button"
        className={`auth-menu-trigger${open ? ' open' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        title="Options"
        aria-label="Options"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <MoreVertical size={20} />
      </button>

      {open && (
        <div className="auth-menu-dropdown" role="menu">
          {/* Light / Dark Mode toggle — standard 1-tap row matching UserAvatarMenu */}
          <button
            type="button"
            className="auth-menu-item"
            role="menuitem"
            onClick={() => dispatch(toggleTheme())}
          >
            <span className="auth-menu-select-icon" aria-hidden="true">
              {mode === 'dark' ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}
            </span>
            <span>{mode === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
          </button>

          {/* Language select row */}
          <div className="auth-menu-select-row" data-no-translate="true">
            <span className="auth-menu-select-icon" aria-hidden="true">
              <Languages size={18} strokeWidth={1.75} />
            </span>
            <div className="auth-menu-select-wrap">
              <select
                className="auth-menu-select"
                value={lang}
                aria-label="Language"
                onChange={(e) => {
                  setLang(e.target.value as SupportedLang);
                  setOpen(false);
                }}
              >
                {AUTH_LANG_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={15} className="auth-menu-select-chevron" aria-hidden="true" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface AuthLayoutProps {
  title?: string;
  subtitle?: string;
  disableBrandLink?: boolean;
  children: ReactNode;
}

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '2.17.0';

export default function AuthLayout({ title, subtitle, disableBrandLink = false, children }: AuthLayoutProps) {
  return (
    <div className="auth-page auth-page--login">
      <header className="auth-topbar">
        {disableBrandLink ? (
          <div className="auth-topbar-brand">
            <div className="auth-topbar-badge">
              <Building2 size={18} strokeWidth={1.9} />
            </div>
            <span className="auth-topbar-title">PMS</span>
          </div>
        ) : (
          <Link to="/login" className="auth-topbar-brand">
            <div className="auth-topbar-badge">
              <Building2 size={18} strokeWidth={1.9} />
            </div>
            <span className="auth-topbar-title">PMS</span>
          </Link>
        )}
        <AuthOptionsMenu />
      </header>

      <main className="auth-main">
        <div className="auth-card auth-card--login">
          {(title || subtitle) && (
            <div className="auth-header auth-header--login">
              {title && <h1>{title}</h1>}
              {subtitle && <p className="auth-subtitle">{subtitle}</p>}
            </div>
          )}
          {children}
        </div>
        <footer className="auth-version" data-no-translate="true">
          © {new Date().getFullYear()} · PMS {APP_VERSION}
        </footer>
      </main>
    </div>
  );
}
