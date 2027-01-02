import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import '../MaintenancePage/MaintenancePage.css';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetFacilityAssetsQuery, useCreateFacilityAssetMutation, useGetFacilityStatsQuery,
  useGetServiceDueAssetsQuery, useGetWarrantyExpiringAssetsQuery,
} from '../../../store/api/facilityApi';
import { useGetPropertiesQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  Plus,
  Box,
  Loader2,
  XCircle,
  Wrench,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Clock,
  Shield,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';

const ASSET_TYPES: Record<string, { label: string; icon: string }> = {
  hvac: { label: 'HVAC', icon: '❄️' },
  elevator: { label: 'Elevator', icon: '🛗' },
  generator: { label: 'Generator', icon: '⚡' },
  fire_system: { label: 'Fire System', icon: '🧯' },
  water_pump: { label: 'Water Pump', icon: '💧' },
  cctv: { label: 'CCTV', icon: '📹' },
  access_control: { label: 'Access Control', icon: '🔑' },
  lighting: { label: 'Lighting', icon: '💡' },
  other: { label: 'Other', icon: '🔧' },
};

const STATUS_MAP: Record<string, string> = {
  operational: 'completed',
  under_maintenance: 'in_progress',
  decommissioned: 'closed',
  fault: 'cancelled',
};

export default function AssetRegistryPage() {
  const navigate = useNavigate();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [filters, setFilters] = useState({
    propertyId: '', assetType: '', status: '', search: '',
    page: 1, limit: 25,
  });
  const selectedProperty = useSelectedPropertyFilter();

  // Reset pagination whenever the sidebar's Active Property changes.
  useEffect(() => { setFilters(f => ({ ...f, page: 1 })); }, [selectedProperty]);

  const { data: assetsData, isLoading } = useGetFacilityAssetsQuery({
    ...filters,
    propertyId: selectedProperty || undefined,
    assetType: filters.assetType || undefined,
    status: filters.status || undefined,
    search: filters.search || undefined,
  });
  const { data: statsData } = useGetFacilityStatsQuery({
    propertyId: selectedProperty || undefined,
  });
  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 200 });

  const assets = assetsData?.data || [];
  const meta = assetsData?.meta;
  const properties = propertiesData?.data || [];
  const stats = statsData?.data || {};

  const [showServiceDue, setShowServiceDue] = useState(false);
  const [showWarrantyExpiring, setShowWarrantyExpiring] = useState(false);

  const { data: serviceDueData } = useGetServiceDueAssetsQuery(
    { propertyId: selectedProperty || undefined },
    { skip: !showServiceDue },
  );
  const { data: warrantyExpData } = useGetWarrantyExpiringAssetsQuery(
    {},
    { skip: !showWarrantyExpiring },
  );
  const serviceDueAssets = serviceDueData?.data || [];
  const warrantyExpAssets = warrantyExpData?.data || [];

  const assetFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'assetType',
      label: 'Type',
      options: Object.entries(ASSET_TYPES).map(([k, v]) => ({ value: k, label: `${v.icon} ${v.label}` })),
    },
    {
      key: 'status',
      label: 'Status',
      options: [
        { value: 'operational', label: 'Operational' },
        { value: 'under_maintenance', label: 'Under Maintenance' },
        { value: 'fault', label: 'Fault' },
        { value: 'decommissioned', label: 'Decommissioned' },
      ],
    },
  ], []);

  return (
    <div className="maint-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg"><Box size={22} /></div>
          <div>
            <h1>Asset Registry</h1>
            <p>{meta?.total ?? assets.length} total</p>
          </div>
        </div>
        <div className="header-actions">
          <PermissionGuard permission="facility-assets.write">
            <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}><Plus size={14} /> New</button>
          </PermissionGuard>
        </div>
      </div>

      {/* Stats */}
      <div className="maint-stats-row">
        <div className="maint-stat-card blue">
          <div className="msc-icon"><Box size={18} /></div>
          <span className="msc-value">{stats.total || 0}</span>
          <span className="msc-label">Total Assets</span>
        </div>
        <div className="maint-stat-card green">
          <div className="msc-icon"><CheckCircle2 size={18} /></div>
          <span className="msc-value">{stats.operational || 0}</span>
          <span className="msc-label">Operational</span>
        </div>
        <div className="maint-stat-card red">
          <div className="msc-icon"><AlertTriangle size={18} /></div>
          <span className="msc-value">{stats.fault || 0}</span>
          <span className="msc-label">Fault</span>
        </div>
        <div className="maint-stat-card amber" style={{ cursor: 'pointer' }} onClick={() => setShowServiceDue(p => !p)}>
          <div className="msc-icon"><Wrench size={18} /></div>
          <span className="msc-value">{stats.serviceDue || 0}</span>
          <span className="msc-label">Service Due {showServiceDue ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</span>
        </div>
        <div className="maint-stat-card purple" style={{ cursor: 'pointer' }} onClick={() => setShowWarrantyExpiring(p => !p)}>
          <div className="msc-icon"><ShieldAlert size={18} /></div>
          <span className="msc-value">{stats.warrantyExpiring || 0}</span>
          <span className="msc-label">Warranty Expiring {showWarrantyExpiring ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</span>
        </div>
      </div>

      {/* Service Due Alerts */}
      {showServiceDue && (
        <div className="asset-alert-widget">
          <div className="asset-alert-header amber">
            <Wrench size={14} /> Assets Needing Service
          </div>
          {serviceDueAssets.length === 0 ? (
            <div className="asset-alert-empty">No assets currently due for service</div>
          ) : (
            <div className="asset-alert-list">
              {serviceDueAssets.map((a: any) => {
                const days = a.nextServiceDue ? Math.ceil((new Date(a.nextServiceDue).getTime() - Date.now()) / 86400000) : 0;
                return (
                  <div key={a.id} className="asset-alert-item" onClick={() => navigate(`/admin/facility/assets/${a.id}`)}>
                    <span style={{ fontSize: '16px' }}>{ASSET_TYPES[a.assetType]?.icon || '🔧'}</span>
                    <div className="asset-alert-info">
                      <span className="asset-alert-name">{a.name}</span>
                      <span className="asset-alert-sub">{a.property?.name} · {a.assetNumber}</span>
                    </div>
                    <span className={`sla-chip ${days < 0 ? 'breached' : 'at_risk'}`}>
                      <Clock size={10} />
                      {days < 0 ? `${Math.abs(days)}d overdue` : `${days}d`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Warranty Expiring Alerts */}
      {showWarrantyExpiring && (
        <div className="asset-alert-widget">
          <div className="asset-alert-header purple">
            <Shield size={14} /> Warranties Expiring Soon
          </div>
          {warrantyExpAssets.length === 0 ? (
            <div className="asset-alert-empty">No warranties expiring soon</div>
          ) : (
            <div className="asset-alert-list">
              {warrantyExpAssets.map((a: any) => {
                const days = a.warrantyExpiry ? Math.ceil((new Date(a.warrantyExpiry).getTime() - Date.now()) / 86400000) : 0;
                return (
                  <div key={a.id} className="asset-alert-item" onClick={() => navigate(`/admin/facility/assets/${a.id}`)}>
                    <span style={{ fontSize: '16px' }}>{ASSET_TYPES[a.assetType]?.icon || '🔧'}</span>
                    <div className="asset-alert-info">
                      <span className="asset-alert-name">{a.name}</span>
                      <span className="asset-alert-sub">{a.property?.name} · {a.assetNumber}</span>
                    </div>
                    <span className={`sla-chip ${days < 0 ? 'breached' : days <= 30 ? 'at_risk' : 'on_track'}`}>
                      {days < 0 ? 'Expired' : `${days}d left`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="maint-filters">
        <SearchInput
          value={filters.search}
          onChange={(val) => setFilters(f => ({ ...f, search: val, page: 1 }))}
        />
        {/* Follows the sidebar's "Active Property" selector — not independently choosable here. */}
        <select className="filter-select" value={selectedProperty} disabled>
          {selectedProperty && (
            <option value={selectedProperty}>{properties.find((p: any) => p.id === selectedProperty)?.name || ''}</option>
          )}
        </select>
        <AddFilterBar
          fields={assetFilterFields}
          values={{
            assetType: filters.assetType,
            status: filters.status,
          }}
          onChange={(key, value) => {
            if (key === 'assetType') setFilters(f => ({ ...f, assetType: value, page: 1 }));
            else if (key === 'status') setFilters(f => ({ ...f, status: value, page: 1 }));
          }}
          onClearAll={() => setFilters(f => ({ ...f, assetType: '', status: '', page: 1 }))}
        />
      </div>

      {/* Table */}
      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : assets.length === 0 ? (
        <div className="maint-empty">
          <div className="empty-icon"><Box size={28} /></div>
          <p>No assets registered</p>
          <PermissionGuard permission="facility-assets.write">
            <button className="btn btn-primary" style={{ marginTop: '16px' }} onClick={() => setShowCreateModal(true)}><Plus size={14} /> New</button>
          </PermissionGuard>
        </div>
      ) : (
        <div className="maint-table-wrap">
          <TableScrollWrapper>
            <table className="maint-table">
              <thead>
                <tr>
                  <th>Asset #</th>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Property</th>
                  <th>Location</th>
                  <th>Status</th>
                  <th>Next Service</th>
                  <th>Warranty</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((a: any) => (
                  <tr key={a.id} onClick={() => navigate(`/admin/facility/assets/${a.id}`)}>
                    <td><span className="cell-mono">{a.assetNumber}</span></td>
                    <td>
                      <div className="ticket-title-cell">
                        <span style={{ fontSize: '16px', marginRight: '4px' }}>
                          {ASSET_TYPES[a.assetType]?.icon || '🔧'}
                        </span>
                        <span className="title-text">{a.name}</span>
                      </div>
                    </td>
                    <td><span className="maint-status open">{ASSET_TYPES[a.assetType]?.label || a.assetType}</span></td>
                    <td><span className="cell-secondary">{a.property?.name}</span></td>
                    <td><span className="cell-secondary">{a.location || '—'}</span></td>
                    <td>
                      <span className={`maint-status ${STATUS_MAP[a.status] || 'open'}`}>
                        {a.status?.replace('_', ' ')}
                      </span>
                    </td>
                    <td>
                      {a.nextServiceDue ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span className="cell-secondary">{new Date(a.nextServiceDue).toLocaleDateString()}</span>
                          {a.daysUntilService !== null && (
                            <span className={`sla-chip ${a.daysUntilService < 0 ? 'breached' : a.daysUntilService <= 7 ? 'at_risk' : 'on_track'}`}>
                              <Clock size={10} />
                              {a.daysUntilService < 0
                                ? `${Math.abs(a.daysUntilService)}d overdue`
                                : `${a.daysUntilService}d`}
                            </span>
                          )}
                        </div>
                      ) : <span className="cell-secondary">—</span>}
                    </td>
                    <td>
                      {a.warrantyExpiry ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span className="cell-secondary">{new Date(a.warrantyExpiry).toLocaleDateString()}</span>
                          {a.daysUntilWarrantyExpiry !== null && (
                            <span className={`sla-chip ${a.daysUntilWarrantyExpiry < 0 ? 'breached' : a.daysUntilWarrantyExpiry <= 30 ? 'at_risk' : 'on_track'}`}>
                              {a.daysUntilWarrantyExpiry < 0
                                ? 'Expired'
                                : `${a.daysUntilWarrantyExpiry}d left`}
                            </span>
                          )}
                        </div>
                      ) : <span className="cell-secondary">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScrollWrapper>

          {meta && meta.total > 25 && (
            <div className="maint-pagination">
              <div className="pagination-left">
                <span className="page-info">{(filters.page - 1) * 25 + 1}–{Math.min(filters.page * 25, meta.total)} of {meta.total}</span>
              </div>
              <div className="maint-pagination-right">
                <button
                  className="maint-page-btn"
                  disabled={filters.page <= 1}
                  onClick={() => setFilters(f => ({ ...f, page: f.page - 1 }))}
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="maint-page-info">
                  Page {meta.page} of {meta.totalPages || 1}
                </span>
                <button
                  className="maint-page-btn"
                  disabled={filters.page >= (meta.totalPages || 1)}
                  onClick={() => setFilters(f => ({ ...f, page: f.page + 1 }))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {showCreateModal && (
        <CreateAssetModal
          properties={properties}
          onClose={() => setShowCreateModal(false)}
        />
      )}
    </div>
  );
}

// ── Create Asset Modal ─────────────────────

function CreateAssetModal({ properties, onClose }: {
  properties: any[]; onClose: () => void;
}) {
  const [createAsset, { isLoading }] = useCreateFacilityAssetMutation();
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [form, setForm] = useState({
    propertyId: '', assetNumber: '', name: '', assetType: 'hvac',
    make: '', model: '', serialNumber: '',
    installationDate: '', warrantyExpiry: '', expectedLifespanYears: '',
    location: '', floor: '',
    vendorName: '', vendorContact: '', serviceContractNo: '', serviceContractExpiry: '',
    purchaseCost: '', notes: '',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    if (!form.propertyId || !form.assetNumber.trim() || !form.name.trim()) return;
    try {
      await createAsset({
        propertyId: form.propertyId,
        assetNumber: form.assetNumber,
        name: form.name,
        assetType: form.assetType,
        make: form.make || undefined,
        model: form.model || undefined,
        serialNumber: form.serialNumber || undefined,
        installationDate: form.installationDate || undefined,
        warrantyExpiry: form.warrantyExpiry || undefined,
        expectedLifespanYears: form.expectedLifespanYears ? parseInt(form.expectedLifespanYears) : undefined,
        location: form.location || undefined,
        floor: form.floor || undefined,
        vendorName: form.vendorName || undefined,
        vendorContact: form.vendorContact || undefined,
        serviceContractNo: form.serviceContractNo || undefined,
        serviceContractExpiry: form.serviceContractExpiry || undefined,
        purchaseCost: form.purchaseCost ? parseFloat(form.purchaseCost) : undefined,
        notes: form.notes || undefined,
      }).unwrap();
      toast.success('Asset registered');
      onClose();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed');
    }
  };

  return (
    <div className="maint-modal-backdrop">
      <div className="maint-modal lg" onClick={(e) => e.stopPropagation()}>
        <div className="maint-modal-header">
          <h2>
            <span className="modal-icon"><Box size={18} /></span>
            Register Asset
          </h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><XCircle size={20} /></button>
        </div>
        <form noValidate onSubmit={handleSubmit} style={{ maxHeight: '70vh', overflowY: 'auto', padding: '0 24px 24px' }}>
          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Property <span style={{ color: '#f87171' }}>*</span></label>
              <select
                className={hasAttemptedSubmit && !form.propertyId ? 'maint-input-error' : ''}
                value={form.propertyId}
                onChange={(e) => setForm(f => ({ ...f, propertyId: e.target.value }))}
              >
                <option value="">Select property</option>
                {properties.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              {hasAttemptedSubmit && !form.propertyId && (
                <span className="maint-error-text">Property is required</span>
              )}
            </div>
            <div className="maint-field">
              <label>Asset Type <span style={{ color: '#f87171' }}>*</span></label>
              <select value={form.assetType} onChange={(e) => setForm(f => ({ ...f, assetType: e.target.value }))}>
                {Object.entries(ASSET_TYPES).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
              </select>
            </div>
          </div>

          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Asset Number <span style={{ color: '#f87171' }}>*</span></label>
              <input
                type="text"
                className={hasAttemptedSubmit && !form.assetNumber.trim() ? 'maint-input-error' : ''}
                value={form.assetNumber}
                onChange={(e) => setForm(f => ({ ...f, assetNumber: e.target.value }))}
                placeholder="e.g. HVAC-B1-01"
              />
              {hasAttemptedSubmit && !form.assetNumber.trim() && (
                <span className="maint-error-text">Asset number is required</span>
              )}
            </div>
            <div className="maint-field">
              <label>Name <span style={{ color: '#f87171' }}>*</span></label>
              <input
                type="text"
                className={hasAttemptedSubmit && !form.name.trim() ? 'maint-input-error' : ''}
                value={form.name}
                onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Air Handling Unit — Basement 1"
              />
              {hasAttemptedSubmit && !form.name.trim() && (
                <span className="maint-error-text">Name is required</span>
              )}
            </div>
          </div>

          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Make / Brand</label>
              <input type="text" value={form.make} onChange={(e) => setForm(f => ({ ...f, make: e.target.value }))} placeholder="e.g. Carrier" />
            </div>
            <div className="maint-field">
              <label>Model</label>
              <input type="text" value={form.model} onChange={(e) => setForm(f => ({ ...f, model: e.target.value }))} placeholder="e.g. AHU-30XT" />
            </div>
          </div>

          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Serial Number</label>
              <input type="text" value={form.serialNumber} onChange={(e) => setForm(f => ({ ...f, serialNumber: e.target.value }))} />
            </div>
            <div className="maint-field">
              <label>Location</label>
              <input type="text" value={form.location} onChange={(e) => setForm(f => ({ ...f, location: e.target.value }))} placeholder="e.g. Basement Plant Room" />
            </div>
          </div>

          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Floor</label>
              <input type="text" value={form.floor} onChange={(e) => setForm(f => ({ ...f, floor: e.target.value }))} placeholder="e.g. B1" />
            </div>
            <div className="maint-field">
              <label>Expected Lifespan (years)</label>
              <input type="number" min="1" value={form.expectedLifespanYears} onChange={(e) => setForm(f => ({ ...f, expectedLifespanYears: e.target.value }))} />
            </div>
          </div>

          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Installation Date</label>
              <input type="date" value={form.installationDate} onChange={(e) => setForm(f => ({ ...f, installationDate: e.target.value }))} />
            </div>
            <div className="maint-field">
              <label>Warranty Expiry</label>
              <input type="date" value={form.warrantyExpiry} onChange={(e) => setForm(f => ({ ...f, warrantyExpiry: e.target.value }))} />
            </div>
          </div>

          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Vendor Name</label>
              <input type="text" value={form.vendorName} onChange={(e) => setForm(f => ({ ...f, vendorName: e.target.value }))} />
            </div>
            <div className="maint-field">
              <label>Vendor Contact</label>
              <input type="text" value={form.vendorContact} onChange={(e) => setForm(f => ({ ...f, vendorContact: e.target.value }))} />
            </div>
          </div>

          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Service Contract #</label>
              <input type="text" value={form.serviceContractNo} onChange={(e) => setForm(f => ({ ...f, serviceContractNo: e.target.value }))} />
            </div>
            <div className="maint-field">
              <label>Service Contract Expiry</label>
              <input type="date" value={form.serviceContractExpiry} onChange={(e) => setForm(f => ({ ...f, serviceContractExpiry: e.target.value }))} />
            </div>
          </div>

          <div className="maint-form-grid">
            <div className="maint-field">
              <label>Purchase Cost</label>
              <input type="number" min="0" step="0.01" value={form.purchaseCost} onChange={(e) => setForm(f => ({ ...f, purchaseCost: e.target.value }))} />
            </div>
            <div className="maint-field" />
          </div>

          <div className="maint-form-grid cols-1">
            <div className="maint-field">
              <label>Notes</label>
              <textarea rows={2} value={form.notes} onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))} />
            </div>
          </div>

          <div className="maint-modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={isLoading}>{isLoading && <Loader2 size={16} className="spin" />}
 Register Asset</button>
          </div>
        </form>
      </div>
    </div>
  );
}
