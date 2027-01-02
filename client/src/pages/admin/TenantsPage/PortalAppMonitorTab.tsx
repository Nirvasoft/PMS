import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import toast from 'react-hot-toast';
import {
  Smartphone,
  Wifi,
  BellRing,
  Clock,
  RefreshCw,
  Users,
  Monitor,
  Send,
  Layers,
  User,
  X,
  Loader2,
  ChevronDown,
  Search,
  Check,
} from 'lucide-react';
import {
  useGetAdminPortalAppMonitorQuery,
  useSendAdminPortalPushMutation,
} from '../../../store/api/portalApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import {
  SortHeaderButton,
  cycleSortState,
  getAriaSort,
  type SortState,
} from '../../../components/common/SortHeaderButton';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import '../BillingPage/BillingPage.css';

const PORTAL_APP_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'online', label: 'Online' },
      { value: 'offline', label: 'Offline' },
    ],
  },
  {
    key: 'app',
    label: 'Phone App',
    options: [
      { value: 'installed', label: 'Installed' },
      { value: 'not_installed', label: 'Not Installed' },
    ],
  },
  {
    key: 'push',
    label: 'Phone Noti',
    options: [
      { value: 'enabled', label: 'Enabled' },
      { value: 'off', label: 'Off' },
    ],
  },
];

type PortalMonitorSortField =
  | 'tenantName'
  | 'unitNumber'
  | 'status'
  | 'app'
  | 'push'
  | 'activeMinutes'
  | 'lastSeenAt';

function formatPlatform(platform: string): string {
  switch ((platform || '').toLowerCase()) {
    case 'android':
      return 'Android';
    case 'ios':
      return 'iPhone / iPad';
    case 'desktop':
      return 'Desktop';
    default:
      return 'Web';
  }
}

function formatMinutes(mins: number): string {
  if (!mins || mins <= 0) return '0 min';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function cleanDisplayLastName(name?: string | null): string {
  const trimmed = String(name || '').trim();
  const withoutCode = trimmed.replace(/^\d+\s+/, '').trim();
  return withoutCode || trimmed || 'Tenant';
}

export default function PortalAppMonitorTab() {
  const navigate = useNavigate();
  const propertyFilter = useSelectedPropertyFilter();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [appFilter, setAppFilter] = useState('');
  const [pushFilter, setPushFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<PortalMonitorSortField> | null>({
    field: 'lastSeenAt',
    order: 'desc',
  });

  const { data, isLoading, isFetching, refetch } = useGetAdminPortalAppMonitorQuery(
    propertyFilter ? { propertyId: propertyFilter } : undefined,
  );
  const [sendPush, { isLoading: sendingPush }] = useSendAdminPortalPushMutation();

  const [pushModalOpen, setPushModalOpen] = useState(false);
  const [pushTargetType, setPushTargetType] = useState<'all' | 'floor' | 'tenant'>('all');
  const [pushFloor, setPushFloor] = useState<string>('');
  const [pushSelectedUserIds, setPushSelectedUserIds] = useState<string[]>([]);
  const [pushTenantSearch, setPushTenantSearch] = useState('');
  const [pushTitle, setPushTitle] = useState('');
  const [pushBody, setPushBody] = useState('');

  const availableFloors = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of data?.items ?? []) {
      if (item.floorNumber !== null && item.floorNumber !== undefined) {
        map.set(item.floorNumber, (map.get(item.floorNumber) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([floor, count]) => ({ floor, count }))
      .sort((a, b) => a.floor - b.floor);
  }, [data?.items]);

  const selectableTenants = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ userId: string; name: string; unitNumber: string; pushEnabled: boolean }> = [];
    for (const item of data?.items ?? []) {
      if (!item.userId || seen.has(item.userId)) continue;
      seen.add(item.userId);
      list.push({
        userId: item.userId,
        name: cleanDisplayLastName(item.tenantName),
        unitNumber: item.unitNumber,
        pushEnabled: item.pushEnabled,
      });
    }
    const q = pushTenantSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (t) => t.name.toLowerCase().includes(q) || t.unitNumber.toLowerCase().includes(q),
    );
  }, [data?.items, pushTenantSearch]);

  const targetPreviewCount = useMemo(() => {
    const items = data?.items ?? [];
    if (pushTargetType === 'all') return items.length;
    if (pushTargetType === 'floor') {
      if (pushFloor === '') return 0;
      const fn = Number(pushFloor);
      return items.filter((i) => i.floorNumber === fn).length;
    }
    return pushSelectedUserIds.length;
  }, [data?.items, pushTargetType, pushFloor, pushSelectedUserIds]);

  const handleOpenPushModal = () => {
    setPushTargetType('all');
    setPushFloor(availableFloors[0] ? String(availableFloors[0].floor) : '');
    setPushSelectedUserIds([]);
    setPushTenantSearch('');
    setPushTitle('');
    setPushBody('');
    setPushModalOpen(true);
  };

  const togglePushTenant = (uid: string) => {
    setPushSelectedUserIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const handleSendPush = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pushTitle.trim()) {
      toast.error('Please enter a notification title');
      return;
    }
    if (!pushBody.trim()) {
      toast.error('Please enter a notification message');
      return;
    }
    if (pushTargetType === 'floor' && pushFloor === '') {
      toast.error('Please select a floor level');
      return;
    }
    if (pushTargetType === 'tenant' && pushSelectedUserIds.length === 0) {
      toast.error('Please select at least one tenant');
      return;
    }

    try {
      const res = await sendPush({
        targetType: pushTargetType,
        propertyId: propertyFilter || undefined,
        floorNumber: pushTargetType === 'floor' ? Number(pushFloor) : undefined,
        userIds: pushTargetType === 'tenant' ? pushSelectedUserIds : undefined,
        title: pushTitle.trim(),
        body: pushBody.trim(),
      }).unwrap();
      if (res.pushSentCount > 0) {
        toast.success(
          `Sent to ${res.targetCount} tenant${res.targetCount === 1 ? '' : 's'} (${res.pushSentCount} device${res.pushSentCount === 1 ? '' : 's'} notified)`,
        );
      } else if (res.lastPushError) {
        toast.error(`In-app sent, but phone push failed: ${res.lastPushError}`, { duration: 6000 });
      } else {
        toast.success(
          `In-app sent to ${res.targetCount} tenant${res.targetCount === 1 ? '' : 's'} (0 phones subscribed — tenant needs to enable notifications on phone)`,
          { duration: 5000 },
        );
      }
      setPushModalOpen(false);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to send notification');
    }
  };

  const summary = data?.summary ?? {
    totalPortalUsers: 0,
    installedCount: 0,
    onlineNowCount: 0,
    pushEnabledCount: 0,
    totalActiveMinutes: 0,
  };

  const handleToggleSort = (field: PortalMonitorSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const filteredItems = useMemo(() => {
    const raw = data?.items ?? [];
    const q = search.trim().toLowerCase();
    const list = raw.filter((item) => {
      if (statusFilter === 'online' && !item.isOnline) return false;
      if (statusFilter === 'offline' && item.isOnline) return false;
      if (appFilter === 'installed' && !item.isInstalled) return false;
      if (appFilter === 'not_installed' && item.isInstalled) return false;
      if (pushFilter === 'enabled' && !item.pushEnabled) return false;
      if (pushFilter === 'off' && item.pushEnabled) return false;
      if (q) {
        const hay = `${cleanDisplayLastName(item.tenantName)} ${item.unitNumber} ${item.platform}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!sortState) return list;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortState.field) {
        case 'tenantName':
          return cleanDisplayLastName(a.tenantName).localeCompare(cleanDisplayLastName(b.tenantName)) * dir;
        case 'unitNumber':
          return String(a.unitNumber || '').localeCompare(String(b.unitNumber || ''), undefined, { numeric: true }) * dir;
        case 'status':
          return (Number(a.isOnline) - Number(b.isOnline)) * dir;
        case 'app':
          return (Number(a.isInstalled) - Number(b.isInstalled)) * dir;
        case 'push':
          return (Number(a.pushEnabled) - Number(b.pushEnabled)) * dir;
        case 'activeMinutes':
          return (a.activeMinutes - b.activeMinutes) * dir;
        case 'lastSeenAt': {
          const ta = a.lastSeenAt ? new Date(a.lastSeenAt).getTime() : 0;
          const tb = b.lastSeenAt ? new Date(b.lastSeenAt).getTime() : 0;
          return (ta - tb) * dir;
        }
        default:
          return 0;
      }
    });
  }, [data?.items, search, statusFilter, appFilter, pushFilter, sortState]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* 4-Card Summary Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
          gap: 12,
        }}
      >
        <div
          style={{
            padding: '14px 16px',
            borderRadius: 12,
            background: 'var(--bg-card, #111c17)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Portal Enabled</span>
            <Users size={15} style={{ color: 'var(--accent, #10b981)' }} />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: 700 }}>{summary.totalPortalUsers}</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
            Active portal tenants
          </div>
        </div>

        <div
          style={{
            padding: '14px 16px',
            borderRadius: 12,
            background: 'var(--bg-card, #111c17)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Installed on Phone</span>
            <Smartphone size={15} style={{ color: '#10b981' }} />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#10b981' }}>
            {summary.installedCount}
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
            Home Screen PWA app
          </div>
        </div>

        <div
          style={{
            padding: '14px 16px',
            borderRadius: 12,
            background: 'var(--bg-card, #111c17)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Online Now</span>
            <Wifi size={15} style={{ color: '#34d399' }} />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#34d399' }}>
            {summary.onlineNowCount}
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
            Active in last 2 min
          </div>
        </div>

        <div
          style={{
            padding: '14px 16px',
            borderRadius: 12,
            background: 'var(--bg-card, #111c17)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Phone Notifications</span>
            <BellRing size={15} style={{ color: '#38bdf8' }} />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: 700, color: '#38bdf8' }}>
            {summary.pushEnabledCount}
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
            Total active: {formatMinutes(summary.totalActiveMinutes)}
          </div>
        </div>
      </div>

      {/* Standard PMS Toolbar: Search + Add Filter + Refresh */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput value={search} onChange={setSearch} placeholder="Search tenant or unit..." />
          <AddFilterBar
            fields={PORTAL_APP_FILTER_FIELDS}
            values={{ status: statusFilter, app: appFilter, push: pushFilter }}
            onChange={(key, value) => {
              if (key === 'status') setStatusFilter(value);
              else if (key === 'app') setAppFilter(value);
              else if (key === 'push') setPushFilter(value);
            }}
            onClearAll={() => {
              setStatusFilter('');
              setAppFilter('');
              setPushFilter('');
            }}
          />
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--primary"
            onClick={handleOpenPushModal}
            disabled={(data?.items?.length ?? 0) === 0}
          >
            <Send size={13} />
            <span>Send Push</span>
          </button>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            disabled={isFetching}
            onClick={() => refetch()}
          >
            <RefreshCw size={13} className={isFetching ? 'spin' : undefined} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Table with Column Sorting */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
            <thead>
              <tr>
                <th aria-sort={getAriaSort(sortState?.field === 'tenantName' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Tenant"
                    order={sortState?.field === 'tenantName' ? sortState.order : null}
                    onClick={() => handleToggleSort('tenantName')}
                    kind="text"
                    align="left"
                  />
                </th>
                <th aria-sort={getAriaSort(sortState?.field === 'unitNumber' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Unit"
                    order={sortState?.field === 'unitNumber' ? sortState.order : null}
                    onClick={() => handleToggleSort('unitNumber')}
                    kind="text"
                    align="left"
                  />
                </th>
                <th
                  className="text-center"
                  aria-sort={getAriaSort(sortState?.field === 'status' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Status"
                    order={sortState?.field === 'status' ? sortState.order : null}
                    onClick={() => handleToggleSort('status')}
                    kind="text"
                    align="center"
                  />
                </th>
                <th
                  className="text-center"
                  aria-sort={getAriaSort(sortState?.field === 'app' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Phone App"
                    order={sortState?.field === 'app' ? sortState.order : null}
                    onClick={() => handleToggleSort('app')}
                    kind="text"
                    align="center"
                  />
                </th>
                <th
                  className="text-center"
                  aria-sort={getAriaSort(sortState?.field === 'push' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Phone Noti"
                    order={sortState?.field === 'push' ? sortState.order : null}
                    onClick={() => handleToggleSort('push')}
                    kind="text"
                    align="center"
                  />
                </th>
                <th
                  className="text-right"
                  aria-sort={getAriaSort(sortState?.field === 'activeMinutes' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Active Time"
                    order={sortState?.field === 'activeMinutes' ? sortState.order : null}
                    onClick={() => handleToggleSort('activeMinutes')}
                    kind="number"
                    align="right"
                  />
                </th>
                <th aria-sort={getAriaSort(sortState?.field === 'lastSeenAt' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Last Seen"
                    order={sortState?.field === 'lastSeenAt' ? sortState.order : null}
                    onClick={() => handleToggleSort('lastSeenAt')}
                    kind="date"
                    align="left"
                  />
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={7} rows={5} />
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="billing-empty">
                    No matching Tenant Portal users found.
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => (
                  <tr
                    key={item.residentId}
                    style={item.tenantId ? { cursor: 'pointer' } : undefined}
                    onClick={() => item.tenantId && navigate(`/admin/tenants/${item.tenantId}`)}
                  >
                    <td>
                      <div className="cell-primary" style={{ fontWeight: 600 }}>
                        {cleanDisplayLastName(item.tenantName)}
                      </div>
                    </td>
                    <td>
                      <div className="cell-primary">{item.unitNumber || '—'}</div>
                    </td>
                    <td className="text-center">
                      {item.isOnline ? (
                        <span
                          className="inv-status inv-status--paid"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        >
                          <span
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: '#10b981',
                              boxShadow: '0 0 0 3px rgba(16, 185, 129, 0.25)',
                            }}
                          />
                          Online
                        </span>
                      ) : (
                        <span className="inv-status inv-status--draft">Offline</span>
                      )}
                    </td>
                    <td className="text-center">
                      {item.isInstalled ? (
                        <span
                          className="inv-status inv-status--paid"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <Smartphone size={11} />
                          Installed ({formatPlatform(item.platform)})
                        </span>
                      ) : (
                        <span
                          className="inv-status inv-status--issued"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <Monitor size={11} />
                          {item.lastSeenAt ? `Web (${formatPlatform(item.platform)})` : 'Not Installed'}
                        </span>
                      )}
                    </td>
                    <td className="text-center">
                      {item.pushEnabled ? (
                        <span className="inv-status inv-status--paid">
                          Enabled{item.pushDeviceCount > 1 ? ` (${item.pushDeviceCount})` : ''}
                        </span>
                      ) : (
                        <span className="inv-status inv-status--draft">Off</span>
                      )}
                    </td>
                    <td className="text-right">
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                        <Clock size={12} style={{ color: 'var(--text-muted)' }} />
                        <span>{formatMinutes(item.activeMinutes)}</span>
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                        {item.sessionCount} {item.sessionCount === 1 ? 'session' : 'sessions'}
                      </div>
                    </td>
                    <td>
                      {item.isOnline ? (
                        <span style={{ color: '#10b981', fontWeight: 600, fontSize: '0.82rem' }}>
                          Active now
                        </span>
                      ) : item.lastSeenAt ? (
                        <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                          {formatDistanceToNow(new Date(item.lastSeenAt), { addSuffix: true })}
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Never</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* Send Push Notification Modal (All / By Floor / Single Tenant) */}
      {pushModalOpen &&
        createPortal(
          <div className="modal-overlay" onClick={() => !sendingPush && setPushModalOpen(false)}>
            <div
              className="modal-box"
              style={{
                maxWidth: 500,
                width: '94vw',
                padding: 0,
                overflow: 'hidden',
                borderRadius: 16,
                display: 'flex',
                flexDirection: 'column',
                maxHeight: '90vh',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                style={{
                  padding: '16px 20px',
                  borderBottom: '1px solid var(--border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      background: 'rgba(16, 185, 129, 0.14)',
                      color: '#10b981',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <BellRing size={18} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 700 }}>Send Push Notification</h3>
                    <p style={{ margin: '2px 0 0', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                      Send instant phone alert &amp; portal notice to tenants
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={sendingPush}
                  onClick={() => setPushModalOpen(false)}
                  aria-label="Close"
                  style={{
                    background: 'transparent',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    width: 30,
                    height: 30,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                  }}
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleSendPush} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                <div style={{ padding: '16px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {/* Target Audience Segmented Picker */}
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: 7 }}>
                      Target Audience
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                      {[
                        { key: 'all' as const, label: 'All Tenants', icon: <Users size={14} /> },
                        { key: 'floor' as const, label: 'By Floor', icon: <Layers size={14} /> },
                        { key: 'tenant' as const, label: 'Select Tenants', icon: <User size={14} /> },
                      ].map((opt) => {
                        const active = pushTargetType === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => setPushTargetType(opt.key)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 6,
                              padding: '9px 8px',
                              borderRadius: 10,
                              border: `1px solid ${active ? 'rgba(16, 185, 129, 0.55)' : 'var(--border)'}`,
                              background: active ? 'rgba(16, 185, 129, 0.14)' : 'rgba(255,255,255,0.02)',
                              color: active ? '#10b981' : 'var(--text-secondary)',
                              fontSize: '0.78rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            {opt.icon}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Floor Selector */}
                  {pushTargetType === 'floor' && (
                    <div>
                      <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: 6 }}>
                        Floor Level *
                      </label>
                      <div style={{ position: 'relative' }}>
                        <select
                          value={pushFloor}
                          onChange={(e) => setPushFloor(e.target.value)}
                          style={{
                            width: '100%',
                            height: 40,
                            padding: '0 36px 0 12px',
                            borderRadius: 10,
                            border: '1px solid var(--border)',
                            background: 'var(--bg-input, #0f1c17)',
                            color: 'var(--text-primary)',
                            fontSize: '0.86rem',
                            outline: 'none',
                            appearance: 'none',
                            WebkitAppearance: 'none',
                            cursor: 'pointer',
                          }}
                        >
                          {availableFloors.length === 0 ? (
                            <option value="">No floors available</option>
                          ) : (
                            availableFloors.map((f) => (
                              <option key={f.floor} value={String(f.floor)}>
                                {f.floor === 0 ? 'Ground Floor (0)' : f.floor < 0 ? `Basement ${Math.abs(f.floor)}` : `Floor ${f.floor}`} ({f.count} {f.count === 1 ? 'tenant' : 'tenants'})
                              </option>
                            ))
                          )}
                        </select>
                        <ChevronDown
                          size={16}
                          style={{
                            position: 'absolute',
                            right: 12,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: 'var(--text-muted)',
                            pointerEvents: 'none',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Multi-Tenant Selector with Search */}
                  {pushTargetType === 'tenant' && (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                        <label style={{ fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)' }}>
                          Select Tenants ({pushSelectedUserIds.length} selected) *
                        </label>
                        <div style={{ display: 'inline-flex', gap: 8 }}>
                          <button
                            type="button"
                            onClick={() => setPushSelectedUserIds(selectableTenants.map((t) => t.userId))}
                            style={{ background: 'none', border: 'none', color: '#10b981', fontSize: '0.74rem', fontWeight: 600, cursor: 'pointer', padding: 0 }}
                          >
                            Select All
                          </button>
                          {pushSelectedUserIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setPushSelectedUserIds([])}
                              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '0.74rem', fontWeight: 600, cursor: 'pointer', padding: 0 }}
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ position: 'relative', marginBottom: 8 }}>
                        <Search
                          size={14}
                          style={{
                            position: 'absolute',
                            left: 11,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: 'var(--text-muted)',
                            pointerEvents: 'none',
                          }}
                        />
                        <input
                          type="text"
                          value={pushTenantSearch}
                          onChange={(e) => setPushTenantSearch(e.target.value)}
                          placeholder="Search tenant name or unit…"
                          style={{
                            width: '100%',
                            height: 36,
                            padding: '0 12px 0 32px',
                            borderRadius: 9,
                            border: '1px solid var(--border)',
                            background: 'var(--bg-input, rgba(255,255,255,0.03))',
                            color: 'var(--text-primary)',
                            fontSize: '0.82rem',
                            outline: 'none',
                          }}
                        />
                      </div>
                      <div
                        style={{
                          maxHeight: 165,
                          overflowY: 'auto',
                          borderRadius: 10,
                          border: '1px solid var(--border)',
                          background: 'rgba(255,255,255,0.02)',
                          padding: 6,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        {selectableTenants.length === 0 ? (
                          <div style={{ padding: 14, textAlign: 'center', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            No matching portal tenants found
                          </div>
                        ) : (
                          selectableTenants.map((t) => {
                            const checked = pushSelectedUserIds.includes(t.userId);
                            return (
                              <button
                                key={t.userId}
                                type="button"
                                onClick={() => togglePushTenant(t.userId)}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 8,
                                  width: '100%',
                                  padding: '7px 10px',
                                  borderRadius: 8,
                                  border: `1px solid ${checked ? 'rgba(16, 185, 129, 0.45)' : 'transparent'}`,
                                  background: checked ? 'rgba(16, 185, 129, 0.12)' : 'transparent',
                                  color: 'var(--text-primary)',
                                  cursor: 'pointer',
                                  textAlign: 'left',
                                }}
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                  <span
                                    style={{
                                      width: 16,
                                      height: 16,
                                      borderRadius: 4,
                                      border: `1px solid ${checked ? '#10b981' : 'var(--border)'}`,
                                      background: checked ? '#10b981' : 'transparent',
                                      color: '#ffffff',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      flexShrink: 0,
                                    }}
                                  >
                                    {checked && <Check size={11} strokeWidth={3} />}
                                  </span>
                                  <span style={{ fontSize: '0.82rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {t.name}
                                  </span>
                                  <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', flexShrink: 0 }}>
                                    Unit {t.unitNumber}
                                  </span>
                                </span>
                                {t.pushEnabled && (
                                  <span style={{ fontSize: '0.68rem', fontWeight: 600, color: '#10b981', flexShrink: 0 }}>
                                    Push On
                                  </span>
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}

                  {/* Title */}
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: 6 }}>
                      Title *
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={pushTitle}
                      onChange={(e) => setPushTitle(e.target.value)}
                      placeholder="e.g., Building Notice / ရေပိုက်ပြင်ဆင်မှု အသိပေးချက်"
                      style={{
                        width: '100%',
                        height: 40,
                        padding: '0 12px',
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        background: 'var(--bg-input, rgba(255,255,255,0.03))',
                        color: 'var(--text-primary)',
                        fontSize: '0.86rem',
                        outline: 'none',
                      }}
                    />
                  </div>

                  {/* Message */}
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-muted)', marginBottom: 6 }}>
                      Message *
                    </label>
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={pushBody}
                      onChange={(e) => setPushBody(e.target.value)}
                      placeholder="Write the notification message to send to tenant phones…"
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        background: 'var(--bg-input, rgba(255,255,255,0.03))',
                        color: 'var(--text-primary)',
                        fontSize: '0.86rem',
                        fontFamily: 'inherit',
                        resize: 'vertical',
                        outline: 'none',
                      }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      <span>
                        Will notify <strong style={{ color: '#10b981' }}>{targetPreviewCount}</strong> portal {targetPreviewCount === 1 ? 'tenant' : 'tenants'}
                      </span>
                      <span>{pushBody.length}/500</span>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    padding: '12px 20px',
                    borderTop: '1px solid var(--border)',
                    display: 'flex',
                    justifyContent: 'flex-end',
                    gap: 8,
                    flexShrink: 0,
                  }}
                >
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline"
                    disabled={sendingPush}
                    onClick={() => setPushModalOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="pms-act-btn pms-act-btn--primary"
                    disabled={sendingPush || targetPreviewCount === 0}
                  >
                    {sendingPush ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                    <span>{sendingPush ? 'Sending…' : 'Send Notification'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
