import { useState, useEffect, useMemo } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { useGetLeasesQuery, useDeleteLeaseMutation } from '../../../store/api/leasesApi';
import { useGetFloorSetupsQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  ClipboardList,
  AlertTriangle,
  Trash2,
  Clock,
  CheckCircle,
  XCircle,
  PenLine,
  Archive,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import ImportLeadModal from './ImportLeadModal';
import LeaseTemplatesPage, { LEASE_TEMPLATE_COLUMNS } from './LeaseTemplatesPage';
import LeaseClausesPage, { LEASE_CLAUSE_COLUMNS } from './LeaseClausesPage';
import {
  formatFullAmount as formatRentDetail,
  formatCompactAmount as formatCompactRent,
} from '../../../utils/formatCurrency';
import './LeaseListPage.css';

type LeaseColKey = 'leaseNumber' | 'unit' | 'code' | 'tenant' | 'dates' | 'rent' | 'status';
const LEASE_COLUMNS: TableColumnDef[] = [
  { key: 'leaseNumber', label: 'Lease #', required: true },
  { key: 'unit', label: 'Unit' },
  { key: 'code', label: 'Code' },
  { key: 'tenant', label: 'Tenant' },
  { key: 'dates', label: 'Dates' },
  { key: 'rent', label: 'Rent' },
  { key: 'status', label: 'Status' },
];

const STATUS_META: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  draft:            { label: 'Draft',            color: '#95a5a6', icon: <PenLine size={11} /> },
  pending_approval: { label: 'Pending Approval', color: '#f39c12', icon: <Clock size={11} /> },
  approved:         { label: 'Approved',         color: '#3498db', icon: <CheckCircle size={11} /> },
  active:           { label: 'Active',           color: '#2ecc71', icon: <CheckCircle size={11} /> },
  expired:          { label: 'Expired',          color: '#9b59b6', icon: <Archive size={11} /> },
  terminated:       { label: 'Terminated',       color: '#e74c3c', icon: <XCircle size={11} /> },
  renewed:          { label: 'Renewed',          color: '#1abc9c', icon: <CheckCircle size={11} /> },
  cancelled:        { label: 'Cancelled',        color: '#7f8c8d', icon: <XCircle size={11} /> },
};

export default function LeaseListPage() {
  const navigate = useNavigate();
  const tableSettings = useTableSettings('leases.list', LEASE_COLUMNS);
  const templateTableSettings = useTableSettings('leases.templates', LEASE_TEMPLATE_COLUMNS);
  const clauseTableSettings = useTableSettings('leases.clauses', LEASE_CLAUSE_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as LeaseColKey[];
  const [searchParams] = useSearchParams();
  const urlSearch = searchParams.get('search') || '';
  const urlTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'leases' | 'templates' | 'clauses'>(
    urlTab === 'templates' || urlTab === 'clauses' ? urlTab : 'leases',
  );
  const [showTemplateForm, setShowTemplateForm] = useState(false);
  const [showClauseForm, setShowClauseForm] = useState(false);
  const confirmDialog = useConfirm();
  const [search, setSearch]           = useState(urlSearch);
  useEffect(() => {
    if (urlTab === 'templates' || urlTab === 'clauses') {
      setActiveTab(urlTab);
    }
  }, [urlTab]);
  useEffect(() => {
    if (urlSearch) {
      setActiveTab('leases');
      setSearch(urlSearch);
      setPage(1);
    }
  }, [urlSearch]);
  const [status, setStatus]           = useState('');
  const [floorNumber, setFloorNumber] = useState('');
  const [expiring, setExpiring]       = useState<number | undefined>(undefined);
  const [sortState, setSortState]     = useState<SortState<'leaseNumber' | 'unitNumber' | 'code' | 'tenant' | 'rentAmount'> | null>(null);
  const [page, setPage]               = useState(1);
  const pageSize = 25;

  const handleToggleSort = (field: 'leaseNumber' | 'unitNumber' | 'code' | 'tenant' | 'rentAmount') => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };
  const [showImportModal, setShowImportModal] = useState(false);
  const activePropertyFilter = useSelectedPropertyFilter();

  // Reset pagination and floor filter whenever the sidebar's Active Property changes.
  useEffect(() => {
    setPage(1);
    setFloorNumber('');
  }, [activePropertyFilter]);

  const { data: floorSetupsData } = useGetFloorSetupsQuery(
    activePropertyFilter ? { propertyId: activePropertyFilter } : undefined,
  );
  const floorOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of floorSetupsData?.data || []) {
      if (f.floorNumber == null) continue;
      if (!map.has(f.floorNumber)) {
        map.set(f.floorNumber, f.floorLabel?.trim() || `Floor ${f.floorNumber}`);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([num, label]) => ({ floorNumber: num, label }));
  }, [floorSetupsData?.data]);

  const { data, isLoading } = useGetLeasesQuery({
    search: search || undefined,
    status: status || undefined,
    floorNumber: floorNumber !== '' ? Number(floorNumber) : undefined,
    expiringWithinDays: expiring,
    propertyId: activePropertyFilter || undefined,
    page,
    limit: pageSize,
    ...(sortState ? { sort: sortState.field, order: sortState.order } : {}),
  });

  // Count expiring soon for alert banner
  const { data: expiringData } = useGetLeasesQuery({
    expiringWithinDays: 30,
    propertyId: activePropertyFilter || undefined,
    limit: 100,
  });
  const expiringCount = expiringData?.meta?.total ?? 0;
  const [deleteLease] = useDeleteLeaseMutation();

  const leaseFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'status',
      label: 'Status',
      options: Object.entries(STATUS_META).map(([value, m]) => ({ value, label: m.label })),
    },
    ...(floorOptions.length > 0
      ? [{
          key: 'floorNumber',
          label: 'Floor',
          options: floorOptions.map((f) => ({ value: String(f.floorNumber), label: f.label })),
        }]
      : []),
    {
      key: 'expiring',
      label: 'Expiring Within',
      options: [
        { value: '30', label: '30 days' },
        { value: '60', label: '60 days' },
        { value: '90', label: '90 days' },
      ],
    },
  ], [floorOptions]);

  const leases = data?.data || [];
  const meta   = data?.meta;
  const hasFilters = !!(search || status || floorNumber !== '' || expiring);

  return (
    <div className="lease-list-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg"><ClipboardList size={22} /></div>
          <div>
            <h1>Leases</h1>
            <p>{meta ? `${meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}</p>
          </div>
        </div>
        <div className="lease-header-actions pms-action-bar">
          {activeTab === 'leases' && (
            <>
              <PermissionGuard permission="leases.create">
                <button type="button" className="pms-act-btn pms-act-btn--accent-soft" onClick={() => setShowImportModal(true)}>
                  Import Lead
                </button>
              </PermissionGuard>
              <PermissionGuard permission="leases.create">
                <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => navigate('/admin/leases/new')}>
                  New
                </button>
              </PermissionGuard>
              <TableSettingsButton settings={tableSettings} />
            </>
          )}
          {activeTab === 'templates' && (
            <>
              <PermissionGuard permission="leases.update">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  onClick={() => setShowTemplateForm((prev) => !prev)}
                >
                  New
                </button>
              </PermissionGuard>
              <TableSettingsButton settings={templateTableSettings} />
            </>
          )}
          {activeTab === 'clauses' && (
            <>
              <PermissionGuard permission="leases.update">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  onClick={() => setShowClauseForm((prev) => !prev)}
                >
                  New
                </button>
              </PermissionGuard>
              <TableSettingsButton settings={clauseTableSettings} />
            </>
          )}
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
            Close
          </button>
        </div>
      </div>

      {/* Tabs (User Management Style) */}
      <div className="tabs">
        <button
          type="button"
          className={`tab ${activeTab === 'leases' ? 'active' : ''}`}
          onClick={() => { setActiveTab('leases'); setShowTemplateForm(false); setShowClauseForm(false); }}
        >
          Leases
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'templates' ? 'active' : ''}`}
          onClick={() => { setActiveTab('templates'); setShowClauseForm(false); }}
        >
          Templates
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'clauses' ? 'active' : ''}`}
          onClick={() => { setActiveTab('clauses'); setShowTemplateForm(false); }}
        >
          Clauses
        </button>
      </div>

      {/* Import Lead Modal */}
      {showImportModal && <ImportLeadModal onClose={() => setShowImportModal(false)} />}

      {activeTab === 'templates' && (
        <LeaseTemplatesPage
          embedded
          showCreateForm={showTemplateForm}
          onShowCreateFormChange={setShowTemplateForm}
          tableSettings={templateTableSettings}
        />
      )}

      {activeTab === 'clauses' && (
        <LeaseClausesPage
          embedded
          showCreateForm={showClauseForm}
          onShowCreateFormChange={setShowClauseForm}
          tableSettings={clauseTableSettings}
        />
      )}

      {activeTab === 'leases' && (
        <>
          {/* Expiry alert */}
      {expiringCount > 0 && (
        <div className="expiry-banner">
          <AlertTriangle size={15} />
          <span><strong>{expiringCount}</strong> lease{expiringCount > 1 ? 's' : ''} expiring within 30 days</span>
          <button onClick={() => { setExpiring(30); setStatus('active'); setPage(1); }}>View →</button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="lease-filters">
        <SearchInput
          value={search}
          onChange={(val) => { setSearch(val); setPage(1); }}
        />
        <AddFilterBar
          fields={leaseFilterFields}
          values={{
            status,
            floorNumber,
            expiring: expiring ? String(expiring) : '',
          }}
          onChange={(key, value) => {
            if (key === 'status') setStatus(value);
            else if (key === 'floorNumber') setFloorNumber(value);
            else if (key === 'expiring') setExpiring(value ? Number(value) : undefined);
            setPage(1);
          }}
          onClearAll={() => {
            setStatus('');
            setFloorNumber('');
            setExpiring(undefined);
            setPage(1);
          }}
        />
      </div>

      {/* Table */}
      <div className="lease-table-wrap">
        <TableScrollWrapper>
          <table className="lease-table billing-table">
            <thead>
              <tr>
                {visibleCols.map((col) => {
                  if (col === 'leaseNumber') {
                    return (
                      <th
                        key={col}
                        className="col-lease-num"
                        aria-sort={getAriaSort(sortState?.field === 'leaseNumber' ? sortState.order : null)}
                      >
                        <SortHeaderButton
                          label="Lease #"
                          order={sortState?.field === 'leaseNumber' ? sortState.order : null}
                          onClick={() => handleToggleSort('leaseNumber')}
                        />
                      </th>
                    );
                  }
                  if (col === 'unit') {
                    return (
                      <th
                        key={col}
                        className="col-unit"
                        aria-sort={getAriaSort(sortState?.field === 'unitNumber' ? sortState.order : null)}
                      >
                        <SortHeaderButton
                          label="Unit"
                          order={sortState?.field === 'unitNumber' ? sortState.order : null}
                          onClick={() => handleToggleSort('unitNumber')}
                        />
                      </th>
                    );
                  }
                  if (col === 'code') {
                    return (
                      <th
                        key={col}
                        className="col-code"
                        aria-sort={getAriaSort(sortState?.field === 'code' ? sortState.order : null)}
                      >
                        <SortHeaderButton
                          label="Code"
                          order={sortState?.field === 'code' ? sortState.order : null}
                          onClick={() => handleToggleSort('code')}
                        />
                      </th>
                    );
                  }
                  if (col === 'tenant') {
                    return (
                      <th
                        key={col}
                        className="col-tenant"
                        aria-sort={getAriaSort(sortState?.field === 'tenant' ? sortState.order : null)}
                      >
                        <SortHeaderButton
                          label="Tenant"
                          order={sortState?.field === 'tenant' ? sortState.order : null}
                          onClick={() => handleToggleSort('tenant')}
                        />
                      </th>
                    );
                  }
                  if (col === 'dates') return <th key={col} className="col-dates">Dates</th>;
                  if (col === 'rent') {
                    return (
                      <th
                        key={col}
                        className="col-rent text-right"
                        aria-sort={getAriaSort(sortState?.field === 'rentAmount' ? sortState.order : null)}
                      >
                        <SortHeaderButton
                          label="Rent"
                          order={sortState?.field === 'rentAmount' ? sortState.order : null}
                          onClick={() => handleToggleSort('rentAmount')}
                          kind="number"
                          align="right"
                        />
                      </th>
                    );
                  }
                  return <th key={col} className="col-status">Status</th>;
                })}
                <th className="col-action text-center"></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} rows={6} />
              ) : leases.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1}>
                    <div className="table-empty"><ClipboardList size={40} /><p>No leases found{hasFilters ? ' — try clearing filters' : ''}</p></div>
                  </td>
                </tr>
              ) : (
                leases.map((lease) => {
                  const s = STATUS_META[lease.status] || { label: lease.status, color: '#95a5a6', icon: null };
                  const expiring = lease.status === 'active' && lease.daysUntilExpiry <= 30;
                  const tenantCode = lease.tenant?.firstName || '—';
                  const tenantName = lease.tenant?.lastName || lease.tenant?.companyName || '—';

                  return (
                    <tr
                      key={lease.id}
                      className={expiring ? 'expiring' : ''}
                    >
                      {visibleCols.map((col) => {
                        if (col === 'leaseNumber') {
                          return (
                            <td key={col} className="col-lease-num">
                              <div className="lease-num">
                                <Link to={`/admin/leases/${lease.id}`} className="user-name-link">
                                  {lease.leaseNumber}
                                </Link>
                                {expiring && (
                                  <span className="exp-warn">
                                    <AlertTriangle size={10} /> {lease.daysUntilExpiry}d left
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        }
                        if (col === 'unit') {
                          return (
                            <td key={col} className="col-unit">
                              <div className="lease-tenant lu-number" title={lease.unit?.unitNumber || undefined}>
                                <span>{lease.unit?.unitNumber || '—'}</span>
                              </div>
                            </td>
                          );
                        }
                        if (col === 'code') {
                          return (
                            <td key={col} className="col-code">
                              <div className="lease-tenant" title={tenantCode !== '—' ? tenantCode : undefined}>
                                <span>{tenantCode}</span>
                              </div>
                            </td>
                          );
                        }
                        if (col === 'tenant') {
                          return (
                            <td key={col} className="col-tenant">
                              <div className="lease-tenant" title={tenantName !== '—' ? tenantName : undefined}>
                                <span>{tenantName}</span>
                              </div>
                            </td>
                          );
                        }
                        if (col === 'dates') {
                          return (
                            <td key={col} className="col-dates">
                              <div className="lease-dates">
                                <div className="lease-dates-stack">
                                  <span>{lease.startDate ? new Date(lease.startDate).toLocaleDateString() : '—'}</span>
                                  <span>{lease.endDate ? new Date(lease.endDate).toLocaleDateString() : '—'}</span>
                                </div>
                                {lease.leaseTermMonths ? (
                                  <span className="lease-term-middle">{lease.leaseTermMonths} mo</span>
                                ) : null}
                              </div>
                            </td>
                          );
                        }
                        if (col === 'rent') {
                          return (
                            <td key={col} className="col-rent text-right">
                              <div
                                className="lease-rent"
                                style={{ justifyContent: 'flex-end', cursor: 'help' }}
                                title={`${formatRentDetail(lease.rentAmount)} ${lease.currency || 'USD'}`}
                              >
                                <span className="rent-val">{formatCompactRent(lease.rentAmount)}</span>
                                <span className="rent-cur">{lease.currency || 'USD'}</span>
                              </div>
                            </td>
                          );
                        }
                        return (
                          <td key={col} className="col-status">
                            <span className="status-pill" style={{ color: s.color, background: s.color + '1a', borderColor: s.color + '40' }}>
                              {s.icon}{s.label}
                            </span>
                          </td>
                        );
                      })}
                      <td className="col-action text-center" onClick={(e) => e.stopPropagation()}>
                        {['draft', 'cancelled', 'expired', 'terminated'].includes(lease.status) && (
                          <PermissionGuard permission="leases.terminate">
                            <button
                              className="btn-icon"
                              title="Delete"
                              style={{ color: 'var(--text-muted)' }}
                              onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = '#f87171'; (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)'; }}
                              onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (!(await confirmDialog(`Delete lease ${lease.leaseNumber}?`, { danger: true, confirmText: 'Delete' }))) return;
                                try { await deleteLease(lease.id).unwrap(); toast.success('Deleted'); }
                                catch { toast.error('Cannot delete active lease'); }
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </PermissionGuard>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        {/* Pagination Toolbar */}
        {meta && meta.total > 25 && (
          <div className="lease-pagination billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
            </div>

            <div className="page-btns">
              <button
                disabled={page === 1}
                onClick={() => setPage(p => p - 1)}
                title="Previous page"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="page-num-display">
                Page {meta.page} of {Math.max(meta.totalPages, 1)}
              </span>
              <button
                disabled={page >= meta.totalPages}
                onClick={() => setPage(p => p + 1)}
                title="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
