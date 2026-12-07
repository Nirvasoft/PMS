import { useState, useMemo, useEffect } from 'react';
import {
  SlidersHorizontal,
  History,
  Search,
  X,
  Eye,
  Check,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetFloorSetupsQuery,
  useGetChargeRateUpdateHistoryQuery,
  usePreviewChargeRateUpdateMutation,
  useApplyChargeRateUpdateMutation,
  type ChargeRateUpdateType,
  type ChargeRateCalcType,
  type ChargeRateUpdatePreview,
  type ChargeRateUpdateHistory,
} from '../../../store/api/propertiesApi';
import { useGetChargeTypesQuery } from '../../../store/api/billingApi';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import './ChargesRateUpdateTab.css';

interface ChargesRateUpdateTabProps {
  propertyId: string;
  property: { id: string; name: string; currency?: string | null };
}

const UPDATE_TYPE_OPTIONS: ReadonlyArray<{ value: ChargeRateUpdateType; label: string }> = [
  { value: 'amount_fixed', label: 'Amount Fixed' },
  { value: 'pct_decrease', label: '% Decrease' },
  { value: 'pct_increase', label: '% Increase' },
  { value: 'amount_increase', label: 'Amount Increase' },
  { value: 'amount_decrease', label: 'Amount Decrease' },
];

const CALCULATION_OPTIONS: ReadonlyArray<{ value: ChargeRateCalcType; label: string }> = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'per_sqft', label: 'Per SqFt' },
];

const UPDATE_TYPE_LABEL_MAP: Record<ChargeRateUpdateType, string> = {
  amount_fixed: 'Amount Fixed',
  pct_decrease: '% Decrease',
  pct_increase: '% Increase',
  amount_increase: 'Amount Increase',
  amount_decrease: 'Amount Decrease',
};

const CALC_LABEL_MAP: Record<ChargeRateCalcType, string> = {
  fixed: 'Fixed',
  per_sqft: 'Per SqFt',
};

function isPercentUpdateType(t: ChargeRateUpdateType): boolean {
  return t === 'pct_increase' || t === 'pct_decrease';
}

function formatNumber2(val: number): string {
  return Number(val).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatRateTyping(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return '';
  const dotIdx = cleaned.indexOf('.');
  let intPart = dotIdx === -1 ? cleaned : cleaned.slice(0, dotIdx);
  const decPart = dotIdx === -1 ? null : cleaned.slice(dotIdx + 1).replace(/\./g, '').slice(0, 2);
  intPart = intPart.replace(/^0+(?=\d)/, '');
  const formattedInt = intPart
    ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : decPart !== null
      ? '0'
      : '';
  return decPart !== null ? `${formattedInt}.${decPart}` : formattedInt;
}

function parseRateInput(raw: string): number {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return NaN;
  return Number(cleaned);
}

function formatDateTime(iso: string): string {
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

function formatChangedBy(h: ChargeRateUpdateHistory): string {
  const p = h.changedByUser?.profile;
  const fullName = [p?.firstName, p?.lastName].filter(Boolean).join(' ').trim();
  if (fullName) return fullName;
  return h.changedByUser?.email || '—';
}

function formatHistoryRate(h: ChargeRateUpdateHistory, currency: string): string {
  if (isPercentUpdateType(h.updateType)) {
    const sign = h.updateType === 'pct_decrease' ? '-' : '+';
    return `${sign}${formatNumber2(h.rateValue)}%`;
  }
  const suffix = h.calculationType === 'per_sqft' ? `${currency}/sqft` : currency;
  const prefix = h.updateType === 'amount_increase' ? '+' : h.updateType === 'amount_decrease' ? '-' : '';
  return `${prefix}${formatNumber2(h.rateValue)} ${suffix}`.trim();
}

export default function ChargesRateUpdateTab({ propertyId, property }: ChargesRateUpdateTabProps) {
  const canUpdate = usePermission('properties.update') || usePermission('unit.update');
  const currency = property.currency || 'MMK';

  const [viewMode, setViewMode] = useState<'form' | 'history'>('form');

  // Form state
  const [chargeTypeId, setChargeTypeId] = useState('');
  const [floorNumber, setFloorNumber] = useState('');
  const [updateType, setUpdateType] = useState<ChargeRateUpdateType>('amount_fixed');
  const [calculationType, setCalculationType] = useState<ChargeRateCalcType>('fixed');
  const [rateInput, setRateInput] = useState('');
  const [remarks, setRemarks] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Browse Charge Type modal state
  const [showBrowse, setShowBrowse] = useState(false);
  const [browseSearch, setBrowseSearch] = useState('');
  const [browseCategory, setBrowseCategory] = useState('');

  // Preview & Confirm state
  const [previewData, setPreviewData] = useState<ChargeRateUpdatePreview | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [previewPageSize, setPreviewPageSize] = useState(10);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // History filter & pagination state
  const [historySearch, setHistorySearch] = useState('');
  const [historyChargeFilter, setHistoryChargeFilter] = useState('');
  const [historyTypeFilter, setHistoryTypeFilter] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);

  // Data queries & mutations
  const { data: chargeTypesData } = useGetChargeTypesQuery({ propertyId });
  const { data: floorsData } = useGetFloorSetupsQuery({ propertyId });
  const { data: historyData, isFetching: isFetchingHistory } = useGetChargeRateUpdateHistoryQuery(propertyId);
  const [previewMutation, { isLoading: previewing }] = usePreviewChargeRateUpdateMutation();
  const [applyMutation, { isLoading: applying }] = useApplyChargeRateUpdateMutation();

  const eligibleChargeTypes = useMemo(() => {
    return (chargeTypesData?.data || [])
      .filter((ct) => {
        if (!ct.isActive) return false;
        const code = (ct.code || '').trim().toUpperCase();
        const cat = (ct.category || '').trim().toLowerCase();
        return code !== 'RENT' && cat !== 'rent';
      })
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  }, [chargeTypesData]);

  const selectedChargeType = useMemo(
    () => eligibleChargeTypes.find((ct) => ct.id === chargeTypeId) ?? null,
    [eligibleChargeTypes, chargeTypeId],
  );

  const browseCategories = useMemo(() => {
    const set = new Set<string>();
    eligibleChargeTypes.forEach((ct) => {
      if (ct.category) set.add(ct.category);
    });
    return Array.from(set).sort();
  }, [eligibleChargeTypes]);

  const filteredBrowseCharges = useMemo(() => {
    const q = browseSearch.trim().toLowerCase();
    return eligibleChargeTypes.filter((ct) => {
      if (browseCategory && ct.category !== browseCategory) return false;
      if (!q) return true;
      return (
        ct.code.toLowerCase().includes(q) ||
        ct.name.toLowerCase().includes(q) ||
        (ct.category || '').toLowerCase().includes(q)
      );
    });
  }, [eligibleChargeTypes, browseSearch, browseCategory]);

  const floors = useMemo(
    () => [...(floorsData?.data || [])].sort((a, b) => a.floorNumber - b.floorNumber),
    [floorsData],
  );

  // Clear preview whenever criteria inputs change
  useEffect(() => {
    setPreviewData(null);
    setPreviewPage(1);
  }, [chargeTypeId, floorNumber, updateType, calculationType, rateInput, propertyId]);

  const historyList = historyData?.data || [];
  const historyChargeOptions = useMemo(() => {
    const map = new Map<string, string>();
    historyList.forEach((h) => map.set(h.chargeTypeCode, `${h.chargeTypeCode} — ${h.chargeTypeName}`));
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [historyList]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return historyList.filter((h) => {
      if (historyChargeFilter && h.chargeTypeCode !== historyChargeFilter) return false;
      if (historyTypeFilter && h.updateType !== historyTypeFilter) return false;
      if (!q) return true;
      return (
        h.chargeTypeCode.toLowerCase().includes(q) ||
        h.chargeTypeName.toLowerCase().includes(q) ||
        (h.floorLabel || '').toLowerCase().includes(q) ||
        (h.remarks || '').toLowerCase().includes(q) ||
        formatChangedBy(h).toLowerCase().includes(q) ||
        UPDATE_TYPE_LABEL_MAP[h.updateType].toLowerCase().includes(q)
      );
    });
  }, [historyList, historySearch, historyChargeFilter, historyTypeFilter]);

  useEffect(() => {
    setHistoryPage(1);
  }, [historySearch, historyChargeFilter, historyTypeFilter, historyPageSize, propertyId]);

  const totalHistoryPages = Math.max(1, Math.ceil(filteredHistory.length / historyPageSize));
  const currentHistoryPage = Math.min(historyPage, totalHistoryPages);
  const paginatedHistory = filteredHistory.slice(
    (currentHistoryPage - 1) * historyPageSize,
    currentHistoryPage * historyPageSize,
  );

  const previewUnits = previewData?.units || [];
  const totalPreviewPages = Math.max(1, Math.ceil(previewUnits.length / previewPageSize));
  const currentPreviewPage = Math.min(previewPage, totalPreviewPages);
  const paginatedPreviewUnits = previewUnits.slice(
    (currentPreviewPage - 1) * previewPageSize,
    currentPreviewPage * previewPageSize,
  );

  const validateForm = (): { rateValue: number; floorNum: number | null } | null => {
    const errs: Record<string, string> = {};
    if (!chargeTypeId) errs.chargeTypeId = 'Please select a Charge Type';
    const rateValue = parseRateInput(rateInput);
    if (!Number.isFinite(rateValue) || rateValue < 0) {
      errs.rate = 'Please enter a valid rate';
    } else if (updateType !== 'amount_fixed' && rateValue <= 0) {
      errs.rate = 'Rate must be greater than 0';
    } else if (updateType === 'pct_decrease' && rateValue > 100) {
      errs.rate = '% Decrease cannot exceed 100%';
    }
    setErrors(errs);
    if (Object.keys(errs).length > 0) return null;
    const floorNum = floorNumber !== '' ? Number(floorNumber) : null;
    return { rateValue, floorNum };
  };

  const runPreview = async (): Promise<ChargeRateUpdatePreview | null> => {
    const valid = validateForm();
    if (!valid) return null;
    try {
      const res = await previewMutation({
        propertyId,
        data: {
          chargeTypeId,
          updateType,
          calculationType,
          rateValue: valid.rateValue,
          floorNumber: valid.floorNum,
        },
      }).unwrap();
      setPreviewData(res.data);
      setPreviewPage(1);
      return res.data;
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed to preview charge rate update');
      return null;
    }
  };

  const handleOpenConfirm = async () => {
    const latest = previewData ?? (await runPreview());
    if (!latest) return;
    if (latest.matchedUnitCount === 0) {
      toast.error(
        latest.skippedZeroAreaCount > 0
          ? `All ${latest.skippedZeroAreaCount} matching unit(s) have 0 SqFt area`
          : 'No units match the selected Charge Type and Calculation Method',
      );
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmApply = async (syncSchedules: boolean) => {
    const valid = validateForm();
    if (!valid) return;
    try {
      const res = await applyMutation({
        propertyId,
        data: {
          chargeTypeId,
          updateType,
          calculationType,
          rateValue: valid.rateValue,
          floorNumber: valid.floorNum,
          remarks: remarks.trim() || null,
          syncSchedules,
        },
      }).unwrap();
      const { unitsUpdated, schedulesSynced } = res.data;
      toast.success(
        syncSchedules && schedulesSynced > 0
          ? `Updated ${unitsUpdated} unit(s) and synced ${schedulesSynced} billing schedule(s)`
          : `Updated ${unitsUpdated} unit(s)`,
      );
      setConfirmOpen(false);
      setPreviewData(null);
      setRateInput('');
      setRemarks('');
    } catch (e: any) {
      toast.error(e?.data?.errors?.[0]?.message || 'Failed to update unit charges');
    }
  };

  const handleResetForm = () => {
    setChargeTypeId('');
    setFloorNumber('');
    setUpdateType('amount_fixed');
    setCalculationType('fixed');
    setRateInput('');
    setRemarks('');
    setErrors({});
    setPreviewData(null);
  };

  const rateUnitHint = isPercentUpdateType(updateType)
    ? '%'
    : calculationType === 'per_sqft'
      ? `${currency} / SqFt`
      : currency;

  const ratePlaceholder = isPercentUpdateType(updateType)
    ? 'e.g. 10'
    : calculationType === 'per_sqft'
      ? 'e.g. 500.00'
      : 'e.g. 50,000.00';

  return (
    <div className="cru-page">
      {/* Header */}
      <div className="cru-header">
        <div className="cru-title-group">
          <div className="cru-icon-badge">
            {viewMode === 'history' ? <History size={20} /> : <SlidersHorizontal size={20} />}
          </div>
          <div>
            <h3 className="cru-title">
              {viewMode === 'history' ? 'Charges Rate Update History' : 'Charges Rate Update'}
            </h3>
            <p className="cru-subtitle">
              {viewMode === 'history'
                ? `${filteredHistory.length} total update record${filteredHistory.length !== 1 ? 's' : ''}`
                : 'Bulk update existing unit charge amounts by Charge Type and Calculation Method'}
            </p>
          </div>
        </div>
        <div className="cru-header-actions">
          {viewMode === 'form' ? (
            <button
              type="button"
              className="btn btn-secondary cru-toggle-btn"
              onClick={() => setViewMode('history')}
            >
              <History size={14} /> History ({historyList.length})
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary cru-toggle-btn"
              onClick={() => setViewMode('form')}
            >
              <SlidersHorizontal size={14} /> Update Form
            </button>
          )}
        </div>
      </div>

      {viewMode === 'form' ? (
        <>
          {/* Update Form Card */}
          <div className="cru-form-card">
            <div className="cru-form-grid">
              {/* Charges Type with Browse List */}
              <div className="cru-field cru-field-full">
                <label>
                  Charges Type <span className="cru-req">*</span>
                </label>
                <div className="cru-browse-row">
                  <div
                    className={`cru-browse-display ${errors.chargeTypeId ? 'cru-input-error' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setBrowseSearch('');
                      setBrowseCategory('');
                      setShowBrowse(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setBrowseSearch('');
                        setBrowseCategory('');
                        setShowBrowse(true);
                      }
                    }}
                  >
                    {selectedChargeType ? (
                      <div className="cru-browse-selected">
                        <span className="cru-code-pill">{selectedChargeType.code}</span>
                        <span>{selectedChargeType.name}</span>
                        <span className="cru-calc-badge">{selectedChargeType.category}</span>
                      </div>
                    ) : (
                      <span className="cru-browse-placeholder">Click Browse to select a Charge Type…</span>
                    )}
                    {selectedChargeType && (
                      <button
                        type="button"
                        className="cru-clear-btn"
                        title="Clear Charge Type"
                        onClick={(e) => {
                          e.stopPropagation();
                          setChargeTypeId('');
                        }}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary cru-browse-btn"
                    onClick={() => {
                      setBrowseSearch('');
                      setBrowseCategory('');
                      setShowBrowse(true);
                    }}
                  >
                    <Search size={14} /> Browse
                  </button>
                </div>
                {errors.chargeTypeId && <span className="cru-error-text">{errors.chargeTypeId}</span>}
              </div>

              {/* Floor Filter (Optional) */}
              <div className="cru-field">
                <label>Floor (Optional)</label>
                <select value={floorNumber} onChange={(e) => setFloorNumber(e.target.value)}>
                  <option value="">All Floors</option>
                  {floors.map((f) => (
                    <option key={f.id} value={String(f.floorNumber)}>
                      {f.floorLabel}
                    </option>
                  ))}
                </select>
              </div>

              {/* Calculation Combo Box */}
              <div className="cru-field">
                <label>
                  Calculation <span className="cru-req">*</span>
                </label>
                <select
                  value={calculationType}
                  onChange={(e) => setCalculationType(e.target.value as ChargeRateCalcType)}
                >
                  {CALCULATION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Update Type Combo Box (5 options) */}
              <div className="cru-field">
                <label>
                  Update Type <span className="cru-req">*</span>
                </label>
                <select
                  value={updateType}
                  onChange={(e) => {
                    setUpdateType(e.target.value as ChargeRateUpdateType);
                    setErrors((prev) => ({ ...prev, rate: '' }));
                  }}
                >
                  {UPDATE_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Rate Text Box */}
              <div className="cru-field">
                <label>
                  Rate <span className="cru-req">*</span>
                </label>
                <div className="cru-rate-wrap">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={ratePlaceholder}
                    value={rateInput}
                    className={errors.rate ? 'cru-input-error' : ''}
                    onChange={(e) => {
                      setRateInput(formatRateTyping(e.target.value));
                      setErrors((prev) => ({ ...prev, rate: '' }));
                    }}
                  />
                  <span className="cru-rate-unit">{rateUnitHint}</span>
                </div>
                {errors.rate && <span className="cru-error-text">{errors.rate}</span>}
              </div>

              {/* Remarks */}
              <div className="cru-field cru-field-full">
                <label>Remarks (Optional)</label>
                <input
                  type="text"
                  maxLength={255}
                  placeholder="e.g. Annual maintenance rate adjustment"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                />
              </div>
            </div>

            <div className="cru-form-actions">
              <button type="button" className="btn btn-secondary" onClick={handleResetForm}>
                <RefreshCw size={14} /> Reset
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={previewing}
                onClick={runPreview}
              >
                <Eye size={14} /> {previewing ? 'Previewing…' : 'Preview'}
              </button>
              <PermissionGuard permission={['properties.update', 'unit.update']}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!canUpdate || previewing || applying}
                  onClick={handleOpenConfirm}
                >
                  <Check size={14} /> {applying ? 'Updating…' : 'Update Charges'}
                </button>
              </PermissionGuard>
            </div>
          </div>

          {/* Live Preview Results */}
          {previewData && (
            <div className="cru-preview-card">
              <div className="cru-preview-header">
                <h4 className="cru-preview-title">
                  Preview — {previewData.chargeType.code} ({previewData.chargeType.name})
                </h4>
                <div className="cru-chips">
                  <span className="cru-chip cru-chip--ok">
                    {previewData.matchedUnitCount} Unit{previewData.matchedUnitCount !== 1 ? 's' : ''} Matched
                  </span>
                  <span className="cru-chip cru-chip--info">
                    {previewData.affectedScheduleCount} Active/Confirmed Schedule{previewData.affectedScheduleCount !== 1 ? 's' : ''}
                  </span>
                  {previewData.skippedZeroAreaCount > 0 && (
                    <span className="cru-chip cru-chip--warn">
                      <AlertTriangle size={12} /> {previewData.skippedZeroAreaCount} Skipped (0 SqFt)
                    </span>
                  )}
                  {previewData.otherCalcCount > 0 && (
                    <span className="cru-chip cru-chip--muted">
                      {previewData.otherCalcCount} unit(s) use {previewData.calculationType === 'fixed' ? 'Per SqFt' : 'Fixed'} (excluded)
                    </span>
                  )}
                </div>
              </div>

              <div className="cru-table-wrap">
                <table className="cru-table">
                  <thead>
                    <tr>
                      <th>Unit #</th>
                      <th>Floor</th>
                      {previewData.calculationType === 'per_sqft' && <th className="text-right">Area (SqFt)</th>}
                      {previewData.calculationType === 'per_sqft' && <th className="text-right">Old Rate</th>}
                      {previewData.calculationType === 'per_sqft' && <th className="text-right">New Rate</th>}
                      <th className="text-right">Old Amount ({currency})</th>
                      <th className="text-right">New Amount ({currency})</th>
                      <th className="text-center">Active Schedules</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewUnits.length === 0 ? (
                      <tr>
                        <td colSpan={previewData.calculationType === 'per_sqft' ? 8 : 5} className="cru-empty">
                          No units match this Charge Type and Calculation Method.
                        </td>
                      </tr>
                    ) : (
                      paginatedPreviewUnits.map((u) => {
                        const schedCount = u.activeScheduleCount + u.confirmedScheduleCount;
                        return (
                          <tr key={u.unitChargeId}>
                            <td><span className="cru-code-pill">{u.unitNumber}</span></td>
                            <td>{u.floorLabel || '—'}</td>
                            {previewData.calculationType === 'per_sqft' && (
                              <td className="text-right cru-mono">{formatNumber2(u.areaSqft)}</td>
                            )}
                            {previewData.calculationType === 'per_sqft' && (
                              <td className="text-right cru-mono cru-amt-old">
                                {u.oldRate != null ? formatNumber2(u.oldRate) : '—'}
                              </td>
                            )}
                            {previewData.calculationType === 'per_sqft' && (
                              <td className="text-right cru-mono cru-amt-new">
                                {u.newRate != null ? formatNumber2(u.newRate) : '—'}
                              </td>
                            )}
                            <td className="text-right cru-mono cru-amt-old">{formatNumber2(u.oldAmount)}</td>
                            <td className="text-right cru-mono cru-amt-new">{formatNumber2(u.newAmount)}</td>
                            <td className="text-center">
                              {schedCount > 0 ? (
                                <span className="cru-chip cru-chip--info">
                                  {schedCount}{u.confirmedScheduleCount > 0 ? ` (${u.confirmedScheduleCount} confirmed)` : ''}
                                </span>
                              ) : (
                                <span style={{ color: 'var(--text-muted)' }}>—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>

                {previewUnits.length > 10 && (
                  <div className="cru-pagination">
                    <div className="cru-page-size">
                      <label htmlFor="cru-preview-size">Rows per page:</label>
                      <select
                        id="cru-preview-size"
                        value={previewPageSize}
                        onChange={(e) => {
                          setPreviewPageSize(Number(e.target.value));
                          setPreviewPage(1);
                        }}
                      >
                        <option value={10}>10</option>
                        <option value={25}>25</option>
                        <option value={50}>50</option>
                      </select>
                    </div>
                    <div className="cru-page-btns">
                      <button
                        type="button"
                        disabled={currentPreviewPage <= 1}
                        onClick={() => setPreviewPage((p) => p - 1)}
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <span>Page {currentPreviewPage} of {totalPreviewPages}</span>
                      <button
                        type="button"
                        disabled={currentPreviewPage >= totalPreviewPages}
                        onClick={() => setPreviewPage((p) => p + 1)}
                      >
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        /* ── History View (Currency Update History style) ── */
        <>
          <div className="cru-toolbar">
            <div className="cru-search-box">
              <Search size={14} />
              <input
                placeholder="Search charge, floor, remarks, user…"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
              />
              {historySearch && (
                <button
                  type="button"
                  className="cru-search-clear"
                  onClick={() => setHistorySearch('')}
                  title="Clear search"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <select
              className="cru-filter-select"
              value={historyChargeFilter}
              onChange={(e) => setHistoryChargeFilter(e.target.value)}
            >
              <option value="">All Charge Types</option>
              {historyChargeOptions.map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
            <select
              className="cru-filter-select"
              value={historyTypeFilter}
              onChange={(e) => setHistoryTypeFilter(e.target.value)}
            >
              <option value="">All Update Types</option>
              {UPDATE_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          <div className="cru-table-wrap">
            {isFetchingHistory && historyList.length === 0 ? (
              <TableSkeleton rows={5} cols={9} />
            ) : (
              <table className="cru-table">
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Charge Type</th>
                    <th>Floor</th>
                    <th>Update Type</th>
                    <th>Calculation</th>
                    <th className="text-right">Rate</th>
                    <th className="text-right">Units</th>
                    <th className="text-right">Schedules</th>
                    <th>Remarks</th>
                    <th>Changed By</th>
                  </tr>
                </thead>
                <tbody>
                  {historyList.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="cru-empty">No charge rate update history yet</td>
                    </tr>
                  ) : filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="cru-empty">No history records match your filters</td>
                    </tr>
                  ) : (
                    paginatedHistory.map((h) => (
                      <tr key={h.id}>
                        <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                          {formatDateTime(h.changedAt)}
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span className="cru-code-pill" style={{ width: 'fit-content' }}>{h.chargeTypeCode}</span>
                            <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{h.chargeTypeName}</span>
                          </div>
                        </td>
                        <td>{h.floorLabel || 'All Floors'}</td>
                        <td>
                          <span className={`cru-type-badge cru-type-badge--${h.updateType}`}>
                            {UPDATE_TYPE_LABEL_MAP[h.updateType] || h.updateType}
                          </span>
                        </td>
                        <td>
                          <span className="cru-calc-badge">
                            {CALC_LABEL_MAP[h.calculationType] || h.calculationType}
                          </span>
                        </td>
                        <td className="text-right cru-mono" style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                          {formatHistoryRate(h, currency)}
                        </td>
                        <td className="text-right cru-mono">{h.unitsUpdated}</td>
                        <td className="text-right cru-mono">
                          {h.syncSchedules ? h.schedulesSynced : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                        </td>
                        <td style={{ maxWidth: 200, color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                          {h.remarks || '—'}
                        </td>
                        <td style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                          {formatChangedBy(h)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {filteredHistory.length >= 10 && (
              <div className="cru-pagination">
                <div className="cru-page-size">
                  <label htmlFor="cru-history-size">Rows per page:</label>
                  <select
                    id="cru-history-size"
                    value={historyPageSize}
                    onChange={(e) => {
                      setHistoryPageSize(Number(e.target.value));
                      setHistoryPage(1);
                    }}
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>
                <div className="cru-page-btns">
                  <button
                    type="button"
                    disabled={currentHistoryPage <= 1}
                    onClick={() => setHistoryPage((p) => p - 1)}
                    title="Previous page"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span>Page {currentHistoryPage} of {totalHistoryPages}</span>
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
        </>
      )}

      {/* ── Browse Charge Types Modal ── */}
      {showBrowse && (
        <div className="modal-overlay" onClick={() => setShowBrowse(false)}>
          <div className="modal-box cru-browse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Browse Charge Types</h3>
              <button type="button" onClick={() => setShowBrowse(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="cru-browse-body">
              <div className="cru-toolbar">
                <div className="cru-search-box" style={{ maxWidth: 'none' }}>
                  <Search size={14} />
                  <input
                    autoFocus
                    placeholder="Search by code, name, or category…"
                    value={browseSearch}
                    onChange={(e) => setBrowseSearch(e.target.value)}
                  />
                  {browseSearch && (
                    <button
                      type="button"
                      className="cru-search-clear"
                      onClick={() => setBrowseSearch('')}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
                <select
                  className="cru-filter-select"
                  value={browseCategory}
                  onChange={(e) => setBrowseCategory(e.target.value)}
                >
                  <option value="">All Categories</option>
                  {browseCategories.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              <div className="cru-browse-list">
                <table className="cru-table" style={{ minWidth: 0 }}>
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Charge Name</th>
                      <th>Category</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBrowseCharges.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="cru-empty">No charge types found</td>
                      </tr>
                    ) : (
                      filteredBrowseCharges.map((ct) => (
                        <tr
                          key={ct.id}
                          className={`cru-browse-row-item ${ct.id === chargeTypeId ? 'is-selected' : ''}`}
                          onClick={() => {
                            setChargeTypeId(ct.id);
                            setErrors((prev) => ({ ...prev, chargeTypeId: '' }));
                            setShowBrowse(false);
                          }}
                        >
                          <td><span className="cru-code-pill">{ct.code}</span></td>
                          <td>{ct.name}</td>
                          <td><span className="cru-calc-badge">{ct.category}</span></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Confirm Apply Modal (4.A: Units Only vs Units & Active Billing Schedules) ── */}
      {confirmOpen && previewData && (
        <div className="modal-overlay" onClick={() => !applying && setConfirmOpen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
            <div className="modal-header">
              <h3>Confirm Charges Rate Update</h3>
              <button type="button" disabled={applying} onClick={() => setConfirmOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, fontSize: '0.88rem' }}>
                Apply this rate update to <strong>{previewData.matchedUnitCount}</strong> matching unit{previewData.matchedUnitCount !== 1 ? 's' : ''}?
              </p>

              <div className="cru-confirm-grid">
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Charge Type</span>
                  <span className="cru-confirm-val">{previewData.chargeType.code} — {previewData.chargeType.name}</span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Floor</span>
                  <span className="cru-confirm-val">{previewData.floorLabel || 'All Floors'}</span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Update Type</span>
                  <span className="cru-confirm-val">{UPDATE_TYPE_LABEL_MAP[previewData.updateType]}</span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Calculation &amp; Rate</span>
                  <span className="cru-confirm-val">
                    {CALC_LABEL_MAP[previewData.calculationType]} · {formatNumber2(previewData.rateValue)} {rateUnitHint}
                  </span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Units Affected</span>
                  <span className="cru-confirm-val">{previewData.matchedUnitCount}</span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Active / Confirmed Schedules</span>
                  <span className="cru-confirm-val">{previewData.affectedScheduleCount}</span>
                </div>
              </div>

              {previewData.affectedScheduleCount > 0 && (
                <div className="cru-confirm-note">
                  <strong>{previewData.affectedScheduleCount}</strong> active/confirmed billing schedule{previewData.affectedScheduleCount !== 1 ? 's' : ''} use this charge.
                  {previewData.confirmedScheduleCount > 0
                    ? ` (${previewData.confirmedScheduleCount} confirmed schedule(s) will reset to Active for re-review if synced.)`
                    : ''}
                </div>
              )}
            </div>
            <div className="modal-footer" style={{ flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                className="btn-ghost"
                disabled={applying}
                onClick={() => setConfirmOpen(false)}
              >
                Cancel
              </button>
              {previewData.affectedScheduleCount > 0 ? (
                <>
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={applying}
                    onClick={() => handleConfirmApply(false)}
                  >
                    Update Units Only
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={applying}
                    onClick={() => handleConfirmApply(true)}
                  >
                    {applying ? 'Updating…' : 'Update Units & Active Billing Schedules'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={applying}
                  onClick={() => handleConfirmApply(false)}
                >
                  {applying ? 'Updating…' : 'Update Units'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
