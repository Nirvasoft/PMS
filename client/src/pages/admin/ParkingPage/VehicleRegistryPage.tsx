import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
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
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import {
  Car,
  Trash2,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import './ParkingPage.css';

const VEHICLE_COLUMNS: TableColumnDef[] = [
  { key: 'plate',     label: 'Plate No.',    required: true },
  { key: 'tenant',    label: 'Tenant' },
  { key: 'type',      label: 'Type' },
  { key: 'makeModel', label: 'Make / Model' },
  { key: 'color',     label: 'Color' },
  { key: 'rfid',      label: 'RFID Tag' },
  { key: 'status',    label: 'Status' },
];

const VEHICLE_COL_WIDTH: Record<string, string> = {
  plate:     'minmax(120px, 1fr)',
  tenant:    'minmax(170px, 1.45fr)',
  type:      'minmax(100px, 0.85fr)',
  makeModel: 'minmax(140px, 1.15fr)',
  color:     'minmax(95px, 0.8fr)',
  rfid:      'minmax(115px, 0.95fr)',
  status:    'minmax(92px, 0.75fr)',
};

const VEHICLE_TYPES: Record<string, string> = {
  car:        'Car',
  suv:        'SUV',
  motorcycle: 'Motorcycle',
  truck:      'Truck',
  van:        'Van',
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

const VEHICLE_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'vehicleType',
    label: 'Type',
    options: Object.entries(VEHICLE_TYPES).map(([value, label]) => ({ value, label })),
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'inactive', label: 'Inactive' },
    ],
  },
];

export default function VehicleRegistryPage() {
  const navigate = useNavigate();
  const selectedProperty = useSelectedPropertyFilter();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<TenantVehicle | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TenantVehicle | null>(null);
  const [sortState, setSortState] = useState<SortState<'plate' | 'tenant' | 'type' | 'makeModel' | 'color' | 'rfid'> | null>(null);
  const handleToggleSort = (field: 'plate' | 'tenant' | 'type' | 'makeModel' | 'color' | 'rfid') => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const tableSettings = useTableSettings('parking_vehicles_list', VEHICLE_COLUMNS);
  const visibleColumns = useMemo(
    () =>
      tableSettings.visibleKeys
        .map((k) => VEHICLE_COLUMNS.find((c) => c.key === k))
        .filter((c): c is TableColumnDef => Boolean(c)),
    [tableSettings.visibleKeys],
  );
  const gridTemplateColumns = useMemo(
    () => `${visibleColumns.map((c) => VEHICLE_COL_WIDTH[c.key] || '1fr').join(' ')} 48px`,
    [visibleColumns],
  );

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

  const rawVehicles = data?.data || [];
  const meta = data?.meta;

  const vehicles = useMemo(() => {
    if (!sortState) return rawVehicles;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...rawVehicles].sort((a, b) => {
      switch (sortState.field) {
        case 'plate':
          return (a.plateNumber || '').localeCompare(b.plateNumber || '', undefined, { numeric: true }) * dir;
        case 'tenant':
          return formatVehicleTenantName(a.tenant).localeCompare(formatVehicleTenantName(b.tenant)) * dir;
        case 'type':
          return (VEHICLE_TYPES[a.vehicleType] || a.vehicleType || '').localeCompare(VEHICLE_TYPES[b.vehicleType] || b.vehicleType || '') * dir;
        case 'makeModel': {
          const aVal = [a.make, a.model].filter(Boolean).join(' ');
          const bVal = [b.make, b.model].filter(Boolean).join(' ');
          return aVal.localeCompare(bVal) * dir;
        }
        case 'color':
          return (a.color || '').localeCompare(b.color || '') * dir;
        case 'rfid':
          return (a.rfidTagNo || '').localeCompare(b.rfidTagNo || '', undefined, { numeric: true }) * dir;
        default:
          return 0;
      }
    });
  }, [rawVehicles, sortState]);

  const hasFilters = !!search.trim() || !!typeFilter || !!statusFilter;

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
        <div className="pms-action-bar">
          <PermissionGuard permission="parking-vehicles.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => { setEditingVehicle(null); setShowAddModal(true); }}
            >
              New
            </button>
          </PermissionGuard>
          <TableSettingsButton settings={tableSettings} />
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Standard Search & Filter Toolbar */}
      <div className="pk-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={VEHICLE_FILTER_FIELDS}
          values={{
            vehicleType: typeFilter,
            status: statusFilter,
          }}
          onChange={(key, value) => {
            if (key === 'vehicleType') setTypeFilter(value);
            else if (key === 'status') setStatusFilter(value);
          }}
          onClearAll={resetFilters}
        />
      </div>

      {/* Standard PMS Table */}
      <div className="alloc-table-wrap">
        <TableScrollWrapper className="tenant-table-scroll">
          <div className="alloc-table-inner">
            <div className="alloc-table-header" style={{ gridTemplateColumns }}>
              {visibleColumns.map((col) => {
                if (col.key === 'plate' || col.key === 'tenant' || col.key === 'type' || col.key === 'makeModel' || col.key === 'color' || col.key === 'rfid') {
                  const sortField = col.key;
                  return (
                    <span
                      key={col.key}
                      aria-sort={getAriaSort(sortState?.field === sortField ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label={col.label}
                        order={sortState?.field === sortField ? sortState.order : null}
                        onClick={() => handleToggleSort(sortField)}
                      />
                    </span>
                  );
                }
                return (
                  <span
                    key={col.key}
                    className={col.key === 'status' ? 'pk-col-center' : undefined}
                  >
                    {col.label}
                  </span>
                );
              })}
              <span></span>
            </div>
            {isLoading ? (
              <TableSkeleton columns={visibleColumns.length + 1} rows={6} showHeader={false} style={{ border: 'none', borderRadius: 0 }} />
            ) : vehicles.length === 0 ? (
              <div className="table-empty">
                <Car size={40} />
                <p>{hasFilters ? 'No vehicles match your filters' : 'No vehicles registered yet'}</p>
              </div>
            ) : (
              vehicles.map((v: TenantVehicle) => {
                const vTypeLabel = VEHICLE_TYPES[v.vehicleType] || 'Car';
                const makeModel = [v.make, v.model].filter(Boolean).join(' ') || '—';
                const tenantName = formatVehicleTenantName(v.tenant);
                return (
                  <div
                    key={v.id}
                    className={`alloc-row${!v.isActive ? ' vr-row-inactive' : ''}`}
                    style={{ gridTemplateColumns }}
                  >
                    {visibleColumns.map((col) => {
                      switch (col.key) {
                        case 'plate':
                          return (
                            <div key={col.key}>
                              {v.isActive ? (
                                <button
                                  type="button"
                                  className="user-name-link"
                                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontWeight: 600 }}
                                  onClick={() => { setEditingVehicle(v); setShowAddModal(true); }}
                                >
                                  {v.plateNumber}
                                </button>
                              ) : (
                                <span style={{ fontWeight: 600 }}>{v.plateNumber}</span>
                              )}
                            </div>
                          );
                        case 'tenant':
                          return (
                            <div key={col.key} style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.65, paddingBlock: 2 }}>
                              {tenantName}
                            </div>
                          );
                        case 'type':
                          return (
                            <div key={col.key} style={{ color: 'var(--text-secondary)' }}>
                              {vTypeLabel}
                            </div>
                          );
                        case 'makeModel':
                          return (
                            <div key={col.key} style={{ color: makeModel === '—' ? 'var(--text-muted)' : 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.65, paddingBlock: 2 }}>
                              {makeModel}
                            </div>
                          );
                        case 'color':
                          return (
                            <div key={col.key} style={{ color: v.color ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                              {v.color || '—'}
                            </div>
                          );
                        case 'rfid':
                          return (
                            <div key={col.key}>
                              {v.rfidTagNo ? (
                                <span className="vc-rfid">{v.rfidTagNo}</span>
                              ) : (
                                <span style={{ color: 'var(--text-muted)' }}>—</span>
                              )}
                            </div>
                          );
                        case 'status':
                          return (
                            <div key={col.key} className="pk-col-center">
                              <span
                                className="slot-status-badge"
                                style={{
                                  background: v.isActive ? '#10b98118' : '#6b728018',
                                  color: v.isActive ? '#10b981' : '#6b7280',
                                }}
                              >
                                {v.isActive ? 'Active' : 'Inactive'}
                              </span>
                            </div>
                          );
                        default:
                          return <div key={col.key}>—</div>;
                      }
                    })}
                    <div className="alloc-row-actions">
                      {v.isActive && (
                        <PermissionGuard permission="parking-vehicles.write">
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
                  </div>
                );
              })
            )}
          </div>
        </TableScrollWrapper>

        {meta && meta.total > 25 && (
          <div className="parking-pagination billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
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
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
        <div className="ud-modal-head">
          <div>
            <h2>{isEdit ? 'Edit Vehicle' : 'Register Vehicle'}</h2>
            <p>{isEdit ? `Update vehicle details for ${vehicle.plateNumber}` : 'Register a tenant vehicle for parking access'}</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {!isEdit && (
            <div className={`ud-ov-field${hasAttemptedSubmit && !tenantId ? ' alloc-field-error' : ''}`}>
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

          <div className="ud-ov-field">
            <label>Plate Number <span className="req">*</span></label>
            <input
              className={`ud-ov-input vr-plate-input${hasAttemptedSubmit && !form.plateNumber.trim() ? ' input-error' : ''}`}
              value={form.plateNumber}
              onChange={(e) => set('plateNumber', e.target.value.toUpperCase())}
              placeholder="ABC-1234"
              autoFocus={isEdit}
            />
            {hasAttemptedSubmit && !form.plateNumber.trim() && (
              <span className="field-error-text">Plate number is required</span>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="ud-ov-field">
              <label>Make</label>
              <input className="ud-ov-input" value={form.make} onChange={(e) => set('make', e.target.value)} placeholder="Toyota" />
            </div>
            <div className="ud-ov-field">
              <label>Model</label>
              <input className="ud-ov-input" value={form.model} onChange={(e) => set('model', e.target.value)} placeholder="Camry" />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="ud-ov-field">
              <label>Color</label>
              <input className="ud-ov-input" value={form.color} onChange={(e) => set('color', e.target.value)} placeholder="Silver" />
            </div>
            <div className="ud-ov-field">
              <label>Vehicle Type</label>
              <select className="ud-ov-input" value={form.vehicleType} onChange={(e) => set('vehicleType', e.target.value)}>
                {Object.entries(VEHICLE_TYPES).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="ud-ov-field">
            <label>RFID Tag No.</label>
            <input className="ud-ov-input" value={form.rfidTagNo} onChange={(e) => set('rfidTagNo', e.target.value)} placeholder="RFID-0001" />
          </div>
        </div>

        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit} disabled={isSaving}>
            {isSaving ? 'Saving…' : isEdit ? 'Update Vehicle' : 'Register Vehicle'}
          </button>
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
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
        <div className="ud-modal-head">
          <div>
            <h2>Deactivate Vehicle?</h2>
            <p>Confirm vehicle deactivation</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-primary)' }}>
            This will deactivate <strong>{vehicle.plateNumber}</strong>
            {vehicle.make && ` (${vehicle.make}${vehicle.model ? ` ${vehicle.model}` : ''})`}.
          </p>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
            The vehicle record will be preserved but marked as inactive.
          </p>
        </div>

        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={handleDelete} disabled={isLoading}>
            {isLoading ? 'Deactivating…' : 'Deactivate'}
          </button>
        </div>
      </div>
    </div>
  );
}
