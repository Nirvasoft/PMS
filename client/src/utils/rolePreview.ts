import { useEffect, useState } from 'react';

export const ROLE_PREVIEW_EVENT = 'pms-role-preview-changed';
const STORAGE_KEY = 'pms-superadmin-role-preview';

export interface RolePreviewState {
  roleId: string;
  roleName: string;
  permissions: string[];
}

export function getRolePreview(): RolePreviewState | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.roleId === 'string' &&
      typeof parsed.roleName === 'string' &&
      Array.isArray(parsed.permissions)
    ) {
      return {
        roleId: parsed.roleId,
        roleName: parsed.roleName,
        permissions: parsed.permissions.filter((p: unknown): p is string => typeof p === 'string'),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function setRolePreview(state: RolePreviewState | null): void {
  try {
    if (!state) {
      sessionStorage.removeItem(STORAGE_KEY);
    } else {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new Event(ROLE_PREVIEW_EVENT));
}

export function clearRolePreview(): void {
  setRolePreview(null);
}

export function useRolePreview(): RolePreviewState | null {
  const [preview, setPreview] = useState<RolePreviewState | null>(() => getRolePreview());

  useEffect(() => {
    const sync = () => setPreview(getRolePreview());
    sync();
    window.addEventListener(ROLE_PREVIEW_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(ROLE_PREVIEW_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return preview;
}
