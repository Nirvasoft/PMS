import { useState, useEffect } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import {
  useGetTenantsQuery, useDeleteTenantMutation,
  type TenantListItem,
} from '../../../store/api/tenantsApi';
import {
  Users,
  Building2,
  User,
  Shield,
  ShieldOff,
  ShieldCheck,
  Trash2,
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
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import KycRequirementsPage from './KycRequirementsPage';
import MergeTenantPage from './MergeTenantPage';
import PortalAppMonitorTab from './PortalAppMonitorTab';
import './TenantListPage.css';

const KYC_COLORS: Record<string, string> = {
  pending:   '#95a5a6',
  in_review: '#f39c12',
  verified:  '#2ecc71',
  rejected:  '#e74c3c',
  expired:   '#9b59b6',
};

const KYC_LABELS: Record<string, string> = {
  pending:   'Pending',
  in_review: 'In Review',
  verified:  'Verified',
  rejected:  'Rejected',
  expired:   'Expired',
};

type TenantColKey = 'code' | 'tenant' | 'type' | 'kyc' | 'lease';

const TENANT_COLUMNS: TableColumnDef[] = [
  { key: 'code', label: 'Code' },
  { key: 'tenant', label: 'Tenant', required: true },
  { key: 'type', label: 'Type' },
  { key: 'kyc', label: 'KYC Status' },
  { key: 'lease', label: 'Lease' },
];

const TENANT_COL_WIDTHS: Record<TenantColKey, string> = {
  code: 'minmax(110px, 1.1fr)',
  tenant: 'minmax(160px, 2fr)',
  type: 'minmax(100px, 1fr)',
  kyc: 'minmax(110px, 1fr)',
  lease: 'minmax(64px, 0.6fr)',
};

const TENANT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'tenantType',
    label: 'Type',
    options: [
      { value: 'individual', label: 'Individual' },
      { value: 'company', label: 'Company' },
    ],
  },
  {
    key: 'kycStatus',
    label: 'KYC Status',
    options: Object.entries(KYC_LABELS).map(([value, label]) => ({ value, label })),
  },
  {
    key: 'blacklisted',
    label: 'Blacklist',
    options: [{ value: 'true', label: 'Blacklisted' }],
  },
];

export default function TenantListPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const urlSearch = searchParams.get('search') || '';
  const urlTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'tenants' | 'kyc' | 'merge' | 'portal-app'>(
    urlTab === 'kyc' || urlTab === 'merge' || urlTab === 'portal-app' ? urlTab : 'tenants',
  );
  const [showKycForm, setShowKycForm] = useState(false);
  const confirmDialog = useConfirm();
  const { isV6PushActive: isV6Active } = useV6IntegrationStatus();
  const propertyId = useSelectedPropertyFilter(); // '' when "All Properties", else active property id
  const [search, setSearch]           = useState(urlSearch);
  useEffect(() => {
    if (urlTab === 'kyc' || urlTab === 'merge' || urlTab === 'portal-app') {
      setActiveTab(urlTab);
    }
  }, [urlTab]);
  useEffect(() => {
    if (urlSearch) {
      setActiveTab('tenants');
      setSearch(urlSearch);
    }
  }, [urlSearch]);
  const [tenantType, setTenantType]   = useState('');
  const [kycStatus, setKycStatus]     = useState('');
  const [showBlacklisted, setShowBlacklisted] = useState<boolean | undefined>(undefined);
  const [sortState, setSortState]     = useState<SortState<'code' | 'tenant' | 'lease'> | null>(null);
  const [page, setPage]               = useState(1);
  const pageSize = 25;

  const handleToggleSort = (field: 'code' | 'tenant' | 'lease') => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  useEffect(() => {
    if (tenantType === 'company' && sortState?.field === 'code') {
      setSortState(null);
    }
  }, [tenantType, sortState?.field]);

  // Reset to page 1 whenever filters, active property, or page size change
  useEffect(() => { setPage(1); }, [propertyId, pageSize, search, tenantType, kycStatus, showBlacklisted]);

  const { data, isLoading } = useGetTenantsQuery({
    search: search.trim() || undefined,
    tenantType: tenantType || undefined,
    kycStatus: kycStatus || undefined,
    isBlacklisted: showBlacklisted,
    propertyId: propertyId || undefined,
    page,
    limit: pageSize,
    ...(sortState ? { sort: sortState.field, order: sortState.order } : {}),
  });

  const [deleteTenant] = useDeleteTenantMutation();

  // Separate queries to get real total counts per KYC status (not just the current page)
  const { data: verifiedData }  = useGetTenantsQuery({ kycStatus: 'verified',  propertyId: propertyId || undefined, limit: 1 });
  const { data: inReviewData }  = useGetTenantsQuery({ kycStatus: 'in_review', propertyId: propertyId || undefined, limit: 1 });
  const { data: pendingData }   = useGetTenantsQuery({ kycStatus: 'pending',   propertyId: propertyId || undefined, limit: 1 });
  const { data: rejectedData }  = useGetTenantsQuery({ kycStatus: 'rejected',  propertyId: propertyId || undefined, limit: 1 });
  const kycCounts = {
    verified:  verifiedData?.meta?.total  ?? 0,
    in_review: inReviewData?.meta?.total  ?? 0,
    pending:   pendingData?.meta?.total   ?? 0,
    rejected:  rejectedData?.meta?.total  ?? 0,
  };

  const tenants = data?.data || [];
  const meta = data?.meta;
  const hasFilters = !!(search.trim() || tenantType || kycStatus || showBlacklisted !== undefined);

  const handleDelete = async (t: TenantListItem, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!(await confirmDialog(`Delete tenant "${t.displayName}"? This cannot be undone.`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteTenant(t.id).unwrap();
      toast.success('Tenant deleted');
    } catch {
      toast.error('Cannot delete — tenant may have active leases');
    }
  };

  const resetFilters = () => {
    setTenantType(''); setKycStatus(''); setShowBlacklisted(undefined); setPage(1);
  };

  const isCompanyTab = tenantType === 'company';

  // Table Settings (per-user column visibility & order)
  const tableSettings = useTableSettings('tenants.list', TENANT_COLUMNS);
  const visibleCols = tableSettings.visibleKeys.filter(
    (k) => !(isCompanyTab && k === 'code'),
  ) as TenantColKey[];
  const gridTemplateColumns = [
    ...visibleCols.map((k) =>
      k === 'tenant' && isCompanyTab ? 'minmax(270px, 3.1fr)' : TENANT_COL_WIDTHS[k],
    ),
    '44px',
  ].join(' ');
  const primaryCol: TenantColKey | null =
    visibleCols.find((k) => k === 'code' || k === 'tenant') ?? null;

  return (
    <div className="tenant-list-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg"><Users size={22} /></div>
          <div>
            <h1>Tenants</h1>
            <p>{meta ? `${meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}</p>
          </div>
        </div>
        <div className="page-actions pms-action-bar">
          {activeTab === 'tenants' && (
            <PermissionGuard permission="tenants.create">
              <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => navigate('/admin/tenants/new')}>
                New
              </button>
            </PermissionGuard>
          )}
          {activeTab === 'kyc' && (
            <PermissionGuard permission="tenants.kyc">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => setShowKycForm((prev) => !prev)}
              >
                New
              </button>
            </PermissionGuard>
          )}
          {activeTab === 'tenants' && <TableSettingsButton settings={tableSettings} />}
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
            title="Close and return to Dashboard"
          >
            Close
          </button>
        </div>
      </div>

      {/* Tabs (User Management Style) */}
      <div className="tabs">
        <button
          type="button"
          className={`tab ${activeTab === 'tenants' ? 'active' : ''}`}
          onClick={() => { setActiveTab('tenants'); setShowKycForm(false); }}
        >
          Tenants
        </button>
        <button
          type="button"
          className={`tab ${activeTab === 'kyc' ? 'active' : ''}`}
          onClick={() => setActiveTab('kyc')}
        >
          KYC Requirements
        </button>
        <PermissionGuard permission="tenants.update">
          <button
            type="button"
            className={`tab ${activeTab === 'merge' ? 'active' : ''}`}
            onClick={() => { setActiveTab('merge'); setShowKycForm(false); }}
          >
            Merge
          </button>
        </PermissionGuard>
        <button
          type="button"
          className={`tab ${activeTab === 'portal-app' ? 'active' : ''}`}
          onClick={() => { setActiveTab('portal-app'); setShowKycForm(false); }}
        >
          Portal App
        </button>
      </div>

      {activeTab === 'portal-app' && <PortalAppMonitorTab />}

      {activeTab === 'kyc' && (
        <KycRequirementsPage
          embedded
          showCreateForm={showKycForm}
          onShowCreateFormChange={setShowKycForm}
        />
      )}

      {activeTab === 'merge' && (
        <MergeTenantPage
          embedded
          onCancel={() => setActiveTab('tenants')}
        />
      )}

      {activeTab === 'tenants' && (
        <>
          {/* V6 ERP active notification banner */}
      {isV6Active && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px',
          borderRadius: 8, background: 'rgba(59, 130, 246, 0.08)',
          border: '1px solid rgba(59, 130, 246, 0.25)', marginBottom: 14,
          fontSize: 13, color: 'var(--text-secondary)'
        }}>
          <span style={{ fontSize: 16 }}>🔗</span>
          <span>
            <strong style={{ color: 'var(--text-primary)' }}>V6 ERP Integration Active:</strong> New and updated tenants are automatically synced to V6 ERP.
          </span>
        </div>
      )}

      {/* Search, Filters & Inline KYC Quick Chips */}
      <div className="tenant-filters">
        <SearchInput
          value={search}
          onChange={(val) => { setSearch(val); setPage(1); }}
        />

        <AddFilterBar
          fields={TENANT_FILTER_FIELDS}
          values={{
            tenantType,
            kycStatus,
            blacklisted: showBlacklisted === true ? 'true' : '',
          }}
          onChange={(key, value) => {
            if (key === 'tenantType') setTenantType(value);
            else if (key === 'kycStatus') setKycStatus(value);
            else if (key === 'blacklisted') setShowBlacklisted(value === 'true' ? true : undefined);
            setPage(1);
          }}
          onClearAll={resetFilters}
        />

        <div className="tenant-kyc-chips">
          <button
            type="button"
            className={`tenant-kyc-chip tenant-kyc-chip--verified${kycStatus === 'verified' ? ' active' : ''}`}
            onClick={() => { setKycStatus(kycStatus === 'verified' ? '' : 'verified'); setPage(1); }}
          >
            <ShieldCheck size={13} /> {kycCounts.verified} Verified
          </button>
          {kycCounts.in_review > 0 && (
            <button
              type="button"
              className={`tenant-kyc-chip tenant-kyc-chip--in-review${kycStatus === 'in_review' ? ' active' : ''}`}
              onClick={() => { setKycStatus(kycStatus === 'in_review' ? '' : 'in_review'); setPage(1); }}
            >
              <Shield size={13} /> {kycCounts.in_review} In Review
            </button>
          )}
          {kycCounts.pending > 0 && (
            <button
              type="button"
              className={`tenant-kyc-chip tenant-kyc-chip--pending${kycStatus === 'pending' ? ' active' : ''}`}
              onClick={() => { setKycStatus(kycStatus === 'pending' ? '' : 'pending'); setPage(1); }}
            >
              <Shield size={13} /> {kycCounts.pending} Pending
            </button>
          )}
          {kycCounts.rejected > 0 && (
            <button
              type="button"
              className={`tenant-kyc-chip tenant-kyc-chip--rejected${kycStatus === 'rejected' ? ' active' : ''}`}
              onClick={() => { setKycStatus(kycStatus === 'rejected' ? '' : 'rejected'); setPage(1); }}
            >
              <ShieldOff size={13} /> {kycCounts.rejected} Rejected
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="tenant-table-wrap">
        <TableScrollWrapper className="tenant-table-scroll">
          <div className="tenant-table-inner">
            <div className="tenant-table-header" style={{ gridTemplateColumns }}>
              {visibleCols.map((col) => {
                if (col === 'type') return <span key={col}>Type</span>;
                if (col === 'kyc') return <span key={col}>KYC Status</span>;
                const order = sortState?.field === col ? sortState.order : null;
                const label = col === 'code' ? 'Code' : col === 'lease' ? 'Lease' : isCompanyTab ? 'Company' : 'Tenant';
                return (
                  <span key={col} aria-sort={getAriaSort(order)}>
                    <SortHeaderButton
                      label={label}
                      order={order}
                      onClick={() => handleToggleSort(col)}
                      kind={col === 'lease' ? 'number' : 'text'}
                    />
                  </span>
                );
              })}
              <span></span>
            </div>

            {isLoading ? (
              <TableSkeleton columns={Math.max(visibleCols.length, 1)} rows={6} showHeader={false} style={{ border: 'none', borderRadius: 0 }} />
            ) : tenants.length === 0 ? (
              <div className="table-empty"><Users size={40} /><p>No tenants found{hasFilters ? ' — try clearing filters' : ''}</p></div>
            ) : (
              tenants.map((tenant) => (
                <TenantRow
                  key={tenant.id}
                  tenant={tenant}
                  isCompanyTab={isCompanyTab}
                  columns={visibleCols}
                  primaryCol={primaryCol}
                  gridTemplateColumns={gridTemplateColumns}
                  onDelete={(e) => handleDelete(tenant, e)}
                />
              ))
            )}
          </div>
        </TableScrollWrapper>

        {/* Pagination Toolbar */}
        {meta && meta.total > 25 && (
          <div className="tenant-pagination billing-pagination">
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
                Page {page} of {meta.totalPages}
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

// ── Tenant Row ────────────────────────────────
function TenantRow({ tenant, isCompanyTab, columns, primaryCol, gridTemplateColumns, onDelete }: {
  tenant: TenantListItem;
  isCompanyTab: boolean;
  columns: TenantColKey[];
  primaryCol: TenantColKey | null;
  gridTemplateColumns: string;
  onDelete: (e: React.MouseEvent) => void;
}) {
  const kycColor  = KYC_COLORS[tenant.kycStatus] || '#95a5a6';
  const isCompany = tenant.tenantType === 'company' || tenant.tenantType === 'corporate';

  // Identity cell (Code / Tenant). The first visible identity column links to the
  // detail page and carries the Blacklisted badge, so hiding Code never loses them.
  const renderIdentity = (col: 'code' | 'tenant') => {
    const value = col === 'code'
      ? (isCompany ? '—' : tenant.firstName || '—')
      : (isCompanyTab || isCompany ? tenant.displayName : (tenant.lastName || '—'));
    const isDash = value === '—';
    const isPrimary = primaryCol === col;
    const className = col === 'code' || isPrimary ? 'tenant-display-name' : 'tenant-name-value';
    return (
      <div key={col} className={`${className}${isDash ? ' cell-dash' : ''}`} title={!isDash ? value : undefined}>
        {isPrimary && !isDash ? (
          <Link to={`/admin/tenants/${tenant.id}`} className="user-name-link tenant-code-text">{value}</Link>
        ) : (
          <span className={col === 'code' ? 'tenant-code-text' : undefined}>{value}</span>
        )}
        {isPrimary && tenant.isBlacklisted && <span className="bl-badge"><ShieldOff size={10} /> Blacklisted</span>}
      </div>
    );
  };

  const renderCell = (col: TenantColKey) => {
    switch (col) {
      case 'code':
      case 'tenant':
        return renderIdentity(col);
      case 'type':
        return (
          <div key={col}>
            <span className={`type-badge ${tenant.tenantType === 'corporate' ? 'company' : tenant.tenantType}`}>
              {isCompany ? <Building2 size={10} /> : <User size={10} />}
              {isCompany ? 'company' : 'individual'}
            </span>
          </div>
        );
      case 'kyc':
        return (
          <div key={col}>
            <span className="kyc-badge" style={{ color: kycColor, background: kycColor + '18', borderColor: kycColor + '40', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {tenant.kycStatus === 'verified'
                ? <ShieldCheck size={11} />
                : tenant.kycStatus === 'rejected' || tenant.kycStatus === 'expired'
                  ? <ShieldOff size={11} />
                  : <Shield size={11} />
              }
              {KYC_LABELS[tenant.kycStatus] || tenant.kycStatus}
            </span>
          </div>
        );
      case 'lease':
        return <div key={col} className="tenant-active-leases">{tenant.activeLeases}</div>;
      default:
        return null;
    }
  };

  return (
    <div className={`tenant-row ${tenant.isBlacklisted ? 'blacklisted' : ''}`} style={{ gridTemplateColumns }}>
      {columns.map(renderCell)}

      {/* Actions */}
      <div className="row-actions" onClick={(e) => e.stopPropagation()}>
        <PermissionGuard permission="tenants.delete">
          <button
            className="btn-icon"
            title="Delete"
            style={{ color: 'var(--text-muted)' }}
            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = '#f87171'; (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)'; }}
            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
            onClick={onDelete}
          ><Trash2 size={13} /></button>
        </PermissionGuard>
      </div>
    </div>
  );
}