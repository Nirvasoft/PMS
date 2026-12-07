import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, Moon, Sun, Languages, ChevronDown, LogOut, PanelTop, PanelLeft, Shield, Bell, Inbox } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '../store';
import { isAdminRole } from '../utils/permissions';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { toggleTheme } from '../store/slices/themeSlice';
import { useLanguage } from '../i18n/LanguageProvider';
import type { SupportedLang } from '../i18n/dictionary';
import './UserAvatarMenu.css';

export type NavLayoutMode = 'sidebar' | 'horizontal';

interface UserAvatarMenuProps {
  displayName: string;
  email?: string;
  avatarUrl?: string | null;
  canViewProfile?: boolean;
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
  navLayout,
  onChangeNavLayout,
  onLogout,
}: UserAvatarMenuProps) {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const mode = useAppSelector((s) => s.theme.mode);
  const { lang, setLang } = useLanguage();
  const permissions = useAppSelector((s) => s.auth.user?.permissions ?? []);
  const roles = useAppSelector((s) => s.auth.user?.roles ?? []);
  const flags = useFeatureFlags();
  const isAdmin = isAdminRole(roles);
  const can = (perm: string) => isAdmin || permissions.includes(perm);
  const [open, setOpen] = useState(false);

  // Personal links (moved here from the Horizontal menu's old Administration › Settings / Workflows)
  const personalLinks = [
    { to: '/tasks', label: 'My Tasks', icon: Inbox, visible: Boolean(flags.workflowEnabled) && can('workflows-tasks.read') },
    { to: '/settings/security', label: 'Security', icon: Shield, visible: can('settings-security.read') },
    { to: '/settings/notifications', label: 'Notification Prefs', icon: Bell, visible: can('settings-notifications.read') },
  ].filter((l) => l.visible);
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

          {/* Navigation Layout select row (Sidebar / Horizontal) */}
          {onChangeNavLayout && navLayout && (
            <div className="uam-select-row">
              <span className="uam-item-icon">
                {navLayout === 'horizontal' ? (
                  <PanelTop size={18} strokeWidth={1.75} />
                ) : (
                  <PanelLeft size={18} strokeWidth={1.75} />
                )}
              </span>
              <div className="uam-select-wrap">
                <select
                  className="uam-select"
                  value={navLayout}
                  aria-label="Menu Layout"
                  onChange={(e) => {
                    onChangeNavLayout(e.target.value as NavLayoutMode);
                    setOpen(false);
                  }}
                >
                  <option value="sidebar">Sidebar Menu</option>
                  <option value="horizontal">Horizontal Menu</option>
                </select>
                <ChevronDown size={15} className="uam-select-chevron" aria-hidden="true" />
              </div>
            </div>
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
                navigate('/settings/profile');
              }}
            >
              <span className="uam-item-icon">
                <User size={18} strokeWidth={1.75} />
              </span>
              <span>User Settings</span>
            </button>
          )}

          {personalLinks.map(({ to, label, icon: Icon }) => (
            <button
              key={to}
              type="button"
              className="uam-item"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                navigate(to);
              }}
            >
              <span className="uam-item-icon">
                <Icon size={18} strokeWidth={1.75} />
              </span>
              <span>{label}</span>
            </button>
          ))}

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
        </div>
      )}
    </div>
  );
}
