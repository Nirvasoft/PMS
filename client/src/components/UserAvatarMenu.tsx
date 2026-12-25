import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Moon, Sun, Languages, ChevronDown, LogOut, PanelTop, PanelLeft } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '../store';
import { toggleTheme } from '../store/slices/themeSlice';
import { useLanguage } from '../i18n/LanguageProvider';
import type { SupportedLang } from '../i18n/dictionary';
import './UserAvatarMenu.css';

export type NavLayoutMode = 'sidebar' | 'horizontal';

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '2.17.0';

interface UserAvatarMenuProps {
  displayName: string;
  email?: string;
  avatarUrl?: string | null;
  canViewProfile?: boolean;
  profilePath?: string;
  navLayout?: NavLayoutMode;
  onChangeNavLayout?: (mode: NavLayoutMode) => void;
  onLogout: () => void;
}

const LANG_OPTIONS: { code: SupportedLang; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'my', label: 'မြန်မာ (Myanmar)' },
  { code: 'th', label: 'ไทย (Thai)' },
];

function getUserInitials(name?: string, email?: string): string {
  const cleaned = (name || '').trim();
  if (cleaned) {
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return cleaned.slice(0, 2).toUpperCase();
  }
  const emailPart = (email || '').split('@')[0].trim();
  if (emailPart) {
    return emailPart.slice(0, 2).toUpperCase();
  }
  return 'U';
}

export default function UserAvatarMenu({
  displayName,
  email,
  avatarUrl,
  canViewProfile = true,
  profilePath = '/settings/profile',
  navLayout,
  onChangeNavLayout,
  onLogout,
}: UserAvatarMenuProps) {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const mode = useAppSelector((s) => s.theme.mode);
  const { lang, setLang } = useLanguage();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const initials = getUserInitials(displayName, email);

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
    <div ref={menuRef} className="uam-root">
      <button
        type="button"
        className={`uam-trigger${open ? ' open' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        title={displayName || 'Account'}
        aria-label="Account menu"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt={displayName} className="uam-trigger-img" />
        ) : (
          <span className="uam-trigger-initials">{initials}</span>
        )}
      </button>

      {open && (
        <div className="uam-dropdown" role="menu">
          {/* Header */}
          <div className="uam-header">
            <div className="uam-header-name">{displayName}</div>
            {email && <div className="uam-header-email">{email}</div>}
          </div>

          <div className="uam-divider" />

          {/* Light / Dark Mode toggle */}
          <button
            type="button"
            className="uam-item"
            role="menuitem"
            onClick={() => dispatch(toggleTheme())}
          >
            <span className="uam-item-icon">
              {mode === 'dark' ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}
            </span>
            <span>{mode === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
          </button>

          {/* Navigation Layout 1-tap toggle (Sidebar / Horizontal — desktop only) */}
          {onChangeNavLayout && navLayout && (
            <button
              type="button"
              className="uam-item uam-item--nav-toggle"
              role="menuitem"
              onClick={() => {
                onChangeNavLayout(navLayout === 'horizontal' ? 'sidebar' : 'horizontal');
                setOpen(false);
              }}
            >
              <span className="uam-item-icon">
                {navLayout === 'horizontal' ? (
                  <PanelLeft size={18} strokeWidth={1.75} />
                ) : (
                  <PanelTop size={18} strokeWidth={1.75} />
                )}
              </span>
              <span>{navLayout === 'horizontal' ? 'Sidebar Menu' : 'Horizontal Menu'}</span>
            </button>
          )}

          {/* Language select row */}
          <div className="uam-select-row" data-no-translate="true">
            <span className="uam-item-icon">
              <Languages size={18} strokeWidth={1.75} />
            </span>
            <div className="uam-select-wrap">
              <select
                className="uam-select"
                value={lang}
                aria-label="Language"
                onChange={(e) => setLang(e.target.value as SupportedLang)}
              >
                {LANG_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={15} className="uam-select-chevron" aria-hidden="true" />
            </div>
          </div>

          {/* User Settings */}
          {canViewProfile && (
            <button
              type="button"
              className="uam-item"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                navigate(profilePath);
              }}
            >
              <span className="uam-item-icon">
                <User size={18} strokeWidth={1.75} />
              </span>
              <span>User Settings</span>
            </button>
          )}

          {/* Sign Out */}
          <button
            type="button"
            className="uam-item uam-item--danger"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
          >
            <span className="uam-item-icon">
              <LogOut size={18} strokeWidth={1.75} />
            </span>
            <span>Sign Out</span>
          </button>

          <div className="uam-divider uam-divider--footer" />

          <div className="uam-version" data-no-translate="true">
            © {new Date().getFullYear()} · PMS {APP_VERSION}
          </div>
        </div>
      )}
    </div>
  );
}
