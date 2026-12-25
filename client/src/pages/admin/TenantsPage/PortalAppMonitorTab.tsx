import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import {
  Smartphone,
  Wifi,
  BellRing,
  Clock,
  RefreshCw,
  Users,
  Monitor,
} from 'lucide-react';
import { useGetAdminPortalAppMonitorQuery } from '../../../store/api/portalApi';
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
  const [sortState, setSortState] = useState<SortState<PortalMonitorSortField>>({
    field: 'lastSeenAt',
    order: 'desc',
  });

  const { data, isLoading, isFetching, refetch } = useGetAdminPortalAppMonitorQuery(
    propertyFilter ? { propertyId: propertyFilter } : undefined,
    { pollingInterval: 30_000 },
  );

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
    </div>
  );
}
