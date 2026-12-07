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
  Info,
  ListFilter,
  ArrowRight,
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
    const sign = h.updateType === 'pct_decrease' ? '−' : '+';
    return `${sign}${formatNumber2(h.rateValue)}%`;
  }
  const suffix = h.calculationType === 'per_sqft' ? `${currency}/SqFt` : currency;
  const prefix = h.updateType === 'amount_increase' ? '+' : h.updateType === 'amount_decrease' ? '−' : '';
  return `${prefix}${formatNumber2(h.rateValue)} ${suffix}`.trim();
}

function buildRuleDescription(
  calculationType: ChargeRateCalcType,
  updateType: ChargeRateUpdateType,
  rateInput: string,
  currency: string,
): { scope: string; formula: string } {
  const parsed = parseRateInput(rateInput);
  const hasVal = Number.isFinite(parsed) && parsed >= 0;
  const valStr = hasVal ? formatNumber2(parsed) : 'Rate';

  if (calculationType === 'per_sqft') {
    const rateExpr =
      updateType === 'amount_fixed'
        ? `${valStr} ${currency}/SqFt`
        : updateType === 'pct_increase'
          ? `Current Rate × (1 + ${valStr}%)`
          : updateType === 'pct_decrease'
            ? `Current Rate × (1 − ${valStr}%)`
            : updateType === 'amount_increase'
              ? `Current Rate + ${valStr} ${currency}/SqFt`
              : `Current Rate − ${valStr} ${currency}/SqFt`;
    return {
      scope: 'Existing Per SqFt unit charges only',
      formula: `New Rate = ${rateExpr}  →  New Amount = New Rate × Area (SqFt)`,
    };
  }

  const amtExpr =
    updateType === 'amount_fixed'
      ? `${valStr} ${currency}`
      : updateType === 'pct_increase'
        ? `Current Amount × (1 + ${valStr}%)`
        : updateType === 'pct_decrease'
          ? `Current Amount × (1 − ${valStr}%)`
          : updateType === 'amount_increase'
            ? `Current Amount + ${valStr} ${currency}`
            : `Current Amount − ${valStr} ${currency}`;
  return {
    scope: 'Existing Fixed unit charges only',
    formula: `New Amount = ${amtExpr}`,
  };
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
  const [syncSchedulesChoice, setSyncSchedulesChoice] = useState<boolean>(true);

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

  const previewTotals = useMemo(() => {
    let oldTotal = 0;
    let newTotal = 0;
    for (const u of previewUnits) {
      oldTotal += u.oldAmount;
      newTotal += u.newAmount;
    }
    return {
      oldTotal: Math.round(oldTotal * 100) / 100,
      newTotal: Math.round(newTotal * 100) / 100,
      diff: Math.round((newTotal - oldTotal) * 100) / 100,
    };
  }, [previewUnits]);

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
    setSyncSchedulesChoice(latest.affectedScheduleCount > 0);
    setConfirmOpen(true);
  };

  const handleConfirmApply = async () => {
    const valid = validateForm();
    if (!valid) return;
    const shouldSync = Boolean(previewData && previewData.affectedScheduleCount > 0 && syncSchedulesChoice);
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
          syncSchedules: shouldSync,
        },
      }).unwrap();
      const { unitsUpdated, schedulesSynced } = res.data;
      toast.success(
        shouldSync && schedulesSynced > 0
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

  const handleRateBlur = () => {
    const parsed = parseRateInput(rateInput);
    if (Number.isFinite(parsed) && parsed >= 0) {
      setRateInput(formatNumber2(parsed));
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
    ? '0.00'
    : calculationType === 'per_sqft'
      ? '500.00'
      : '50,000.00';

  const ruleSummary = buildRuleDescription(calculationType, updateType, rateInput, currency);

  return (
    <div className="tab-section cru-page">
      {/* Section Header matching sibling PropertyDetailPage tabs */}
      <div className="section-header">
        <h3 className="cru-section-title">
          {viewMode === 'history' ? (
            <>
              <History size={16} /> Charges Rate Update History
            </>
          ) : (
            <>
              <SlidersHorizontal size={16} /> Charges Rate Update
            </>
          )}
        </h3>
        <div className="cru-view-switcher" role="tablist" aria-label="Charges Rate Update Views">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'form'}
            className={`cru-switch-tab ${viewMode === 'form' ? 'active' : ''}`}
            onClick={() => setViewMode('form')}
          >
            <SlidersHorizontal size={13} /> Rate Update
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'history'}
            className={`cru-switch-tab ${viewMode === 'history' ? 'active' : ''}`}
            onClick={() => setViewMode('history')}
          >
            <History size={13} /> History
            <span className="cru-switch-count">{historyList.length}</span>
          </button>
        </div>
      </div>

      {viewMode === 'form' ? (
        <>
          {/* Structured Update Form Card */}
          <div className="cru-form-card">
            {/* Step 1: Target Selection */}
            <div className="cru-form-section">
              <div className="cru-section-label">
                <span className="cru-step-num">1</span>
                <span>Target Selection</span>
              </div>
              <div className="cru-grid-target">
                <div className="cru-field">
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
                          <span className="cru-selected-name">{selectedChargeType.name}</span>
                          <span className="cru-cat-pill">{selectedChargeType.category}</span>
                        </div>
                      ) : (
                        <span className="cru-browse-placeholder">Select a Charge Type…</span>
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
                      className="btn-secondary cru-browse-btn"
                      onClick={() => {
                        setBrowseSearch('');
                        setBrowseCategory('');
                        setShowBrowse(true);
                      }}
                    >
                      <ListFilter size={14} /> Browse
                    </button>
                  </div>
                  {errors.chargeTypeId && <span className="cru-error-text">{errors.chargeTypeId}</span>}
                </div>

                <div className="cru-field">
                  <label>Floor</label>
                  <select value={floorNumber} onChange={(e) => setFloorNumber(e.target.value)}>
                    <option value="">All Floors</option>
                    {floors.map((f) => (
                      <option key={f.id} value={String(f.floorNumber)}>
                        {f.floorLabel}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Step 2: Rate Calculation */}
            <div className="cru-form-section">
              <div className="cru-section-label">
                <span className="cru-step-num">2</span>
                <span>Rate Adjustment</span>
              </div>
              <div className="cru-grid-rule">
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

                <div className="cru-field">
                  <label>
                    Rate <span className="cru-req">*</span>
                  </label>
                  <div className={`cru-rate-group ${errors.rate ? 'cru-input-error' : ''}`}>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder={ratePlaceholder}
                      value={rateInput}
                      onChange={(e) => {
                        setRateInput(formatRateTyping(e.target.value));
                        setErrors((prev) => ({ ...prev, rate: '' }));
                      }}
                      onBlur={handleRateBlur}
                    />
                    <span className="cru-rate-addon">{rateUnitHint}</span>
                  </div>
                  {errors.rate && <span className="cru-error-text">{errors.rate}</span>}
                </div>
              </div>

              {/* Live Calculation Rule Strip */}
              <div className="cru-rule-banner">
                <Info size={14} className="cru-rule-icon" />
                <div className="cru-rule-text">
                  <strong>{ruleSummary.scope}:</strong>{' '}
                  <span className="cru-rule-formula">{ruleSummary.formula}</span>
                </div>
              </div>
            </div>

            {/* Step 3: Remarks & Footer Actions */}
            <div className="cru-form-footer">
              <div className="cru-field cru-remarks-field">
                <label>Remarks (Optional)</label>
                <input
                  type="text"
                  maxLength={255}
                  placeholder="e.g. Annual service charge rate adjustment"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                />
              </div>
              <div className="cru-action-btns">
                <button type="button" className="btn-ghost cru-btn" onClick={handleResetForm}>
                  <RefreshCw size={14} /> Reset
                </button>
                <button
                  type="button"
                  className="btn-secondary cru-btn"
                  disabled={previewing}
                  onClick={runPreview}
                >
                  <Eye size={14} /> {previewing ? 'Previewing…' : 'Preview'}
                </button>
                <PermissionGuard permission={['properties.update', 'unit.update']}>
                  <button
                    type="button"
                    className="btn btn-primary cru-btn"
                    disabled={!canUpdate || previewing || applying}
                    onClick={handleOpenConfirm}
                  >
                    <Check size={14} /> {applying ? 'Updating…' : 'Update Charges'}
                  </button>
                </PermissionGuard>
              </div>
            </div>
          </div>

          {/* Live Preview Results */}
          {previewData && (
            <div className="cru-preview-card">
              <div className="cru-preview-header">
                <div>
                  <h4 className="cru-preview-title">
                    Preview — <span className="cru-code-pill">{previewData.chargeType.code}</span>{' '}
                    {previewData.chargeType.name}
                  </h4>
                  <p className="cru-preview-meta">
                    {previewData.floorLabel || 'All Floors'} · {CALC_LABEL_MAP[previewData.calculationType]} ·{' '}
                    {UPDATE_TYPE_LABEL_MAP[previewData.updateType]} ({formatNumber2(previewData.rateValue)}{' '}
                    {rateUnitHint})
                  </p>
                </div>
              </div>

              {/* Preview Summary Metrics */}
              <div className="cru-kpi-grid">
                <div className="cru-kpi-box">
                  <span className="cru-kpi-label">Matched Units</span>
                  <span className="cru-kpi-val cru-kpi-val--accent">{previewData.matchedUnitCount}</span>
                </div>
                <div className="cru-kpi-box">
                  <span className="cru-kpi-label">Current Total ({currency})</span>
                  <span className="cru-kpi-val cru-mono">{formatNumber2(previewTotals.oldTotal)}</span>
                </div>
                <div className="cru-kpi-box">
                  <span className="cru-kpi-label">New Total ({currency})</span>
                  <span className="cru-kpi-val cru-mono">
                    {formatNumber2(previewTotals.newTotal)}
                    <span
                      className={`cru-delta-inline ${
                        previewTotals.diff > 0 ? 'up' : previewTotals.diff < 0 ? 'down' : 'flat'
                      }`}
                    >
                      {previewTotals.diff > 0
                        ? `+${formatNumber2(previewTotals.diff)}`
                        : previewTotals.diff < 0
                          ? `−${formatNumber2(Math.abs(previewTotals.diff))}`
                          : '0.00'}
                    </span>
                  </span>
                </div>
                <div className="cru-kpi-box">
                  <span className="cru-kpi-label">Active / Confirmed Schedules</span>
                  <span className="cru-kpi-val cru-kpi-val--info">
                    {previewData.affectedScheduleCount}
                    {previewData.confirmedScheduleCount > 0 && (
                      <span className="cru-kpi-sub">({previewData.confirmedScheduleCount} confirmed)</span>
                    )}
                  </span>
                </div>
              </div>

              {(previewData.skippedZeroAreaCount > 0 || previewData.otherCalcCount > 0) && (
                <div className="cru-notices-row">
                  {previewData.skippedZeroAreaCount > 0 && (
                    <span className="cru-notice cru-notice--warn">
                      <AlertTriangle size={13} /> {previewData.skippedZeroAreaCount} unit(s) skipped (Area is 0 SqFt)
                    </span>
                  )}
                  {previewData.otherCalcCount > 0 && (
                    <span className="cru-notice cru-notice--muted">
                      <Info size={13} /> {previewData.otherCalcCount} unit(s) use{' '}
                      {previewData.calculationType === 'fixed' ? 'Per SqFt' : 'Fixed'} calculation and are excluded
                    </span>
                  )}
                </div>
              )}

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
                      <th className="text-right">Change</th>
                      <th className="text-center">Schedules</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewUnits.length === 0 ? (
                      <tr>
                        <td
                          colSpan={previewData.calculationType === 'per_sqft' ? 9 : 6}
                          className="cru-empty"
                        >
                          No units match this Charge Type and Calculation Method.
                        </td>
                      </tr>
                    ) : (
                      paginatedPreviewUnits.map((u) => {
                        const schedCount = u.activeScheduleCount + u.confirmedScheduleCount;
                        const diff = Math.round((u.newAmount - u.oldAmount) * 100) / 100;
                        return (
                          <tr key={u.unitChargeId}>
                            <td>
                              <span className="cru-code-pill">{u.unitNumber}</span>
                            </td>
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
                            <td className="text-right cru-mono">
                              <span className={`cru-diff-pill ${diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat'}`}>
                                {diff > 0
                                  ? `+${formatNumber2(diff)}`
                                  : diff < 0
                                    ? `−${formatNumber2(Math.abs(diff))}`
                                    : '0.00'}
                              </span>
                            </td>
                            <td className="text-center">
                              {schedCount > 0 ? (
                                <span className="cru-sched-pill synced">
                                  {schedCount}
                                  {u.confirmedScheduleCount > 0 ? ` (${u.confirmedScheduleCount} conf.)` : ''}
                                </span>
                              ) : (
                                <span className="cru-muted">—</span>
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
                        title="Previous page"
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <span>
                        Page {currentPreviewPage} of {totalPreviewPages}
                      </span>
                      <button
                        type="button"
                        disabled={currentPreviewPage >= totalPreviewPages}
                        onClick={() => setPreviewPage((p) => p + 1)}
                        title="Next page"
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
          <div className="cru-toolbar-row">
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
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                className="cru-filter-select"
                value={historyTypeFilter}
                onChange={(e) => setHistoryTypeFilter(e.target.value)}
              >
                <option value="">All Update Types</option>
                {UPDATE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <span className="cru-record-count">
              {filteredHistory.length} update record{filteredHistory.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="cru-table-wrap">
            {isFetchingHistory && historyList.length === 0 ? (
              <TableSkeleton rows={5} columns={10} />
            ) : (
              <table className="cru-table cru-history-table">
                <thead>
                  <tr>
                    <th>Date &amp; Time</th>
                    <th>Charge Type</th>
                    <th>Floor</th>
                    <th>Calculation</th>
                    <th>Update Type</th>
                    <th className="text-right">Rate</th>
                    <th className="text-right">Units</th>
                    <th className="text-center">Schedules</th>
                    <th>Remarks</th>
                    <th>Changed By</th>
                  </tr>
                </thead>
                <tbody>
                  {historyList.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="cru-empty">
                        No charge rate update history yet
                      </td>
                    </tr>
                  ) : filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="cru-empty">
                        No history records match your filters
                      </td>
                    </tr>
                  ) : (
                    paginatedHistory.map((h) => (
                      <tr key={h.id}>
                        <td className="cru-hist-date">{formatDateTime(h.changedAt)}</td>
                        <td>
                          <div className="cru-hist-charge">
                            <span className="cru-code-pill">{h.chargeTypeCode}</span>
                            <span className="cru-hist-charge-name">{h.chargeTypeName}</span>
                          </div>
                        </td>
                        <td>
                          {h.floorLabel ? (
                            <span>{h.floorLabel}</span>
                          ) : (
                            <span className="cru-muted">All Floors</span>
                          )}
                        </td>
                        <td>
                          <span className={`cru-calc-pill ${h.calculationType}`}>
                            {CALC_LABEL_MAP[h.calculationType] || h.calculationType}
                          </span>
                        </td>
                        <td>
                          <span className={`cru-type-badge cru-type-badge--${h.updateType}`}>
                            {UPDATE_TYPE_LABEL_MAP[h.updateType] || h.updateType}
                          </span>
                        </td>
                        <td className="text-right cru-mono cru-hist-rate">
                          {formatHistoryRate(h, currency)}
                        </td>
                        <td className="text-right cru-mono cru-hist-units">{h.unitsUpdated}</td>
                        <td className="text-center">
                          {h.syncSchedules ? (
                            <span className="cru-sched-pill synced">Synced ({h.schedulesSynced})</span>
                          ) : (
                            <span className="cru-sched-pill units-only">Units Only</span>
                          )}
                        </td>
                        <td className="cru-hist-remarks">{h.remarks || '—'}</td>
                        <td className="cru-hist-user">{formatChangedBy(h)}</td>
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
                  <span>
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
        </>
      )}

      {/* ── Browse Charge Types Modal ── */}
      {showBrowse && (
        <div className="modal-overlay" onClick={() => setShowBrowse(false)}>
          <div className="modal-box cru-browse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="cru-modal-title">
                <ListFilter size={16} /> Browse Charge Types
              </h3>
              <button type="button" onClick={() => setShowBrowse(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="cru-browse-body">
              <div className="cru-toolbar">
                <div className="cru-search-box cru-search-box--full">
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
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="cru-browse-list">
                <table className="cru-table cru-table--compact">
                  <thead>
                    <tr>
                      <th style={{ width: '24%' }}>Code</th>
                      <th>Charge Name</th>
                      <th style={{ width: '22%' }}>Category</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredBrowseCharges.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="cru-empty">
                          No charge types found
                        </td>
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
                          <td>
                            <span className="cru-code-pill">{ct.code}</span>
                          </td>
                          <td className="cru-browse-name">{ct.name}</td>
                          <td>
                            <span className="cru-cat-pill">{ct.category}</span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="cru-browse-hint">
                Showing {filteredBrowseCharges.length} active charge type{filteredBrowseCharges.length === 1 ? '' : 's'}{' '}
                (excluding Base Rent)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Confirm Apply Modal ── */}
      {confirmOpen && previewData && (
        <div className="modal-overlay" onClick={() => !applying && setConfirmOpen(false)}>
          <div className="modal-box cru-confirm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="cru-modal-title">
                <SlidersHorizontal size={16} /> Confirm Charges Rate Update
              </h3>
              <button
                type="button"
                disabled={applying}
                onClick={() => setConfirmOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="cru-confirm-grid">
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Charge Type</span>
                  <span className="cru-confirm-val">
                    {previewData.chargeType.code} — {previewData.chargeType.name}
                  </span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Floor</span>
                  <span className="cru-confirm-val">{previewData.floorLabel || 'All Floors'}</span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Calculation</span>
                  <span className="cru-confirm-val">{CALC_LABEL_MAP[previewData.calculationType]}</span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Adjustment</span>
                  <span className="cru-confirm-val">
                    {UPDATE_TYPE_LABEL_MAP[previewData.updateType]} · {formatNumber2(previewData.rateValue)}{' '}
                    {rateUnitHint}
                  </span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Units Affected</span>
                  <span className="cru-confirm-val">{previewData.matchedUnitCount} unit(s)</span>
                </div>
                <div className="cru-confirm-item">
                  <span className="cru-confirm-label">Total Amount Impact ({currency})</span>
                  <span className="cru-confirm-val cru-mono cru-impact-line">
                    {formatNumber2(previewTotals.oldTotal)} <ArrowRight size={12} />{' '}
                    {formatNumber2(previewTotals.newTotal)}
                  </span>
                </div>
              </div>

              {previewData.affectedScheduleCount > 0 ? (
                <div className="cru-scope-choices">
                  <div className="cru-scope-heading">
                    Billing Schedules Scope ({previewData.affectedScheduleCount} active/confirmed found)
                  </div>
                  <label
                    className={`cru-choice-card ${syncSchedulesChoice ? 'is-active' : ''}`}
                  >
                    <input
                      type="radio"
                      name="cru-sync-choice"
                      checked={syncSchedulesChoice}
                      onChange={() => setSyncSchedulesChoice(true)}
                    />
                    <div className="cru-choice-content">
                      <span className="cru-choice-title">Update Units &amp; Active Billing Schedules</span>
                      <span className="cru-choice-desc">
                        Updates {previewData.matchedUnitCount} unit(s) and syncs {previewData.affectedScheduleCount}{' '}
                        active/confirmed billing schedule(s).
                        {previewData.confirmedScheduleCount > 0
                          ? ` ${previewData.confirmedScheduleCount} confirmed schedule(s) will reset to Active for re-review.`
                          : ''}
                      </span>
                    </div>
                  </label>

                  <label
                    className={`cru-choice-card ${!syncSchedulesChoice ? 'is-active' : ''}`}
                  >
                    <input
                      type="radio"
                      name="cru-sync-choice"
                      checked={!syncSchedulesChoice}
                      onChange={() => setSyncSchedulesChoice(false)}
                    />
                    <div className="cru-choice-content">
                      <span className="cru-choice-title">Update Units Only</span>
                      <span className="cru-choice-desc">
                        Updates unit charge setup only. Existing active/confirmed billing schedules stay unchanged.
                      </span>
                    </div>
                  </label>
                </div>
              ) : (
                <div className="cru-confirm-info">
                  <Info size={14} /> No active/confirmed billing schedules are affected. This will update{' '}
                  <strong>{previewData.matchedUnitCount}</strong> unit charge record(s).
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn-ghost"
                disabled={applying}
                onClick={() => setConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={applying}
                onClick={handleConfirmApply}
              >
                <Check size={14} /> {applying ? 'Updating…' : 'Confirm Update'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
