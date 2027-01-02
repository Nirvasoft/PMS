import { useMemo } from 'react';
import { useGetTenantsQuery, type TenantListItem } from '../../store/api/tenantsApi';
import { tenantToBrowserItem, type TenantBrowserItem } from '../../components/common/TenantBrowser';

export function useReportTenantMaps(activeProperty: string) {
  const { data } = useGetTenantsQuery({
    propertyId: activeProperty || undefined,
    page: 1,
    limit: 5000,
  });
  return useMemo(() => {
    const byId = new Map<string, TenantListItem>();
    const byCode = new Map<string, TenantListItem>();
    for (const t of data?.data || []) {
      byId.set(t.id, t);
      const code = (t.code || t.firstName || '').trim().toLowerCase();
      if (code && !byCode.has(code)) byCode.set(code, t);
    }
    return { byId, byCode };
  }, [data?.data]);
}

export function buildReportTenantItems(
  items: Array<{ id: string; firstName?: string | null; lastName?: string | null }>,
  byId: Map<string, TenantListItem>,
): TenantBrowserItem[] {
  return items.map((t) => {
    const full = byId.get(t.id);
    if (full) return tenantToBrowserItem(full);
    return {
      id: t.id,
      tenantCode: (t.firstName || '').trim() || null,
      name: (t.lastName || t.firstName || '—').trim(),
      mobile: null,
      idNumber: null,
    };
  });
}

export function buildCurrencyOptions(
  currencyRates: Array<{ currency?: string; isBaseCurrency?: boolean }>,
  baseCurrencyCode: string,
): Array<{ code: string; isBase: boolean }> {
  const map = new Map<string, boolean>();
  for (const r of currencyRates) {
    if (!r.currency) continue;
    map.set(r.currency, Boolean(map.get(r.currency) || r.isBaseCurrency));
  }
  if (map.size === 0) {
    map.set(baseCurrencyCode, true);
  }
  return Array.from(map.entries())
    .sort((a, b) => (b[1] ? 1 : 0) - (a[1] ? 1 : 0) || a[0].localeCompare(b[0]))
    .map(([code, isBase]) => ({ code, isBase }));
}

export const LEASE_STATUS_OPTIONS = [
  { value: 'active', label: 'ACTIVE' },
  { value: 'draft', label: 'DRAFT' },
  { value: 'pending_approval', label: 'PENDING APPROVAL' },
  { value: 'approved', label: 'APPROVED' },
  { value: 'expired', label: 'EXPIRED' },
  { value: 'terminated', label: 'TERMINATED' },
  { value: 'renewed', label: 'RENEWED' },
  { value: 'cancelled', label: 'CANCELLED' },
];

export const UNIT_STATUS_OPTIONS = [
  { value: 'occupied', label: 'OCCUPIED' },
  { value: 'available', label: 'AVAILABLE' },
  { value: 'reserved', label: 'RESERVED' },
  { value: 'maintenance', label: 'MAINTENANCE' },
  { value: 'not_for_rent', label: 'NOT FOR RENT' },
];

export const AVAILABILITY_WINDOW_OPTIONS = [
  {
    id: 'available_now',
    label: 'Available Now',
    sublabel: 'Vacant / available rooms ready now (0 days)',
  },
  {
    id: '7',
    label: '≤ 7 Days',
    sublabel: 'Available now or active lease expiring within 7 days',
  },
  {
    id: '15',
    label: '≤ 15 Days',
    sublabel: 'Available now or active lease expiring within 15 days',
  },
  {
    id: '30',
    label: '≤ 30 Days',
    sublabel: 'Available now or active lease expiring within 30 days',
  },
  {
    id: '60',
    label: '≤ 60 Days',
    sublabel: 'Available now or active lease expiring within 60 days',
  },
  {
    id: '90',
    label: '≤ 90 Days',
    sublabel: 'Available now or active lease expiring within 90 days',
  },
];

