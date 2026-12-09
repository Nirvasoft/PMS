import { useState, useEffect, type ReactNode } from 'react';
import {
  useGetAllVehiclesQuery, useAddVehicleMutation,
  useUpdateVehicleMutation, useDeactivateVehicleMutation,
  type TenantVehicle,
} from '../../../store/api/parkingApi';
import { type TenantListItem } from '../../../store/api/tenantsApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { TenantBrowser } from '../../../components/common/TenantBrowser';
import { SearchInput } from '../../../components/common/SearchInput';
import { FilterButton } from '../../../components/common/FilterButton';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import {
  Plus,
  Car,
  Edit3,
  Trash2,
  Wifi,
  AlertTriangle,
  Truck,
  Bike,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import './ParkingPage.css';

const VEHICLE_TYPES: Record<string, { label: string; icon: ReactNode; color: string }> = {
  car:        { label: 'Car',        icon: <Car size={13} />,   color: '#3b82f6' },
  suv:        { label: 'SUV',        icon: <Car size={13} />,   color: '#8b5cf6' },
  motorcycle: { label: 'Motorcycle', icon: <Bike size={13} />,  color: '#f59e0b' },
  truck:      { label: 'Truck',      icon: <Truck size={13} />, color: '#ef4444' },
  van:        { label: 'Van',        icon: <Truck size={13} />, color: '#06b6d4' },
};

export function getTenantDisplay(t: TenantListItem): { label: string; sublabel?: string } {
  const isCompany = t.tenantType === 'company' || t.tenantType === 'corporate';
  if (isCompany) {
    return {
      label: t.firstName || t.companyName || t.displayName || '—',
      sublabel: t.firstName ? (t.companyName || t.lastName || undefined) : (t.lastName || undefined),
    };
  }
  return {
    label: t.firstName || t.lastName || t.displayName || '—',
    sublabel: t.firstName ? (t.lastName || undefined) : undefined,
  };
}

function formatVehicleTenantName(
  t?: { tenantType: string; lastName: string | null; companyName: string | null; firstName: string | null } | null,
): string {
  if (!t) return '—';
  const isCompany = t.tenantType === 'company' || t.tenantType === 'corporate';
  return (isCompany ? (t.companyName || t.lastName) : t.lastName) || '—';
}

export default function VehicleRegistryPage() {
  const selectedProperty = useSelectedPropertyFilter();
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<TenantVehicle | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TenantVehicle | null>(null);

  const debouncedSearch = useDebouncedValue(search, 300);

  // Reset page when active property or filters change
  useEffect(() => {
    setPage(1);
  }, [selectedProperty, debouncedSearch, typeFilter, statusFilter, pageSize]);

  const { data, isLoading } = useGetAllVehiclesQuery({
    propertyId: selectedProperty || undefined,
    search: debouncedSearch || undefined,
    vehicleType: typeFilter || undefined,
    status: statusFilter || undefined,
    page,
    limit: pageSize,
  });

  const vehicles = data?.data || [];
  const meta = data?.meta;

  const activeFilterCount = [typeFilter, statusFilter].filter(Boolean).length;
  const hasFilters = !!search.trim() || activeFilterCount > 0;

  const resetFilters = () => {
    setTypeFilter('');
    setStatusFilter('');
    setPage(1);
  };

  return (
    <div className="parking-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Car size={22} />
          </div>
          <div>
            <h1>Vehicle Registry</h1>
            <p>
              {meta
                ? `${meta.total} total`
                : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <PermissionGuard permission="parking-vehicles.write">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => { setEditingVehicle(null); setShowAddModal(true); }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          ><Plus size={14} /> New</button>
        </PermissionGuard>
      </div>

      {/* Standard Search & Filter Toolbar */}
      <div className="pk-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <FilterButton
          active={showFilters}
          count={activeFilterCount}
          onClick={() => setShowFilters((v) => !v)}
          title="Filters"
        />
      </div>

      {showFilters && (
        <div className="pk-filter-bar">
          <select className="filter-select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All Types</option>
            {Object.entries(VEHICLE_TYPES).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </select>
          <select className="filter-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <button
            type="button"
            className="btn-ghost pk-reset-btn"
            onClick={resetFilters}
            disabled={activeFilterCount === 0}
          >
            <X size={14} /> Reset
          </button>
        </div>
      )}

      {/* Standard PMS Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
            <thead>
              <tr>
                <th>Plate No.</th>
                <th>Tenant</th>
                <th>Type</th>
                <th>Make / Model</th>
                <th>Color</th>
                <th>RFID Tag</th>
                <th>Status</th>
                <th style={{ width: 88, textAlign: 'right' }}></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={8} />
              ) : vehicles.length === 0 ? (
                <tr>
                  <td colSpan={8} className="billing-empty">
                    {hasFilters ? 'No vehicles match your filters' : 'No vehicles registered yet'}
                  </td>
                </tr>
              ) : (
                vehicles.map((v: TenantVehicle) => {
                  const vType = VEHICLE_TYPES[v.vehicleType] || VEHICLE_TYPES.car;
                  const makeModel = [v.make, v.model].filter(Boolean).join(' ') || '—';
                  const tenantName = formatVehicleTenantName(v.tenant);
                  return (
                    <tr key={v.id} className={!v.isActive ? 'vr-row-inactive' : ''}>
                      <td><span className="cell-primary">{v.plateNumber}</span></td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{tenantName}</div>
                      </td>
                      <td>
                        <span className="vc-type-badge" style={{ color: vType.color, background: vType.color + '18' }}>
                          {vType.icon}
                          {vType.label}
                        </span>
                      </td>
                      <td style={{ fontWeight: 500 }}>{makeModel}</td>
                      <td>
                        {v.color ? (
                          <span className="vc-color-inline">
                            <span className="vc-color-dot" style={{ background: getColorHex(v.color) }} />
                            {v.color}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-tertiary)' }}>—</span>
                        )}
                      </td>
                      <td>
                        {v.rfidTagNo ? (
                          <span className="vc-rfid">
                            <Wifi size={12} />
                            <span>{v.rfidTagNo}</span>
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-tertiary)' }}>—</span>
                        )}
                      </td>
                      <td>
                        <span className={`status-badge ${v.isActive ? 'active' : 'inactive'}`}>
                          {v.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td>
                        <div className="alloc-row-actions">
                          {v.isActive && (
                            <PermissionGuard permission="parking-vehicles.write">
                              <button
                                type="button"
                                className="row-btn-edit"
                                onClick={() => { setEditingVehicle(v); setShowAddModal(true); }}
                                title="Edit vehicle"
                              >
                                <Edit3 size={13} />
                              </button>
                              <button
                                type="button"
                                className="row-btn-delete"
                                onClick={() => setDeleteTarget(v)}
                                title="Deactivate vehicle"
                              >
                                <Trash2 size={13} />
                              </button>
                            </PermissionGuard>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        {meta && meta.total >= 10 && (
          <div className="parking-pagination billing-pagination">
            <div className="pagination-left">
              <div className="page-size-selector">
                <span>Rows per page:</span>
                <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
            </div>
            <div className="page-btns">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} title="Previous Page">
                <ChevronLeft size={16} />
              </button>
              <span className="page-num-display">Page {page} of {Math.max(meta.totalPages, 1)}</span>
              <button disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)} title="Next Page">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add/Edit Vehicle Modal */}
      {showAddModal && (
        <VehicleFormModal
          propertyId={selectedProperty}
          defaultTenantId={editingVehicle ? (editingVehicle.tenantId || editingVehicle.tenant?.id || '') : ''}
          defaultTenantLabel={
            editingVehicle
              ? formatVehicleTenantName(editingVehicle.tenant)
              : ''
          }
          vehicle={editingVehicle}
          onClose={() => { setShowAddModal(false); setEditingVehicle(null); }}
        />
      )}

      {/* Delete Confirmation */}
      {deleteTarget && (
        <DeleteVehicleConfirm
          vehicle={deleteTarget}
          tenantId={deleteTarget.tenantId || deleteTarget.tenant?.id || ''}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

// ── Add/Edit Modal ──────────────────────────

function VehicleFormModal({
  propertyId,
  defaultTenantId,
  defaultTenantLabel,
  vehicle,
  onClose,
}: {
  propertyId: string;
  defaultTenantId: string;
  defaultTenantLabel: string;
  vehicle: TenantVehicle | null;
  onClose: () => void;
}) {
  const isEdit = !!vehicle;
  const [addVehicle, { isLoading: isAdding }] = useAddVehicleMutation();
  const [updateVehicle, { isLoading: isUpdating }] = useUpdateVehicleMutation();
  const isSaving = isAdding || isUpdating;

  const [tenantId, setTenantId] = useState(defaultTenantId);
  const [tenantLabel, setTenantLabel] = useState(defaultTenantLabel);
  const [form, setForm] = useState({
    plateNumber: vehicle?.plateNumber || '',
    make: vehicle?.make || '',
    model: vehicle?.model || '',
    color: vehicle?.color || '',
    vehicleType: vehicle?.vehicleType || 'car',
    rfidTagNo: vehicle?.rfidTagNo || '',
  });
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const set = (k: string, v: string) => setForm((p) => ({ ...p, [k]: v }));

  const handleSubmit = async () => {
    setHasAttemptedSubmit(true);
    if (!tenantId || !form.plateNumber.trim()) {
      return;
    }
    try {
      const data: Record<string, unknown> = {
        plateNumber: form.plateNumber.trim(),
        make: form.make || null,
        model: form.model || null,
        color: form.color || null,
        vehicleType: form.vehicleType,
        rfidTagNo: form.rfidTagNo || null,
      };

      if (isEdit) {
        await updateVehicle({ tenantId, vehicleId: vehicle!.id, data }).unwrap();
        toast.success('Vehicle updated');
      } else {
        await addVehicle({ tenantId, data }).unwrap();
        toast.success('Vehicle registered');
      }
      onClose();
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || `Failed to ${isEdit ? 'update' : 'add'} vehicle`);
    }
  };

  return (
    <div className="crm-modal-overlay">
      <div className="crm-modal vr-modal" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{ position: 'absolute', top: 20, right: 20, background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-tertiary)', padding: 4, display: 'flex' }}
        >
          <X size={18} />
        </button>
        <div className="vr-modal-header">
          <div className="vr-modal-icon">
            <Car size={20} />
          </div>
          <h2>{isEdit ? 'Edit Vehicle' : 'Register Vehicle'}</h2>
        </div>

        {!isEdit && (
          <div className={`form-group${hasAttemptedSubmit && !tenantId ? ' alloc-field-error' : ''}`}>
            <label htmlFor="vr-modal-tenant">Tenant <span className="req">*</span></label>
            <TenantBrowser
              id="vr-modal-tenant"
              value={tenantId}
              selectedLabel={tenantLabel}
              propertyId={propertyId || undefined}
              kycStatus="verified"
              isBlacklisted={false}
              error={hasAttemptedSubmit && !tenantId}
              placeholder="Select tenant…"
              emptyMessage="No KYC-verified tenants found"
              onChange={(v, item) => {
                setTenantId(v);
                setTenantLabel(item?.name || '');
              }}
            />
            {hasAttemptedSubmit && !tenantId && (
              <span className="field-error-text">Tenant is required</span>
            )}
          </div>
        )}

        <div className="form-group">
          <label>Plate Number <span className="req">*</span></label>
          <input
            className={`form-input vr-plate-input ${hasAttemptedSubmit && !form.plateNumber.trim() ? 'input-error' : ''}`}
            value={form.plateNumber}
            onChange={(e) => set('plateNumber', e.target.value.toUpperCase())}
            placeholder="ABC-1234"
            autoFocus={isEdit}
          />
          {hasAttemptedSubmit && !form.plateNumber.trim() && (
            <span className="field-error-text">Plate number is required</span>
          )}
        </div>

        <div className="form-row">
          <div className="form-group">
            <label>Make</label>
            <input className="form-input" value={form.make} onChange={(e) => set('make', e.target.value)} placeholder="Toyota" />
          </div>
          <div className="form-group">
            <label>Model</label>
            <input className="form-input" value={form.model} onChange={(e) => set('model', e.target.value)} placeholder="Camry" />
          </div>
        </div>

        <div className="form-row">
          <div className="form-group">
            <label>Color</label>
            <input className="form-input" value={form.color} onChange={(e) => set('color', e.target.value)} placeholder="Silver" />
          </div>
          <div className="form-group">
            <label>Vehicle Type</label>
            <select className="form-input" value={form.vehicleType} onChange={(e) => set('vehicleType', e.target.value)}>
              {Object.entries(VEHICLE_TYPES).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-group">
          <label>RFID Tag No.</label>
          <div className="vr-rfid-input-wrap">
            <Wifi size={14} />
            <input className="form-input" value={form.rfidTagNo} onChange={(e) => set('rfidTagNo', e.target.value)} placeholder="RFID-0001" />
          </div>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" onClick={handleSubmit} disabled={isSaving}>{isSaving ? 'Saving…' : isEdit ? 'Update Vehicle' : 'Register Vehicle'}</button>
        </div>
      </div>
    </div>
  );
}

// ── Delete Confirmation ────────────────────

function DeleteVehicleConfirm({
  vehicle,
  tenantId,
  onClose,
}: {
  vehicle: TenantVehicle;
  tenantId: string;
  onClose: () => void;
}) {
  const [deactivateVehicle, { isLoading }] = useDeactivateVehicleMutation();

  const handleDelete = async () => {
    try {
      await deactivateVehicle({ tenantId, vehicleId: vehicle.id }).unwrap();
      toast.success('Vehicle deactivated');
      onClose();
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed to deactivate');
    }
  };

  return (
    <div className="crm-modal-overlay">
      <div className="crm-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
        <div className="vr-delete-icon"><AlertTriangle size={28} /></div>
        <h2 style={{ textAlign: 'center', paddingRight: 0 }}>Deactivate Vehicle?</h2>
        <p style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-secondary)', marginBottom: 4 }}>
          This will deactivate <strong>{vehicle.plateNumber}</strong>
          {vehicle.make && ` (${vehicle.make} ${vehicle.model || ''})`}.
        </p>
        <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--text-tertiary)' }}>
          The vehicle record will be preserved but marked as inactive.
        </p>
        <div className="modal-actions" style={{ justifyContent: 'center' }}>
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-danger" onClick={handleDelete} disabled={isLoading}>
            {isLoading ? 'Deactivating…' : 'Deactivate'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Helpers ────────────────────────────────

function getColorHex(colorName: string): string {
  const map: Record<string, string> = {
    black: '#1a1a1a', white: '#e5e5e5', silver: '#a3a3a3', gray: '#6b7280',
    grey: '#6b7280', red: '#ef4444', blue: '#3b82f6', green: '#22c55e',
    yellow: '#eab308', gold: '#ca8a04', orange: '#f97316', brown: '#92400e',
    beige: '#d4c5a9', maroon: '#7f1d1d', navy: '#1e3a5f', purple: '#7c3aed',
    pink: '#ec4899', champagne: '#f5e6cc', bronze: '#cd7f32',
  };
  return map[colorName.toLowerCase()] || '#6b7280';
}
