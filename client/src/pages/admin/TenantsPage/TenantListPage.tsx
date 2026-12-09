import { useState, useEffect } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import {
  useGetTenantsQuery, useDeleteTenantMutation,
  type TenantListItem,
} from '../../../store/api/tenantsApi';
import {
  Plus,
  Users,
  X,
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
import { FilterButton } from '../../../components/common/FilterButton';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import KycRequirementsPage from './KycRequirementsPage';
import MergeTenantPage from './MergeTenantPage';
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

export default function TenantListPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const urlSearch = searchParams.get('search') || '';
  const urlTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'tenants' | 'kyc' | 'merge'>(
    urlTab === 'kyc' || urlTab === 'merge' ? urlTab : 'tenants',
  );
  const [showKycForm, setShowKycForm] = useState(false);
  const confirmDialog = useConfirm();
  const { isV6PushActive: isV6Active } = useV6IntegrationStatus();
  const propertyId = useSelectedPropertyFilter(); // '' when "All Properties", else active property id
  const [search, setSearch]           = useState(urlSearch);
  useEffect(() => {
    if (urlTab === 'kyc' || urlTab === 'merge') {
      setActiveTab(urlTab);
    }
  }, [urlTab]);
  useEffect(() => {
    if (urlSearch) {
      setActiveTab('tenants');
      setSearch(urlSearch);
    }
  }, [urlSearch]);
  const [showFilters, setShowFilters] = useState(false);
  const [tenantType, setTenantType]   = useState('');
  const [kycStatus, setKycStatus]     = useState('');
  const [showBlacklisted, setShowBlacklisted] = useState<boolean | undefined>(undefined);
  const [page, setPage]               = useState(1);
  const [pageSize, setPageSize]       = useState(10);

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
  const activeFilterCount = [Boolean(tenantType), Boolean(kycStatus), showBlacklisted !== undefined].filter(Boolean).length;
  const hasActiveFilters = activeFilterCount > 0;
  const hasFilters = !!(search.trim() || hasActiveFilters);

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
        <div className="page-actions">
          {activeTab === 'tenants' && (
            <PermissionGuard permission="tenants.create">
              <button className="btn-primary" onClick={() => navigate('/admin/tenants/new')}>
                <Plus size={14} /> New
              </button>
            </PermissionGuard>
          )}
          {activeTab === 'kyc' && (
            <PermissionGuard permission="tenants.kyc">
              <button
                type="button"
                className="btn-primary"
                onClick={() => setShowKycForm((prev) => !prev)}
              >
                <Plus size={14} /> New
              </button>
            </PermissionGuard>
          )}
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
      </div>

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

        <FilterButton
          active={showFilters}
          count={activeFilterCount}
          onClick={() => setShowFilters(!showFilters)}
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

      {showFilters && (
        <div className="filter-bar">
          <div className="filter-tabs">
            {[['', 'All'], ['individual', 'Individual'], ['company', 'Company']].map(([val, label]) => (
              <button key={val} className={tenantType === val ? 'active' : ''}
                onClick={() => { setTenantType(val); setPage(1); }}>
                {val === 'individual' ? <User size={12} /> : val === 'company' ? <Building2 size={12} /> : null}
                {label}
              </button>
            ))}
          </div>

          <select className="filter-select" value={kycStatus} onChange={(e) => { setKycStatus(e.target.value); setPage(1); }}>
            <option value="">All KYC Statuses</option>
            {Object.entries(KYC_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>

          <button
            className={`filter-btn-bl ${showBlacklisted === true ? 'active' : ''}`}
            onClick={() => { setShowBlacklisted(showBlacklisted === true ? undefined : true); setPage(1); }}
          >
            <ShieldOff size={13} /> Blacklisted
          </button>

          <button className="btn-ghost" onClick={resetFilters}>
            <X size={14} /> Reset
          </button>
        </div>
      )}

      {/* Table */}
      <div className="tenant-table-wrap">
        <TableScrollWrapper className="tenant-table-scroll">
          <div className="tenant-table-inner">
            <div className="tenant-table-header">
              <span>Photo</span>
              {isCompanyTab
                ? <span style={{ gridColumn: 'span 2' }}>Company</span>
                : <><span>Code</span><span>Tenant</span></>
              }
              <span>Type</span>
              <span>KYC Status</span><span>Lease</span><span></span>
            </div>

            {isLoading ? (
              <TableSkeleton columns={6} rows={6} showHeader={false} style={{ border: 'none', borderRadius: 0 }} />
            ) : tenants.length === 0 ? (
              <div className="table-empty"><Users size={40} /><p>No tenants found{hasFilters ? ' — try clearing filters' : ''}</p></div>
            ) : (
              tenants.map((tenant) => (
                <TenantRow
                  key={tenant.id}
                  tenant={tenant}
                  isCompanyTab={isCompanyTab}
                  onDelete={(e) => handleDelete(tenant, e)}
                />
              ))
            )}
          </div>
        </TableScrollWrapper>

        {/* Pagination Toolbar */}
        {meta && meta.total >= 10 && (
          <div className="tenant-pagination billing-pagination">
            <div className="pagination-left">
              <div className="page-size-selector">
                <label htmlFor="tenant-page-size">Rows per page:</label>
                <select
                  id="tenant-page-size"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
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
function TenantRow({ tenant, isCompanyTab, onDelete }: {
  tenant: TenantListItem;
  isCompanyTab: boolean;
  onDelete: (e: React.MouseEvent) => void;
}) {
  const kycColor  = KYC_COLORS[tenant.kycStatus] || '#95a5a6';
  const isCompany = tenant.tenantType === 'company' || tenant.tenantType === 'corporate';

  return (
    <div className={`tenant-row ${tenant.isBlacklisted ? 'blacklisted' : ''}`}>

      {/* Avatar — own grid column */}
      <div className="tenant-avatar" style={{ background: tenant.isBlacklisted ? 'rgba(231,76,60,0.15)' : 'rgba(108,92,231,0.15)' }}>
        {tenant.avatarUrl
          ? <img src={tenant.avatarUrl} alt="" />
          : <span>{tenant.displayName.charAt(0).toUpperCase()}</span>
        }
      </div>

      {/* Code — or full Company cell when company tab */}
      {(() => {
        const codeVal = isCompanyTab ? tenant.displayName : (isCompany ? '—' : tenant.firstName || '—');
        const isDash  = codeVal === '—';
        return (
          <div
            className={`tenant-display-name${isDash ? ' cell-dash' : ''}`}
            style={isCompanyTab ? { gridColumn: 'span 2' } : {}}
            title={!isDash ? codeVal : undefined}
          >
            {isDash ? (
              <span className="tenant-code-text">{codeVal}</span>
            ) : (
              <Link to={`/admin/tenants/${tenant.id}`} className="user-name-link tenant-code-text">
                {codeVal}
              </Link>
            )}
            {tenant.isBlacklisted && <span className="bl-badge"><ShieldOff size={10} /> Blacklisted</span>}
          </div>
        );
      })()}

      {/* Name — hidden on company tab; shows company displayName for company tenants */}
      {!isCompanyTab && (() => {
        const nameVal = isCompany ? tenant.displayName : (tenant.lastName || '—');
        const isDash  = nameVal === '—';
        return (
          <div
            className={`tenant-name-value${isDash ? ' cell-dash' : ''}`}
            title={!isDash ? nameVal : undefined}
          >
            {nameVal}
          </div>
        );
      })()}

      {/* Type */}
      <div>
        <span className={`type-badge ${tenant.tenantType === 'corporate' ? 'company' : tenant.tenantType}`}>
          {isCompany ? <Building2 size={10} /> : <User size={10} />}
          {isCompany ? 'company' : 'individual'}
        </span>
      </div>

      {/* KYC */}
      <div>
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

      {/* Active Leases */}
      <div className="tenant-active-leases">{tenant.activeLeases}</div>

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
