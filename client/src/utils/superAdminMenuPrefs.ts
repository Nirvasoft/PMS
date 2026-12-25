import { useEffect, useState } from 'react';

export const SUPER_ADMIN_MENU_PREFS_EVENT = 'pms-superadmin-menu-prefs-changed';

/**
 * Core permissions that always remain enabled for Super Admin so they can
 * never accidentally hide Dashboard or Roles & Permissions and lock themselves out.
 */
export const SUPER_ADMIN_LOCKED_PERMS = new Set<string>([
  'dashboard.view',
  'roles.read',
  'roles.manage',
]);

function storageKeyFor(userId?: string): string {
  return `pms-superadmin-hidden-perms:${userId || 'default'}`;
}

export function getSuperAdminHiddenPerms(userId?: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKeyFor(userId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter(
        (c): c is string => typeof c === 'string' && !SUPER_ADMIN_LOCKED_PERMS.has(c),
      ),
    );
  } catch {
    return new Set();
  }
}

export function setSuperAdminHiddenPerms(hiddenCodes: string[], userId?: string): void {
  const clean = Array.from(
    new Set(hiddenCodes.filter((c) => typeof c === 'string' && !SUPER_ADMIN_LOCKED_PERMS.has(c))),
  );
  try {
    if (clean.length === 0) {
      localStorage.removeItem(storageKeyFor(userId));
    } else {
      localStorage.setItem(storageKeyFor(userId), JSON.stringify(clean));
    }
  } catch {
    // ignore storage quota errors
  }
  window.dispatchEvent(new Event(SUPER_ADMIN_MENU_PREFS_EVENT));
}

export function useSuperAdminHiddenPerms(userId?: string): Set<string> {
  const [hidden, setHidden] = useState<Set<string>>(() => getSuperAdminHiddenPerms(userId));

  useEffect(() => {
    const sync = () => setHidden(getSuperAdminHiddenPerms(userId));
    sync();
    window.addEventListener(SUPER_ADMIN_MENU_PREFS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(SUPER_ADMIN_MENU_PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [userId]);

  return hidden;
}
