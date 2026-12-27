import { useEffect, useState } from 'react';

const STORAGE_KEY = 'pms_portal_selected_unit_id';
const EVENT_NAME = 'pms-portal-unit-changed';

export function getSelectedPortalUnitId(): string | undefined {
  try {
    const val = sessionStorage.getItem(STORAGE_KEY);
    return val && val.trim() ? val.trim() : undefined;
  } catch {
    return undefined;
  }
}

export function setSelectedPortalUnitId(unitId: string | undefined): void {
  try {
    if (!unitId || !unitId.trim()) {
      sessionStorage.removeItem(STORAGE_KEY);
    } else {
      sessionStorage.setItem(STORAGE_KEY, unitId.trim());
    }
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(EVENT_NAME));
}

export function useSelectedPortalUnitId(): string | undefined {
  const [unitId, setUnitId] = useState<string | undefined>(() => getSelectedPortalUnitId());

  useEffect(() => {
    const sync = () => setUnitId(getSelectedPortalUnitId());
    sync();
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return unitId;
}
