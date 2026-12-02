import { useState, useMemo } from 'react';
import { Tag, Plus, Pencil, Trash2, X, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetRentalRateSetupsQuery,
  useLazyGetMatchingUnitsCountQuery,
  useCreateRentalRateSetupMutation,
  useUpdateRentalRateSetupMutation,
  useDeleteRentalRateSetupMutation,
  useGetFloorSetupsQuery,
  type RentalRateSetup,
} from '../../../store/api/propertiesApi';
import { useGetUnitTypesQuery, unitsApi } from '../../../store/api/unitsApi';
import { useAppDispatch } from '../../../store';
import { useAlertDialog, useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import {
  UNIT_LEVEL_OPTIONS,
  C_METHOD_OPTIONS,
  formatCMethod,
  formatUnitLevel,
} from './unitLevelOptions';
import './RentalRateSetupTab.css';

interface RentalRateSetupTabProps {
  propertyId: string;
  property: { id: string; name: string; currency?: string | null; totalFloors?: number | null };
}

const emptyForm = {
  rateCode: '',
  unitType: '',
  floorNumber: '',
  unitLevel: '',
  cMethod: 'fixed',
  rate: '',
};

export default function RentalRateSetupTab({ propertyId, property }: RentalRateSetupTabProps) {
  const dispatch = useAppDispatch();
  const alertDialog = useAlertDialog();
  const confirmDialog = useConfirm();

  const { data: ratesData, isLoading } = useGetRentalRateSetupsQuery({ propertyId });
  const { data: floorsData } = useGetFloorSetupsQuery({ propertyId });
  const { data: unitTypesData } = useGetUnitTypesQuery();
  const [triggerCountMatchingUnits, { isFetching: checkingMatches }] = useLazyGetMatchingUnitsCountQuery();
  const [createRate, { isLoading: creating }] = useCreateRentalRateSetupMutation();
  const [updateRate, { isLoading: updating }] = useUpdateRentalRateSetupMutation();
  const [deleteRate] = useDeleteRentalRateSetupMutation();

  const rates = ratesData?.data || [];
  const floorSetups = floorsData?.data || [];
  const unitTypes = unitTypesData?.data || [];

  // Floor options: prefer configured Floor Setup labels; fall back to 1..totalFloors
  const floorOptions = useMemo(() => {
    const setupMap = new Map(floorSetups.map((f) => [f.floorNumber, f.floorLabel]));
    const total = property.totalFloors || 0;
    const nums = new Set<number>(floorSetups.map((f) => f.floorNumber));
    for (let i = 1; i <= total; i++) nums.add(i);
    return Array.from(nums)
      .sort((a, b) => a - b)
      .map((n) => ({
        floorNumber: n,
        label: setupMap.get(n) ?? `Floor ${n}`,
      }));
  }, [floorSetups, property.totalFloors]);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterFloor, setFilterFloor] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<RentalRateSetup | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const filteredRates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rates.filter((r) => {
      if (filterFloor && String(r.floorNumber) !== filterFloor) return false;
      if (!q) return true;
      return (
        r.rateCode.toLowerCase().includes(q) ||
        (r.unitTypeName || r.unitType).toLowerCase().includes(q) ||
        (r.floorLabel || '').toLowerCase().includes(q) ||
        formatUnitLevel(r.unitLevel).toLowerCase().includes(q) ||
        formatCMethod(r.cMethod).toLowerCase().includes(q)
      );
    });
  }, [rates, searchQuery, filterFloor]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setHasAttemptedSubmit(false);
    setShowForm(true);
  };

  const openEdit = (r: RentalRateSetup) => {
    setEditing(r);
    setForm({
      rateCode: r.rateCode,
      unitType: r.unitType,
      floorNumber: String(r.floorNumber),
      unitLevel: r.unitLevel ?? '',
      cMethod: r.cMethod === 'per_sqft' ? 'per_sqft' : 'fixed',
      rate: String(Number(r.rate)),
    });
    setHasAttemptedSubmit(false);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditing(null);
    setForm(emptyForm);
    setHasAttemptedSubmit(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);

    const rateCode = form.rateCode.trim();
    const floorNumber = Number(form.floorNumber);
    const rateNum = Number(form.rate);
    if (!rateCode || !form.unitType || !form.floorNumber || !Number.isInteger(floorNumber) || form.rate === '' || !Number.isFinite(rateNum) || rateNum < 0) {
      return;
    }

    const unitLevelPayload = form.unitLevel.trim() || null;

    // Check matching existing units first and confirm update (Decision 3.A)
    let matchingCount = 0;
    try {
      const countRes = await triggerCountMatchingUnits({
        propertyId,
        floorNumber,
        unitType: form.unitType,
        unitLevel: unitLevelPayload ?? '',
      }).unwrap();
      matchingCount = countRes.data?.count ?? 0;
    } catch {
      matchingCount = 0;
    }

    if (matchingCount > 0) {
      const currencyText = property.currency ? ` ${property.currency}` : '';
      const confirmed = await confirmDialog(
        `Found ${matchingCount} matching existing unit${matchingCount === 1 ? '' : 's'}. Save "${rateCode}" and update their C-Method (${formatCMethod(form.cMethod)}) and Rate (${rateNum.toLocaleString()}${currencyText})? Existing active leases and billing schedules will not be changed.`,
        { confirmText: 'Save & Update Units', cancelText: 'Cancel' },
      );
      if (!confirmed) return;
    }

    const payload = {
      propertyId,
      rateCode,
      unitType: form.unitType,
      floorNumber,
      unitLevel: unitLevelPayload,
      cMethod: form.cMethod,
      rate: rateNum,
      applyToExistingUnits: true,
    };

    try {
      const res = editing
        ? await updateRate({ id: editing.id, data: payload }).unwrap()
        : await createRate(payload).unwrap();

      const updatedUnitsCount = res.data?.updatedUnitsCount ?? 0;
      if (updatedUnitsCount > 0) {
        dispatch(unitsApi.util.invalidateTags(['Units', 'FloorPlan']));
        toast.success(
          `Rental rate "${rateCode}" ${editing ? 'updated' : 'created'} — ${updatedUnitsCount} existing unit${updatedUnitsCount === 1 ? '' : 's'} updated`,
        );
      } else {
        toast.success(`Rental rate "${rateCode}" ${editing ? 'updated' : 'created'}`);
      }
      closeForm();
    } catch (err: any) {
      alertDialog(
        err?.data?.errors?.[0]?.message ||
          err?.data?.message ||
          `Failed to ${editing ? 'update' : 'create'} rental rate`,
      );
    }
  };

  const handleDelete = async (r: RentalRateSetup) => {
    const ok = await confirmDialog(
      `Delete rental rate "${r.rateCode}"? Existing units will keep their current rate.`,
      { danger: true, confirmText: 'Delete' },
    );
    if (!ok) return;
    try {
      await deleteRate(r.id).unwrap();
      toast.success(`Rental rate "${r.rateCode}" deleted`);
    } catch (err: any) {
      alertDialog(err?.data?.errors?.[0]?.message || 'Failed to delete rental rate');
    }
  };

  const saving = creating || updating || checkingMatches;

  return (
    <div className="tab-section">
      <div className="section-header">
        <h3><Tag size={16} /> Rental Rate Setup</h3>
        <PermissionGuard permission={['properties.update', 'unit.update']}>
          <button type="button" className="btn btn-primary" onClick={openCreate} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Plus size={14} /> New Rental Rate
          </button>
        </PermissionGuard>
      </div>

      {/* Filter bar */}
      <div className="rrs-toolbar">
        <div className="rrs-filters">
          <div className="rrs-search-box">
            <Search size={14} />
            <input
              type="text"
              placeholder="Search rate code, type, floor…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <select
            className="rrs-filter-select"
            value={filterFloor}
            onChange={(e) => setFilterFloor(e.target.value)}
          >
            <option value="">All Floors</option>
            {floorOptions.map((f) => (
              <option key={f.floorNumber} value={String(f.floorNumber)}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
          {filteredRates.length} rate{filteredRates.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* List Table */}
      {isLoading ? (
        <TableSkeleton columns={7} rows={4} />
      ) : filteredRates.length === 0 ? (
        <div className="empty-section">
          <Tag size={32} />
          <p>{rates.length === 0 ? 'No rental rates configured for this property yet' : 'No rental rates match your filter'}</p>
        </div>
      ) : (
        <div className="rrs-table-wrap">
          <table className="rrs-table">
            <thead>
              <tr>
                <th>Rate Code</th>
                <th>Unit Type</th>
                <th>Floor</th>
                <th>Unit-Level</th>
                <th>C-Method</th>
                <th className="text-right">Rate</th>
                <th className="text-center" style={{ width: 96 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredRates.map((r) => (
                <tr key={r.id}>
                  <td>
                    <span className="rrs-code-badge">{r.rateCode}</span>
                  </td>
                  <td>{r.unitTypeName || r.unitType.replace(/_/g, ' ')}</td>
                  <td>{r.floorLabel || `Floor ${r.floorNumber}`}</td>
                  <td>{formatUnitLevel(r.unitLevel)}</td>
                  <td>
                    <span className={`rrs-method-pill ${r.cMethod === 'fixed' ? 'fixed' : ''}`}>
                      {formatCMethod(r.cMethod)}
                    </span>
                  </td>
                  <td className="text-right">
                    <span className="rrs-rate-val">
                      {Number(r.rate).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </span>
                    {property.currency && <span className="rrs-rate-cur">{property.currency}</span>}
                  </td>
                  <td className="text-center">
                    <PermissionGuard permission={['properties.update', 'unit.update']}>
                      <div className="rrs-actions">
                        <button
                          type="button"
                          className="rrs-action-btn"
                          title="Edit"
                          onClick={() => openEdit(r)}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="rrs-action-btn danger"
                          title="Delete"
                          onClick={() => handleDelete(r)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </PermissionGuard>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create / Edit Modal */}
      {showForm && (
        <div className="modal-overlay" onClick={closeForm}>
          <div className="modal-box rrs-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Tag size={16} style={{ color: 'var(--accent)' }} />
                {editing ? 'Edit Rental Rate' : 'New Rental Rate'}
              </h3>
              <button type="button" onClick={closeForm}><X size={18} /></button>
            </div>
            <form onSubmit={handleSubmit} noValidate>
              <div className="modal-body">
                <div className="rrs-form-grid">
                  {/* Rate Code */}
                  <div className="rrs-field">
                    <label>Rate Code *</label>
                    <input
                      placeholder="e.g. R001"
                      maxLength={50}
                      value={form.rateCode}
                      onChange={(e) => setForm({ ...form, rateCode: e.target.value })}
                      className={hasAttemptedSubmit && !form.rateCode.trim() ? 'input-error' : ''}
                    />
                    {hasAttemptedSubmit && !form.rateCode.trim() && (
                      <span className="rrs-field-error">Rate Code is required</span>
                    )}
                  </div>

                  {/* Floor */}
                  <div className="rrs-field">
                    <label>Floor *</label>
                    <select
                      value={form.floorNumber}
                      onChange={(e) => setForm({ ...form, floorNumber: e.target.value })}
                      className={hasAttemptedSubmit && !form.floorNumber ? 'input-error' : ''}
                    >
                      <option value="">Select floor…</option>
                      {floorOptions.map((f) => (
                        <option key={f.floorNumber} value={String(f.floorNumber)}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    {hasAttemptedSubmit && !form.floorNumber && (
                      <span className="rrs-field-error">Floor is required</span>
                    )}
                  </div>

                  {/* Unit Type */}
                  <div className="rrs-field">
                    <label>Unit Type *</label>
                    <select
                      value={form.unitType}
                      onChange={(e) => setForm({ ...form, unitType: e.target.value })}
                      className={hasAttemptedSubmit && !form.unitType ? 'input-error' : ''}
                    >
                      <option value="">Select unit type…</option>
                      {unitTypes.length > 0
                        ? ['residential', 'commercial', 'storage', 'parking'].map((cat) => {
                            const items = unitTypes.filter((t) => t.category === cat);
                            if (items.length === 0) return null;
                            return (
                              <optgroup key={cat} label={cat.charAt(0).toUpperCase() + cat.slice(1)}>
                                {items.map((t) => (
                                  <option key={t.id} value={t.code}>{t.name}</option>
                                ))}
                              </optgroup>
                            );
                          })
                        : ['studio', 'one_bedroom', 'two_bedroom', 'three_bedroom', 'penthouse', 'shop', 'office', 'warehouse'].map((t) => (
                            <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
                          ))}
                    </select>
                    {hasAttemptedSubmit && !form.unitType && (
                      <span className="rrs-field-error">Unit Type is required</span>
                    )}
                  </div>

                  {/* Unit-Level */}
                  <div className="rrs-field">
                    <label>Unit-Level</label>
                    <select
                      value={form.unitLevel}
                      onChange={(e) => setForm({ ...form, unitLevel: e.target.value })}
                    >
                      <option value="">-</option>
                      {UNIT_LEVEL_OPTIONS.map((lvl) => (
                        <option key={lvl} value={lvl}>{lvl}</option>
                      ))}
                    </select>
                  </div>

                  {/* C-Method */}
                  <div className="rrs-field">
                    <label>C-Method *</label>
                    <select
                      value={form.cMethod}
                      onChange={(e) => setForm({ ...form, cMethod: e.target.value })}
                    >
                      {C_METHOD_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* Rate */}
                  <div className="rrs-field">
                    <label>Rate {property.currency ? `(${property.currency}) ` : ''}*</label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      placeholder="e.g. 350000"
                      value={form.rate}
                      onChange={(e) => setForm({ ...form, rate: e.target.value })}
                      className={hasAttemptedSubmit && (form.rate === '' || Number(form.rate) < 0) ? 'input-error' : ''}
                    />
                    {hasAttemptedSubmit && (form.rate === '' || Number(form.rate) < 0) && (
                      <span className="rrs-field-error">Valid rate is required</span>
                    )}
                  </div>
                </div>

                <div className="rrs-hint-note">
                  Applies to matching <strong>existing units</strong> (after confirmation) and auto-fills <strong>new units</strong> created with the same Floor, Unit Type, and Unit-Level.
                </div>
              </div>

              <div className="modal-footer">
                <button type="button" className="btn-ghost" onClick={closeForm} disabled={saving}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Rate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
