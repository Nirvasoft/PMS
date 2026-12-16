import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetAllocationsQuery, useCreateAllocationMutation, useCancelAllocationMutation,
  useUpdateAllocationMutation, useGetVehiclesQuery,
  useGetSlotsQuery, useGetParkingTypesQuery, useGetZonesQuery, type ParkingAllocation, type ParkingUnitType,
} from '../../../store/api/parkingApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useConfirm } from '../../../components/DialogProvider';
import { TenantBrowser } from '../../../components/common/TenantBrowser';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { Link2, Trash2, Car, X, ChevronLeft, ChevronRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import './ParkingPage.css';

const ALLOC_COLUMNS: TableColumnDef[] = [
  { key: 'slot',   label: 'Slot',    required: true },
  { key: 'zone',   label: 'Zone' },
  { key: 'tenant', label: 'Tenant' },
  { key: 'dates',  label: 'Dates' },
  { key: 'rate',   label: 'Rate/mo' },
  { key: 'status', label: 'Status' },
];

const ALLOC_COL_WIDTH: Record<string, string> = {
  slot:   'minmax(110px, 0.9fr)',
  zone:   'minmax(130px, 1.05fr)',
  tenant: 'minmax(180px, 1.5fr)',
  dates:  'minmax(135px, 1.1fr)',
  rate:   'minmax(100px, 0.85fr)',
  status: 'minmax(96px, 0.8fr)',
};

function ordinalSuffix(n: number): string {
  const j = n % 10, k = n % 100;
  if (j === 1 && k !== 11) return 'st';
  if (j === 2 && k !== 12) return 'nd';
  if (j === 3 && k !== 13) return 'rd';
  return 'th';
}

function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatAllocationTenantName(tenant: ParkingAllocation['tenant']): string {
  return (tenant.tenantType !== 'individual' ? tenant.companyName : tenant.lastName) || '—';
}

const ALLOCATION_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'cancelled', label: 'Cancelled' },
      { value: 'expired', label: 'Expired' },
    ],
  },
];

export default function AllocationManager() {
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const selectedProperty = useSelectedPropertyFilter();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [showCreate, setShowCreate] = useState(false);
  const [editingAlloc, setEditingAlloc] = useState<ParkingAllocation | null>(null);
  const [sortState, setSortState] = useState<SortState<'slot' | 'zone' | 'rate'> | null>(null);
  const handleToggleSort = (field: 'slot' | 'zone' | 'rate') => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const tableSettings = useTableSettings('parking_allocations_list_v2', ALLOC_COLUMNS);
  const visibleColumns = useMemo(
    () =>
      tableSettings.visibleKeys
        .map((k) => ALLOC_COLUMNS.find((c) => c.key === k))
        .filter((c): c is TableColumnDef => Boolean(c)),
    [tableSettings.visibleKeys],
  );
  const gridTemplateColumns = useMemo(
    () => `${visibleColumns.map((c) => ALLOC_COL_WIDTH[c.key] || '1fr').join(' ')} 48px`,
    [visibleColumns],
  );

  const { data, isLoading } = useGetAllocationsQuery({ propertyId: selectedProperty || undefined, page, limit: pageSize });

  // Reset pagination whenever the sidebar's Active Property changes.
  useEffect(() => { setPage(1); }, [selectedProperty]);
  const [cancelAllocation] = useCancelAllocationMutation();

  const rawAllocations = data?.data || [];
  const meta = data?.meta;

  const allocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rawAllocations.filter((a) => {
      if (statusFilter && a.status !== statusFilter) return false;
      if (!q) return true;
      const tenantName = formatAllocationTenantName(a.tenant).toLowerCase();
      return (
        a.slot.slotNumber.toLowerCase().includes(q) ||
        (a.slot.zone?.name || '').toLowerCase().includes(q) ||
        tenantName.includes(q) ||
        (a.unit?.unitNumber || '').toLowerCase().includes(q) ||
        (a.vehicle?.plateNumber || '').toLowerCase().includes(q)
      );
    });
    if (!sortState) return list;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortState.field === 'slot') {
        return (a.slot.slotNumber || '').localeCompare(b.slot.slotNumber || '', undefined, { numeric: true }) * dir;
      }
      if (sortState.field === 'zone') {
        return (a.slot.zone?.name || '').localeCompare(b.slot.zone?.name || '') * dir;
      }
      return ((Number(a.monthlyRate) || 0) - (Number(b.monthlyRate) || 0)) * dir;
    });
  }, [rawAllocations, search, statusFilter, sortState]);

  const hasFilters = !!search.trim() || !!statusFilter;

  const handleCancel = async (id: string, slotNumber: string) => {
    if (!(await confirmDialog(`Cancel allocation for slot ${slotNumber}?`, { danger: true, confirmText: 'Cancel Allocation', cancelText: 'Keep' }))) return;
    try {
      await cancelAllocation(id).unwrap();
      toast.success('Allocation cancelled');
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed');
    }
  };

  return (
    <div className="parking-page">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Link2 size={22} />
          </div>
          <div>
            <h1>Parking Allocations</h1>
            <p>
              {meta ? `${meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="parking-allocations.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => setShowCreate(true)}
            >
              New
            </button>
          </PermissionGuard>
          <TableSettingsButton settings={tableSettings} />
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
            Close
          </button>
        </div>
      </div>

      <div className="pk-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={ALLOCATION_FILTER_FIELDS}
          values={{ status: statusFilter }}
          onChange={(key, value) => {
            if (key === 'status') setStatusFilter(value);
          }}
          onClearAll={() => setStatusFilter('')}
        />
      </div>

      <div className="alloc-table-wrap">
        <TableScrollWrapper className="tenant-table-scroll">
          <div className="alloc-table-inner">
            <div className="alloc-table-header" style={{ gridTemplateColumns }}>
              {visibleColumns.map((col) => {
                if (col.key === 'slot' || col.key === 'zone' || col.key === 'rate') {
                  const sortField = col.key;
                  return (
                    <span
                      key={col.key}
                      className={col.key === 'rate' ? 'pk-col-right' : undefined}
                      aria-sort={getAriaSort(sortState?.field === sortField ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label={col.label}
                        order={sortState?.field === sortField ? sortState.order : null}
                        onClick={() => handleToggleSort(sortField)}
                        kind={col.key === 'rate' ? 'number' : 'text'}
                        align={col.key === 'rate' ? 'right' : 'left'}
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
            ) : allocations.length === 0 ? (
              <div className="table-empty"><Car size={40} /><p>No allocations found{hasFilters ? ' — try clearing filters' : ''}</p></div>
            ) : (
              allocations.map((a: ParkingAllocation) => {
                const tenantName = formatAllocationTenantName(a.tenant);
                const isActive = a.status === 'active';
                return (
                  <div key={a.id} className="alloc-row" style={{ gridTemplateColumns }}>
                    {visibleColumns.map((col) => {
                      switch (col.key) {
                        case 'slot':
                          return (
                            <div key={col.key}>
                              {isActive ? (
                                <button
                                  type="button"
                                  className="user-name-link"
                                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontWeight: 600 }}
                                  onClick={() => setEditingAlloc(a)}
                                >
                                  {a.slot.slotNumber}
                                </button>
                              ) : (
                                <div style={{ fontWeight: 600 }}>{a.slot.slotNumber}</div>
                              )}
                            </div>
                          );
                        case 'zone':
                          return (
                            <div key={col.key} style={{ color: a.slot.zone?.name ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                              {a.slot.zone?.name || '—'}
                            </div>
                          );
                        case 'tenant':
                          return (
                            <div key={col.key}>
                              <div style={{ fontWeight: 500 }}>{tenantName}</div>
                              {(a.unit || a.vehicle) && (
                                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                  {[a.unit ? `Unit ${a.unit.unitNumber}` : null, a.vehicle?.plateNumber].filter(Boolean).join(' · ')}
                                </div>
                              )}
                            </div>
                          );
                        case 'dates':
                          return (
                            <div key={col.key} className="pk-dates-stack">
                              <span>{new Date(a.startDate).toLocaleDateString()}</span>
                              <span style={{ color: 'var(--text-muted)' }}>
                                {a.endDate ? new Date(a.endDate).toLocaleDateString() : 'Ongoing'}
                              </span>
                            </div>
                          );
                        case 'rate':
                          return (
                            <div key={col.key} className="pk-col-right" style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                              {Number(a.monthlyRate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </div>
                          );
                        case 'status':
                          return (
                            <div key={col.key} className="pk-col-center">
                              <span className="slot-status-badge" style={{
                                background: isActive ? '#10b98118' : a.status === 'cancelled' ? '#ef444418' : '#6b728018',
                                color: isActive ? '#10b981' : a.status === 'cancelled' ? '#ef4444' : '#6b7280',
                              }}>
                                {a.status}
                              </span>
                            </div>
                          );
                        default:
                          return <div key={col.key}>—</div>;
                      }
                    })}
                    <div className="alloc-row-actions">
                      {isActive && (
                        <PermissionGuard permission="parking-allocations.write">
                          <button type="button" className="row-btn-delete" onClick={() => handleCancel(a.id, a.slot.slotNumber)} title="Cancel allocation">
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
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} title="Previous Page">
                <ChevronLeft size={16} />
              </button>
              <span className="page-num-display">Page {page} of {meta.totalPages}</span>
              <button disabled={page >= meta.totalPages} onClick={() => setPage(p => p + 1)} title="Next Page">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {showCreate && <CreateAllocationModal activeProperty={selectedProperty} onClose={() => setShowCreate(false)} />}
      {editingAlloc && (
        <EditAllocationModal
          allocation={editingAlloc}
          onClose={() => setEditingAlloc(null)}
        />
      )}
    </div>
  );
}

// ── Edit Allocation Modal ──────────────────

function EditAllocationModal({ allocation, onClose }: { allocation: ParkingAllocation; onClose: () => void }) {
  const [updateAllocation, { isLoading }] = useUpdateAllocationMutation();

  // Fetch vehicles for the tenant so they can link one
  const tenantId = allocation.tenant?.id;
  const { data: vehiclesData } = useGetVehiclesQuery(tenantId || '', { skip: !tenantId });
  const vehicles = (vehiclesData?.data || []).filter(v => v.isActive);

  const [form, setForm] = useState({
    endDate: allocation.endDate ? allocation.endDate.substring(0, 10) : '',
    monthlyRate: Number(allocation.monthlyRate).toString(),
    billingDay: allocation.billingDay.toString(),
    vehicleId: allocation.vehicle?.id || '',
    notes: allocation.notes || '',
  });

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  const handleSubmit = async () => {
    try {
      const data: Record<string, unknown> = {};

      // Only send changed fields
      const newEndDate = form.endDate || null;
      const oldEndDate = allocation.endDate ? allocation.endDate.substring(0, 10) : null;
      if (newEndDate !== oldEndDate) data.endDate = newEndDate;

      const newRate = Number(form.monthlyRate);
      if (newRate !== Number(allocation.monthlyRate)) data.monthlyRate = newRate;

      const newBillingDay = Number(form.billingDay);
      if (newBillingDay !== allocation.billingDay) data.billingDay = newBillingDay;

      const newVehicleId = form.vehicleId || null;
      const oldVehicleId = allocation.vehicle?.id || null;
      if (newVehicleId !== oldVehicleId) data.vehicleId = newVehicleId;

      const newNotes = form.notes || null;
      const oldNotes = allocation.notes || null;
      if (newNotes !== oldNotes) data.notes = newNotes;

      if (Object.keys(data).length === 0) {
        onClose();
        return;
      }

      await updateAllocation({ id: allocation.id, data }).unwrap();
      toast.success('Allocation updated');
      onClose();
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed to update');
    }
  };

  const tenantName = formatAllocationTenantName(allocation.tenant);

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 540 }} onClick={e => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Edit Allocation</h2>
            <p>{allocation.slot.slotNumber} · {tenantName}</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="alloc-edit-summary">
            <div className="aes-row">
              <span className="aes-label">Slot</span>
              <span className="aes-value">{allocation.slot.slotNumber} {allocation.slot.zone ? `(${allocation.slot.zone.name})` : ''}</span>
            </div>
            <div className="aes-row">
              <span className="aes-label">Tenant</span>
              <span className="aes-value">{tenantName}</span>
            </div>
            {allocation.unit && (
              <div className="aes-row">
                <span className="aes-label">Unit</span>
                <span className="aes-value">{allocation.unit.unitNumber}</span>
              </div>
            )}
            <div className="aes-row">
              <span className="aes-label">Start Date</span>
              <span className="aes-value">{new Date(allocation.startDate).toLocaleDateString()}</span>
            </div>
          </div>

          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>End Date</label>
              <input
                className="ud-ov-input"
                type="date"
                value={form.endDate}
                onChange={e => set('endDate', e.target.value)}
              />
            </div>
            <div className="ud-ov-field">
              <label>Monthly Rate</label>
              <input
                className="ud-ov-input"
                type="number"
                min="0"
                step="0.01"
                value={form.monthlyRate}
                onChange={e => set('monthlyRate', e.target.value)}
              />
            </div>
          </div>

          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Billing Day</label>
              <select className="ud-ov-input" value={form.billingDay} onChange={e => set('billingDay', e.target.value)}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map(d => (
                  <option key={d} value={d}>{d}{ordinalSuffix(d)} of month</option>
                ))}
              </select>
            </div>
            <div className="ud-ov-field">
              <label>Vehicle</label>
              <select className="ud-ov-input" value={form.vehicleId} onChange={e => set('vehicleId', e.target.value)}>
                <option value="">No vehicle linked</option>
                {vehicles.map(v => (
                  <option key={v.id} value={v.id}>
                    {v.plateNumber} {v.make ? `(${v.make} ${v.model || ''})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="ud-ov-field">
            <label>Notes</label>
            <textarea
              className="ud-ov-input"
              value={form.notes}
              onChange={e => set('notes', e.target.value)}
              placeholder="Internal notes about this allocation…"
              rows={3}
              style={{ height: 'auto', padding: '8px 10px', resize: 'vertical' }}
            />
          </div>
        </div>

        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit} disabled={isLoading}>
            {isLoading ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Create Allocation Modal ────────────────

function CreateAllocationModal({ activeProperty, onClose }: { activeProperty: string; onClose: () => void }) {
  const [createAllocation, { isLoading }] = useCreateAllocationMutation();
  const propertyId = activeProperty;

  const [parkingType, setParkingType] = useState('');
  const [zoneId, setZoneId] = useState('');

  const { data: typesData } = useGetParkingTypesQuery(propertyId, { skip: !propertyId });
  const parkingTypes = typesData?.data || [];
  const { data: zonesData } = useGetZonesQuery({ propertyId, unitType: parkingType || undefined }, { skip: !propertyId });
  const zones = zonesData?.data || [];
  const { data: slotsData } = useGetSlotsQuery(
    { propertyId, unitType: parkingType || undefined, zoneId: zoneId || undefined, status: 'available', limit: 200 },
    { skip: !propertyId },
  );

  const [form, setForm] = useState({
    slotId: '',
    tenantId: '',
    tenantCode: '',
    startDate: getTodayDateString(),
    endDate: '',
    monthlyRate: '',
  });
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  const handleTypeChange = (type: string) => { setParkingType(type); setZoneId(''); set('slotId', ''); };
  const handleZoneChange = (id: string) => { setZoneId(id); set('slotId', ''); };

  useEffect(() => {
    setParkingType('');
    setZoneId('');
    set('slotId', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId]);

  const slots = slotsData?.data || [];

  const handleSubmit = async () => {
    setHasAttemptedSubmit(true);
    if (!propertyId || !form.slotId || !form.tenantId || !form.startDate || !form.monthlyRate) return;
    try {
      await createAllocation({
        slotId: form.slotId,
        tenantId: form.tenantId,
        startDate: form.startDate,
        endDate: form.endDate || undefined,
        monthlyRate: Number(form.monthlyRate),
      }).unwrap();
      toast.success('Allocation created');
      onClose();
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed');
    }
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 540 }} onClick={e => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>New Parking Allocation</h2>
            <p>Assign an available parking slot to a verified tenant</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Parking Type</label>
              <select
                className="ud-ov-input"
                value={parkingType}
                onChange={e => handleTypeChange(e.target.value)}
                disabled={!propertyId || parkingTypes.length === 0}
              >
                <option value="">All Types</option>
                {parkingTypes.map((t: ParkingUnitType) => <option key={t.code} value={t.code}>{t.name}</option>)}
              </select>
            </div>
            <div className="ud-ov-field">
              <label>Zone</label>
              <select
                className="ud-ov-input"
                value={zoneId}
                onChange={e => handleZoneChange(e.target.value)}
                disabled={!propertyId || zones.length === 0}
              >
                <option value="">All Zones</option>
                {zones.map((z: any) => <option key={z.id} value={z.id}>{z.name}</option>)}
              </select>
            </div>
          </div>

          <div className="ud-ov-field">
            <label>Available Slot *</label>
            <select
              className={`ud-ov-input${hasAttemptedSubmit && !form.slotId ? ' input-error' : ''}`}
              value={form.slotId}
              onChange={e => set('slotId', e.target.value)}
              disabled={!propertyId}
            >
              <option value="">{propertyId ? 'Select slot…' : 'Select property first…'}</option>
              {slots.map((s: any) => <option key={s.id} value={s.id}>{s.slotNumber} ({s.zone?.name || 'No zone'})</option>)}
            </select>
            {hasAttemptedSubmit && !form.slotId && (
              <span className="field-error-text">Available slot is required</span>
            )}
          </div>

          <div className={`ud-ov-field${hasAttemptedSubmit && !form.tenantId ? ' alloc-field-error' : ''}`}>
            <label htmlFor="alloc-tenant">Tenant *</label>
            <TenantBrowser
              id="alloc-tenant"
              value={form.tenantId}
              selectedLabel={form.tenantCode}
              propertyId={propertyId || undefined}
              kycStatus="verified"
              isBlacklisted={false}
              error={hasAttemptedSubmit && !form.tenantId}
              placeholder="Select tenant…"
              emptyMessage="No KYC-verified tenants found"
              onChange={(v, item) => {
                set('tenantId', v);
                set('tenantCode', item?.name || '');
              }}
            />
            {hasAttemptedSubmit && !form.tenantId && (
              <span className="field-error-text">Tenant is required</span>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <div className="ud-ov-field">
              <label>Start Date *</label>
              <input
                className={`ud-ov-input${hasAttemptedSubmit && !form.startDate ? ' input-error' : ''}`}
                type="date"
                value={form.startDate}
                onChange={e => set('startDate', e.target.value)}
              />
              {hasAttemptedSubmit && !form.startDate && (
                <span className="field-error-text">Start date is required</span>
              )}
            </div>
            <div className="ud-ov-field">
              <label>End Date</label>
              <input className="ud-ov-input" type="date" value={form.endDate} onChange={e => set('endDate', e.target.value)} />
            </div>
            <div className="ud-ov-field">
              <label>Monthly Rate *</label>
              <input
                className={`ud-ov-input${hasAttemptedSubmit && !form.monthlyRate ? ' input-error' : ''}`}
                type="number"
                value={form.monthlyRate}
                onChange={e => set('monthlyRate', e.target.value)}
                placeholder="100"
              />
              {hasAttemptedSubmit && !form.monthlyRate && (
                <span className="field-error-text">Monthly rate is required</span>
              )}
            </div>
          </div>
        </div>

        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" disabled={isLoading} onClick={handleSubmit}>
            {isLoading ? 'Creating…' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}
