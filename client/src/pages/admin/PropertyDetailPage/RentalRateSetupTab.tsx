import { useState, useMemo, useEffect } from 'react';
import { History, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import toast from 'react-hot-toast';
import {
  useGetRentalRateSetupsQuery,
  useGetRentalRateSetupHistoryQuery,
  useLazyGetMatchingUnitsCountQuery,
  useCreateRentalRateSetupMutation,
  useUpdateRentalRateSetupMutation,
  useGetFloorSetupsQuery,
  type RentalRateSetup,
  type RentalRateSetupHistory,
} from '../../../store/api/propertiesApi';
import { useGetUnitTypesQuery, unitsApi } from '../../../store/api/unitsApi';
import { useAppDispatch } from '../../../store';
import { useAlertDialog, useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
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

function formatRateDisplay(value: number): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function parseRateInput(raw: string): number {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return NaN;
  return Number(cleaned);
}

function formatRateTyping(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return '';
  const dotIdx = cleaned.indexOf('.');
  let intPart = dotIdx === -1 ? cleaned : cleaned.slice(0, dotIdx);
  const decPart =
    dotIdx === -1 ? null : cleaned.slice(dotIdx + 1).replace(/\./g, '').slice(0, 2);
  intPart = intPart.replace(/^0+(?=\d)/, '');
  const formattedInt = intPart
    ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : decPart !== null
      ? '0'
      : '';
  return decPart !== null ? `${formattedInt}.${decPart}` : formattedInt;
}

function formatHistoryDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatChangedBy(h: RentalRateSetupHistory): string {
  const p = h.changedByUser?.profile;
  const fullName = [p?.firstName, p?.lastName].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  if (h.changedByUser?.email) return h.changedByUser.email;
  return 'System';
}

export default function RentalRateSetupTab({ propertyId, property }: RentalRateSetupTabProps) {
  const dispatch = useAppDispatch();
  const alertDialog = useAlertDialog();
  const confirmDialog = useConfirm();
  const canEditRate = usePermission(['properties.update', 'unit.update']);

  const [viewMode, setViewMode] = useState<'list' | 'history'>('list');
  const [historySearch, setHistorySearch] = useState('');
  const [historyCodeFilter, setHistoryCodeFilter] = useState('');
  const [historyActionFilter, setHistoryActionFilter] = useState('');
  const historyPageSize = 25;
  const [historyPage, setHistoryPage] = useState(1);

  const { data: ratesData, isLoading } = useGetRentalRateSetupsQuery({ propertyId });
  const { data: historyData, isFetching: loadingHistory } = useGetRentalRateSetupHistoryQuery(
    { propertyId },
    { skip: viewMode !== 'history' },
  );
  const { data: floorsData } = useGetFloorSetupsQuery({ propertyId });
  const { data: unitTypesData } = useGetUnitTypesQuery();
  const [triggerCountMatchingUnits, { isFetching: checkingMatches }] = useLazyGetMatchingUnitsCountQuery();
  const [createRate, { isLoading: creating }] = useCreateRentalRateSetupMutation();
  const [updateRate, { isLoading: updating }] = useUpdateRentalRateSetupMutation();

  const rates = ratesData?.data || [];
  const historyList = historyData?.data || [];
  const floorSetups = floorsData?.data || [];
  const unitTypes = unitTypesData?.data || [];

  const historyRateCodes = useMemo(() => {
    const set = new Set<string>();
    historyList.forEach((h) => {
      if (h.rateCode) set.add(h.rateCode);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [historyList]);

  const historyFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'rateCode',
      label: 'Rate Code',
      options: historyRateCodes.map((code) => ({ value: code, label: code })),
    },
    {
      key: 'action',
      label: 'Action',
      options: [
        { value: 'create', label: 'Created' },
        { value: 'update', label: 'Updated' },
      ],
    },
  ], [historyRateCodes]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return historyList.filter((h) => {
      if (historyCodeFilter && h.rateCode !== historyCodeFilter) return false;
      if (historyActionFilter && h.action.toLowerCase() !== historyActionFilter) return false;
      if (!q) return true;
      return (
        h.rateCode.toLowerCase().includes(q) ||
        (h.unitTypeName || h.unitType).toLowerCase().includes(q) ||
        (h.floorLabel || '').toLowerCase().includes(q) ||
        formatUnitLevel(h.unitLevel).toLowerCase().includes(q) ||
        formatChangedBy(h).toLowerCase().includes(q)
      );
    });
  }, [historyList, historySearch, historyCodeFilter, historyActionFilter]);

  useEffect(() => {
    setHistoryPage(1);
  }, [historySearch, historyCodeFilter, historyActionFilter, historyPageSize, propertyId]);

  useEffect(() => {
    setViewMode('list');
  }, [propertyId]);

  const totalHistoryPages = Math.max(1, Math.ceil(filteredHistory.length / historyPageSize));
  const currentHistoryPage = Math.min(historyPage, totalHistoryPages);
  const paginatedHistory = filteredHistory.slice(
    (currentHistoryPage - 1) * historyPageSize,
    currentHistoryPage * historyPageSize,
  );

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

  const listFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'floor',
      label: 'Floor',
      options: floorOptions.map((f) => ({ value: String(f.floorNumber), label: f.label })),
    },
  ], [floorOptions]);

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
      rate: formatRateDisplay(Number(r.rate)),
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

  const handleRateBlur = () => {
    const parsed = parseRateInput(form.rate);
    if (Number.isFinite(parsed) && parsed >= 0) {
      setForm((prev) => ({ ...prev, rate: formatRateDisplay(parsed) }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);

    const rateCode = editing ? editing.rateCode : form.rateCode.trim();
    const floorNumber = Number(form.floorNumber);
    const rateNum = parseRateInput(form.rate);
    if (!rateCode || !form.unitType || !form.floorNumber || !Number.isInteger(floorNumber) || form.rate.trim() === '' || !Number.isFinite(rateNum) || rateNum < 0) {
      return;
    }

    const roundedRate = Math.round(rateNum * 100) / 100;
    const unitLevelPayload = form.unitLevel.trim() || null;

    // Check matching existing units first and confirm update (Decision 3.A)
    let matchingCount: number;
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
        `Found ${matchingCount} matching existing unit${matchingCount === 1 ? '' : 's'}. Save "${rateCode}" and update their Calculation (${formatCMethod(form.cMethod)}) and Rate (${formatRateDisplay(roundedRate)}${currencyText})? Existing active leases and billing schedules will not be changed.`,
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
      rate: roundedRate,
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
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(
        _errObj.data?.errors?.[0]?.message ||
          _errObj.data?.message ||
          `Failed to ${editing ? 'update' : 'create'} rental rate`,
      );
    }
  };

  const saving = creating || updating || checkingMatches;
  const parsedRateValue = parseRateInput(form.rate);
  const isRateInvalid = form.rate.trim() === '' || !Number.isFinite(parsedRateValue) || parsedRateValue < 0;

  const openHistory = () => {
    setViewMode('history');
  };

  const backToList = () => {
    setViewMode('list');
  };

  return (
    <div className="tab-section">
      <div className="ud-card-head" style={{ marginBottom: 14 }}>
        <div className="ud-card-head-left">
          <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>
            {viewMode === 'history' ? 'Rental Rate Update History' : 'Rental Rate Setup'}
          </h3>
          <span className="ud-count-pill">
            {viewMode === 'history' ? filteredHistory.length : filteredRates.length}
          </span>
        </div>
        <div className="pms-action-bar">
          {viewMode === 'history' ? (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={backToList}
            >
              List
            </button>
          ) : (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={openHistory}
            >
              History
            </button>
          )}
          <PermissionGuard permission={['properties.update', 'unit.update']}>
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={openCreate}>
              New
            </button>
          </PermissionGuard>
        </div>
      </div>

      {viewMode === 'list' ? (
        <>
          {/* Filter bar */}
          <div className="rrs-toolbar">
            <div className="rrs-filters">
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
              />
              <AddFilterBar
                fields={listFilterFields}
                values={{ floor: filterFloor }}
                onChange={(key, value) => {
                  if (key === 'floor') setFilterFloor(value);
                }}
                onClearAll={() => setFilterFloor('')}
              />
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {filteredRates.length} rate{filteredRates.length === 1 ? '' : 's'}
            </span>
          </div>

          {/* List Table */}
          {isLoading ? (
            <TableSkeleton columns={6} rows={4} />
          ) : filteredRates.length === 0 ? (
            <div className="empty-section">
              <p>{rates.length === 0 ? 'No rental rates configured for this property yet' : 'No rental rates match your filter'}</p>
            </div>
          ) : (
            <div className="rrs-table-wrap">
              <TableScrollWrapper>
              <table className="rrs-table">
                <thead>
                  <tr>
                    <th>Rate Code</th>
                    <th>Unit Type</th>
                    <th>Floor</th>
                    <th>Unit-Level</th>
                    <th>Calculation</th>
                    <th className="text-right">Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRates.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {canEditRate ? (
                          <button
                            type="button"
                            className="rrs-code-badge rrs-code-link"
                            title="Edit rental rate"
                            onClick={() => openEdit(r)}
                          >
                            {r.rateCode}
                          </button>
                        ) : (
                          <span className="rrs-code-badge">{r.rateCode}</span>
                        )}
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
                          {formatRateDisplay(Number(r.rate))}
                        </span>
                        {property.currency && <span className="rrs-rate-cur">{property.currency}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </TableScrollWrapper>
            </div>
          )}
        </>
      ) : (
        <>
          {/* History Search & Filter Bar (matching Currency Update History) */}
          <div className="rrs-toolbar">
            <div className="rrs-filters">
              <SearchInput
                value={historySearch}
                onChange={setHistorySearch}
              />
              <AddFilterBar
                fields={historyFilterFields}
                values={{
                  rateCode: historyCodeFilter,
                  action: historyActionFilter,
                }}
                onChange={(key, value) => {
                  if (key === 'rateCode') setHistoryCodeFilter(value);
                  else if (key === 'action') setHistoryActionFilter(value);
                }}
                onClearAll={() => {
                  setHistoryCodeFilter('');
                  setHistoryActionFilter('');
                }}
              />
            </div>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {filteredHistory.length} total update record{filteredHistory.length === 1 ? '' : 's'}
            </span>
          </div>

          {/* Property-wide Rental Rate Update History Table */}
          {loadingHistory && historyList.length === 0 ? (
            <TableSkeleton columns={8} rows={4} />
          ) : historyList.length === 0 ? (
            <div className="empty-section">
              <History size={32} />
              <p>No rental rate update history yet</p>
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="empty-section">
              <History size={32} />
              <p>No history records match your filters</p>
            </div>
          ) : (
            <div className="rrs-table-wrap">
              <TableScrollWrapper>
              <table className="rrs-table rrs-history-table">
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Rate Code</th>
                    <th>Floor / Unit Type</th>
                    <th>Action</th>
                    <th>Calculation</th>
                    <th className="text-right">Old Rate</th>
                    <th className="text-right">New Rate</th>
                    <th>Changed By</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedHistory.map((h) => {
                    const actionLower = (h.action || '').toLowerCase();
                    const calcChanged =
                      actionLower === 'update' &&
                      h.oldCMethod &&
                      h.newCMethod &&
                      h.oldCMethod !== h.newCMethod;
                    return (
                      <tr key={h.id}>
                        <td className="rrs-hist-date">{formatHistoryDateTime(h.changedAt)}</td>
                        <td>
                          <span className="rrs-code-badge">{h.rateCode}</span>
                        </td>
                        <td>
                          <div className="rrs-hist-meta">
                            <span>{h.floorLabel} · {h.unitTypeName}</span>
                            {h.unitLevel && (
                              <span className="rrs-hist-level">{formatUnitLevel(h.unitLevel)}</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className={`rrs-action-pill ${actionLower === 'create' ? 'created' : 'updated'}`}>
                            {actionLower === 'create' ? 'Created' : 'Updated'}
                          </span>
                        </td>
                        <td>
                          {calcChanged ? (
                            <span className="rrs-calc-diff">
                              <span className="rrs-calc-old">{formatCMethod(h.oldCMethod)}</span>
                              <span className="rrs-calc-arrow">→</span>
                              <span className={`rrs-method-pill ${h.newCMethod === 'fixed' ? 'fixed' : ''}`}>
                                {formatCMethod(h.newCMethod)}
                              </span>
                            </span>
                          ) : (
                            <span className={`rrs-method-pill ${(h.newCMethod || h.oldCMethod) === 'fixed' ? 'fixed' : ''}`}>
                              {formatCMethod(h.newCMethod || h.oldCMethod)}
                            </span>
                          )}
                        </td>
                        <td className="text-right">
                          {h.oldRate !== null && h.oldRate !== undefined ? (
                            <>
                              <span className="rrs-rate-val rrs-rate-old">{formatRateDisplay(Number(h.oldRate))}</span>
                              {property.currency && <span className="rrs-rate-cur">{property.currency}</span>}
                            </>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          )}
                        </td>
                        <td className="text-right">
                          {h.newRate !== null && h.newRate !== undefined ? (
                            <>
                              <span className="rrs-rate-val">{formatRateDisplay(Number(h.newRate))}</span>
                              {property.currency && <span className="rrs-rate-cur">{property.currency}</span>}
                            </>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>—</span>
                          )}
                        </td>
                        <td className="rrs-hist-user">{formatChangedBy(h)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </TableScrollWrapper>

              {filteredHistory.length > 25 && (
                <div className="rrs-pagination">
                  <div className="pagination-left">
                    <span className="page-info">{(currentHistoryPage - 1) * 25 + 1}–{Math.min(currentHistoryPage * 25, filteredHistory.length)} of {filteredHistory.length}</span>
                  </div>
                  <div className="rrs-page-btns">
                    <button
                      type="button"
                      disabled={currentHistoryPage === 1}
                      onClick={() => setHistoryPage((p) => p - 1)}
                      title="Previous page"
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <span className="rrs-page-num">
                      Page {currentHistoryPage} of {totalHistoryPages}
                    </span>
                    <button
                      type="button"
                      disabled={currentHistoryPage >= totalHistoryPages}
                      onClick={() => setHistoryPage((p) => p + 1)}
                      title="Next page"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Create / Edit Modal */}
      {showForm && (
        <div className="ud-modal-overlay" onClick={closeForm}>
          <div
            className="ud-modal-box"
            style={{ maxWidth: 560 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="rrs-modal-title"
          >
            <div className="ud-modal-head">
              <div>
                <h2 id="rrs-modal-title">{editing ? 'Edit Rental Rate' : 'New Rental Rate'}</h2>
                <p>Define rental rate rules by floor, unit type, and calculation method</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={closeForm} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="ud-modal-form" noValidate>
              <div className="ud-modal-body">
                <div className="ud-ov-row">
                  {/* Rate Code */}
                  <div className="ud-ov-field">
                    <label>Rate Code *</label>
                    <input
                      placeholder="e.g. R001"
                      maxLength={50}
                      value={form.rateCode}
                      disabled={Boolean(editing)}
                      onChange={(e) => {
                        if (editing) return;
                        setForm({ ...form, rateCode: e.target.value });
                      }}
                      className={`ud-ov-input${hasAttemptedSubmit && !form.rateCode.trim() ? ' input-error' : ''}`}
                      autoFocus={!editing}
                    />
                    {hasAttemptedSubmit && !form.rateCode.trim() && (
                      <span className="rrs-field-error">Rate Code is required</span>
                    )}
                  </div>

                  {/* Floor */}
                  <div className="ud-ov-field">
                    <label>Floor *</label>
                    <select
                      value={form.floorNumber}
                      onChange={(e) => setForm({ ...form, floorNumber: e.target.value })}
                      className={`ud-ov-input${hasAttemptedSubmit && !form.floorNumber ? ' input-error' : ''}`}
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
                </div>

                <div className="ud-ov-row">
                  {/* Unit Type */}
                  <div className="ud-ov-field">
                    <label>Unit Type *</label>
                    <select
                      value={form.unitType}
                      onChange={(e) => setForm({ ...form, unitType: e.target.value })}
                      className={`ud-ov-input${hasAttemptedSubmit && !form.unitType ? ' input-error' : ''}`}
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
                  <div className="ud-ov-field">
                    <label>Unit-Level</label>
                    <select
                      className="ud-ov-input"
                      value={form.unitLevel}
                      onChange={(e) => setForm({ ...form, unitLevel: e.target.value })}
                    >
                      <option value="">-</option>
                      {UNIT_LEVEL_OPTIONS.map((lvl) => (
                        <option key={lvl} value={lvl}>{lvl}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="ud-ov-row">
                  {/* Calculation */}
                  <div className="ud-ov-field">
                    <label>Calculation *</label>
                    <select
                      className="ud-ov-input"
                      value={form.cMethod}
                      onChange={(e) => setForm({ ...form, cMethod: e.target.value })}
                    >
                      {C_METHOD_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                  </div>

                  {/* Rate */}
                  <div className="ud-ov-field">
                    <label>Rate {property.currency ? `(${property.currency}) ` : ''}*</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="e.g. 350,000.00"
                      value={form.rate}
                      onChange={(e) => setForm({ ...form, rate: formatRateTyping(e.target.value) })}
                      onBlur={handleRateBlur}
                      className={`ud-ov-input rrs-rate-input${hasAttemptedSubmit && isRateInvalid ? ' input-error' : ''}`}
                    />
                    {hasAttemptedSubmit && isRateInvalid && (
                      <span className="rrs-field-error">Valid rate is required</span>
                    )}
                  </div>
                </div>

                <div className="rrs-hint-note">
                  Applies to matching <strong>existing units</strong> (after confirmation) and auto-fills <strong>new units</strong> created with the same Floor, Unit Type, and Unit-Level.
                </div>
              </div>

              <div className="ud-modal-footer">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeForm} disabled={saving}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={saving}>
                  {saving ? 'Saving…' : editing ? 'Save' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
