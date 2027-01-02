import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetMeterSetupsQuery, useCreateMeterSetupMutation, useUpdateMeterSetupMutation, useDeleteMeterSetupMutation,
  useGetChargeTypesQuery, useGetCurrencyRatesQuery,
  type MeterSetup,
} from '../../../store/api/billingApi';
import { useGetPropertiesQuery, useGetFloorSetupsQuery, useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { Gauge, X, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAlertDialog, useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import { ChargeTypeBrowser } from '../../../components/common/ChargeTypeBrowser';
import toast from 'react-hot-toast';
import './BillingPage.css';

const METER_SETUP_COLUMNS: TableColumnDef[] = [
  { key: 'meterNo',        label: 'Meter No',                      required: true },
  { key: 'meterType',      label: 'Meter Type' },
  { key: 'floor',          label: 'Floor Label' },
  { key: 'category',       label: 'Category' },
  { key: 'chargeType',     label: 'Charge Type' },
  { key: 'rate',           label: 'Rate' },
  { key: 'maintenanceFee', label: 'Maintenance Fee / Total Watt' },
  { key: 'usageType',      label: 'Usage Type' },
];

const METER_SETUP_COL_META: Record<string, { align?: 'right' }> = {
  rate:           { align: 'right' },
  maintenanceFee: { align: 'right' },
};

export const METER_TYPES = [
  { value: 'mepe', label: 'MEPE Meter' },
  { value: 'sub_meter', label: 'Sub Meter' },
  { value: 'ct_meter', label: 'CT Meter' },
  { value: 'water_meter', label: 'Water Meter' },
  { value: 'lighting', label: 'Lighting Meter' },
] as const;

export const CATEGORIES = [
  { value: 'lighting', label: 'Lighting' },
  { value: 'water', label: 'Water' },
  { value: 'aircon', label: 'AirCon' },
  { value: 'aircon_lighting', label: 'Aircon/Lighting' },
  { value: 'lighting_telenor', label: 'Lighting(Telenor)' },
] as const;

const USAGE_TYPES = [
  { value: 'tenant_used', label: 'TenantUsed' },
  { value: 'common_used', label: 'CommonUsed' },
  { value: 'office_used', label: 'OfficeUsed' },
] as const;

const CALCULATION_TYPES = [
  { value: 'per_unit', label: 'Per Unit' },
  { value: 'fixed', label: 'Fixed' },
] as const;

const labelFor = (opts: readonly { value: string; label: string }[], value: string) =>
  opts.find((o) => o.value === value)?.label || value;

export default function MeterSetupPage() {
  const navigate = useNavigate();
  const searchPropertyId = useSelectedPropertyFilter();
  const tableSettings = useTableSettings('billing_meter_setup_list', METER_SETUP_COLUMNS);
  const visibleColumns = useMemo(
    () =>
      tableSettings.visibleKeys
        .map((k) => METER_SETUP_COLUMNS.find((c) => c.key === k))
        .filter((c): c is TableColumnDef => Boolean(c)),
    [tableSettings.visibleKeys],
  );
  const { data: metersData, isFetching } = useGetMeterSetupsQuery();
  const { data: propertiesData } = useGetPropertiesQuery({ limit: 100 });
  // /properties requires properties.read, which a billing-only role may lack — use the
  // permission-free /properties/my-scope endpoint so the locked field still resolves
  // a name instead of silently rendering as unselected. See useSelectedPropertyId.ts.
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const scopeProperties = scopeData?.data || [];
  const [createMeterSetup, { isLoading: creating }] = useCreateMeterSetupMutation();
  const [updateMeterSetup, { isLoading: updating }] = useUpdateMeterSetupMutation();
  const [deleteMeterSetup] = useDeleteMeterSetupMutation();
  const alertDialog = useAlertDialog();
  const confirmDialog = useConfirm();
  const canEditMeter = usePermission('meter.update');

  const meters = metersData?.data || [];
  const properties = propertiesData?.data || [];

  // ── Search & Filters ────────────────────────────────
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFloorId, setSearchFloorId] = useState('');
  const [filterMeterType, setFilterMeterType] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterChargeTypeId, setFilterChargeTypeId] = useState('');

  const defaultPropertyId = searchPropertyId || properties[0]?.id || scopeProperties[0]?.id || '';
  const { data: chargeTypesData } = useGetChargeTypesQuery(
    defaultPropertyId ? { propertyId: defaultPropertyId } : undefined,
  );
  const chargeTypes = chargeTypesData?.data || [];

  const { data: currencyRatesData } = useGetCurrencyRatesQuery();
  const baseCurrencyByProperty = new Map<string, string>();
  for (const cr of currencyRatesData?.data || []) {
    if (cr.isBaseCurrency) {
      baseCurrencyByProperty.set(cr.propertyId, cr.currency);
    } else if (!baseCurrencyByProperty.has(cr.propertyId) && cr.baseCurrency) {
      baseCurrencyByProperty.set(cr.propertyId, cr.baseCurrency);
    }
  }

  const { data: searchFloorsData } = useGetFloorSetupsQuery(
    defaultPropertyId ? { propertyId: defaultPropertyId } : undefined,
    { skip: !defaultPropertyId }
  );
  const searchFloors = searchFloorsData?.data || [];

  const meterFilterFields = useMemo<FilterFieldDef[]>(() => [
    ...(defaultPropertyId && searchFloors.length > 0
      ? [{
          key: 'floorId',
          label: 'Floor',
          options: searchFloors.map((f) => ({ value: f.id, label: f.floorLabel })),
        }]
      : []),
    {
      key: 'meterType',
      label: 'Meter Type',
      options: METER_TYPES.map((t) => ({ value: t.value, label: t.label })),
    },
    {
      key: 'category',
      label: 'Category',
      options: CATEGORIES.map((c) => ({ value: c.value, label: c.label })),
    },
    ...(chargeTypes.length > 0
      ? [{
          key: 'chargeTypeId',
          label: 'Charge Type',
          searchable: true,
          options: chargeTypes.map((ct) => ({ value: ct.id, label: ct.name })),
        }]
      : []),
  ], [defaultPropertyId, searchFloors, chargeTypes]);

  // Floor filter resets whenever the sidebar's Active Property changes.
  useEffect(() => { setSearchFloorId(''); }, [searchPropertyId]);

  const filteredMeters = meters.filter((m) => {
    const q = searchQuery.toLowerCase().trim();
    if (searchPropertyId && m.propertyId !== searchPropertyId) return false;
    if (searchFloorId && m.floorId !== searchFloorId) return false;
    if (filterMeterType && m.meterType !== filterMeterType) return false;
    if (filterCategory && m.category !== filterCategory) return false;
    if (filterChargeTypeId && m.chargeTypeId !== filterChargeTypeId) return false;
    if (!q) return true;
    return (
      m.property.name.toLowerCase().includes(q) ||
      (m.floor?.floorLabel ?? '').toLowerCase().includes(q) ||
      m.meterNo.toLowerCase().includes(q) ||
      labelFor(METER_TYPES, m.meterType).toLowerCase().includes(q) ||
      (m.chargeType?.name ?? '').toLowerCase().includes(q)
    );
  });

  // ── Pagination & Sorting ─────────────────────────────
  const [page, setPage] = useState(1);
  const pageSize = 25;
  type MeterSetupSortField = 'meterNo' | 'meterType' | 'floor' | 'category' | 'chargeType' | 'rate' | 'maintenanceFee' | 'usageType';
  const [sortState, setSortState] = useState<SortState<MeterSetupSortField> | null>(null);
  const handleToggleSort = (field: MeterSetupSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  useEffect(() => {
    setPage(1);
  }, [searchQuery, searchPropertyId, searchFloorId, filterMeterType, filterCategory, filterChargeTypeId, pageSize]);

  const sortedMeters = useMemo(() => {
    if (!sortState) return filteredMeters;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...filteredMeters].sort((a, b) => {
      switch (sortState.field) {
        case 'meterNo':
          return (a.meterNo || '').localeCompare(b.meterNo || '', undefined, { numeric: true }) * dir;
        case 'meterType':
          return labelFor(METER_TYPES, a.meterType).localeCompare(labelFor(METER_TYPES, b.meterType)) * dir;
        case 'floor': {
          const fa = a.floor?.floorNumber ?? Number.MAX_SAFE_INTEGER;
          const fb = b.floor?.floorNumber ?? Number.MAX_SAFE_INTEGER;
          if (fa !== fb) return (fa - fb) * dir;
          return (a.floor?.floorLabel || '').localeCompare(b.floor?.floorLabel || '') * dir;
        }
        case 'category':
          return labelFor(CATEGORIES, a.category).localeCompare(labelFor(CATEGORIES, b.category)) * dir;
        case 'chargeType':
          return (a.chargeType?.name || '').localeCompare(b.chargeType?.name || '') * dir;
        case 'rate':
          return ((Number(a.rate) || 0) - (Number(b.rate) || 0)) * dir;
        case 'maintenanceFee':
          return ((Number(a.maintenanceFee) || 0) - (Number(b.maintenanceFee) || 0)) * dir;
        case 'usageType':
          return labelFor(USAGE_TYPES, a.usageType || '').localeCompare(labelFor(USAGE_TYPES, b.usageType || '')) * dir;
        default:
          return 0;
      }
    });
  }, [filteredMeters, sortState]);

  const totalPages = Math.max(1, Math.ceil(sortedMeters.length / pageSize));
  const paginatedMeters = sortedMeters.slice((page - 1) * pageSize, page * pageSize);

  // ── Counts & Statistics (scoped by selected Property and Floor) ──────
  const scopedMeters = meters.filter((m) => {
    if (searchPropertyId && m.propertyId !== searchPropertyId) return false;
    if (searchFloorId && m.floorId !== searchFloorId) return false;
    return true;
  });

  const mepeCount = scopedMeters.filter((m) => m.meterType === 'mepe').length;
  const subMeterCount = scopedMeters.filter((m) => m.meterType === 'sub_meter').length;
  const ctMeterCount = scopedMeters.filter((m) => m.meterType === 'ct_meter').length;
  const waterMeterCount = scopedMeters.filter((m) => m.meterType === 'water_meter').length;
  const lightingCount = scopedMeters.filter((m) => m.meterType === 'lighting').length;

  const emptyForm = {
    propertyId: '', floorId: '', meterType: '', meterNo: '', mainMeterId: '', horsePower: '', unitLostPct: '',
    category: '', chargeTypeId: '', factor: '1', maintenanceFee: '', usageType: '', rate: '', calculationType: 'per_unit',
  };
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<MeterSetup | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const effectiveFormPropertyId = form.propertyId || defaultPropertyId;

  const { data: floorsData } = useGetFloorSetupsQuery(
    effectiveFormPropertyId ? { propertyId: effectiveFormPropertyId } : undefined,
    { skip: !effectiveFormPropertyId }
  );
  const floors = floorsData?.data || [];

  useEffect(() => {
    if (showForm && !editing) {
      if (form.propertyId !== defaultPropertyId && defaultPropertyId) {
        setForm((f) => ({ ...f, propertyId: defaultPropertyId, floorId: '', mainMeterId: '' }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultPropertyId, showForm, editing]);

  const mainMeterOptions = meters.filter(
    (m) =>
      m.propertyId === effectiveFormPropertyId &&
      m.meterType !== 'sub_meter' &&
      m.meterType !== 'lighting' &&
      Boolean(m.meterNo?.trim()) &&
      m.id !== editing?.id
  );

  const openCreate = () => {
    setHasAttemptedSubmit(false);
    setEditing(null);
    setForm({ ...emptyForm, propertyId: defaultPropertyId });
    setShowForm(true);
  };
  const getNextLightingCode = (propId: string) => {
    let maxNum = 0;
    for (const m of meters) {
      if (propId && m.propertyId !== propId) continue;
      const match = /^LT-(\d+)$/i.exec((m.meterNo || '').trim());
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    }
    return `LT-${String(maxNum + 1).padStart(4, '0')}`;
  };

  const openEdit = (m: MeterSetup) => {
    setHasAttemptedSubmit(false);
    setEditing(m);
    const isEditLighting = m.meterType === 'lighting';
    setForm({
      propertyId: m.propertyId,
      floorId: m.floorId ?? '',
      meterType: m.meterType,
      meterNo: m.meterNo || (isEditLighting ? getNextLightingCode(m.propertyId) : ''),
      mainMeterId: m.mainMeterId ?? '',
      horsePower: m.horsePower ?? '',
      unitLostPct: m.unitLostPct ?? '',
      category: m.category,
      chargeTypeId: m.chargeTypeId ?? '',
      factor: m.factor ?? '',
      maintenanceFee: m.maintenanceFee ?? '',
      usageType: isEditLighting ? 'tenant_used' : (m.usageType ?? ''),
      rate: m.rate ?? '',
      calculationType: isEditLighting ? 'per_unit' : (m.calculationType ?? 'per_unit'),
    });
    setShowForm(true);
  };
  const closeForm = () => { setHasAttemptedSubmit(false); setShowForm(false); setEditing(null); setForm(emptyForm); };

  const handleMeterTypeChange = (meterType: string) => {
    if (meterType === 'lighting') {
      const nextNo = editing?.meterNo?.trim() || form.meterNo.trim() || getNextLightingCode(effectiveFormPropertyId);
      setForm({
        ...form,
        meterType,
        meterNo: nextNo,
        mainMeterId: '',
        usageType: 'tenant_used',
        calculationType: 'per_unit',
      });
      return;
    }
    const prevWasAutoLt = form.meterType === 'lighting' && /^LT-\d{4}$/i.test(form.meterNo.trim()) && !editing;
    setForm({
      ...form,
      meterType,
      meterNo: prevWasAutoLt ? '' : form.meterNo,
      mainMeterId: meterType === 'sub_meter' ? form.mainMeterId : '',
    });
  };

  const isLighting = form.meterType === 'lighting';
  const isMeterTypeMissing = hasAttemptedSubmit && !form.meterType;
  const isMainMeterMissing = hasAttemptedSubmit && form.meterType === 'sub_meter' && !form.mainMeterId;
  const isMeterNoMissing = hasAttemptedSubmit && !form.meterNo.trim();
  const isCategoryMissing = hasAttemptedSubmit && !form.category;
  const isChargeTypeMissing = hasAttemptedSubmit && !form.chargeTypeId;
  const isRateMissing = hasAttemptedSubmit && (form.rate === '' || form.rate == null || isNaN(Number(form.rate)) || Number(form.rate) < 0);
  const isCalculationMissing = hasAttemptedSubmit && !form.calculationType;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    const resolvedPropertyId = form.propertyId || defaultPropertyId;
    if (
      !resolvedPropertyId ||
      !form.meterType ||
      (form.meterType === 'sub_meter' && !form.mainMeterId) ||
      !form.meterNo.trim() ||
      !form.category ||
      !form.chargeTypeId ||
      form.rate === '' || form.rate == null || isNaN(Number(form.rate)) || Number(form.rate) < 0 ||
      !form.calculationType
    ) {
      toast.error(!resolvedPropertyId ? 'Please select a property from the sidebar first' : 'Please fill in all required fields');
      return;
    }
    const payload = {
      propertyId: resolvedPropertyId,
      floorId: form.floorId || undefined,
      meterType: form.meterType,
      meterNo: form.meterNo.trim(),
      mainMeterId: form.meterType === 'sub_meter' ? form.mainMeterId : undefined,
      horsePower: form.horsePower ? Number(form.horsePower) : undefined,
      unitLostPct: form.unitLostPct ? Number(form.unitLostPct) : undefined,
      category: form.category,
      chargeTypeId: form.chargeTypeId,
      factor: form.factor ? Number(form.factor) : undefined,
      maintenanceFee: form.maintenanceFee ? Number(form.maintenanceFee) : undefined,
      usageType: isLighting ? 'tenant_used' : (form.usageType || undefined),
      rate: form.rate ? Number(form.rate) : undefined,
      calculationType: isLighting ? 'per_unit' : (form.calculationType || 'per_unit'),
    };
    try {
      if (editing) {
        await updateMeterSetup({ id: editing.id, data: payload }).unwrap();
      } else {
        await createMeterSetup(payload).unwrap();
      }
      closeForm();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || `Failed to ${editing ? 'update' : 'create'} meter`);
    }
  };

  const handleDelete = async (m: MeterSetup) => {
    const label = m.meterNo ? `meter "${m.meterNo}"` : `${labelFor(METER_TYPES, m.meterType)} setup`;
    if (!(await confirmDialog(`Delete ${label}?`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteMeterSetup(m.id).unwrap();
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      const msg = _eObj.data?.errors?.[0]?.message || 'Failed to delete meter';
      alertDialog(msg);
    }
  };

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Gauge size={22} />
          </div>
          <div>
            <h1>Meter Setup</h1>
            <p>
              {isFetching && meters.length === 0 ? (
                <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />
              ) : (
                `${filteredMeters.length} total`
              )}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="meter.create">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={openCreate}>
              New
            </button>
          </PermissionGuard>
          <TableSettingsButton settings={tableSettings} />
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
            Close
          </button>
        </div>
      </div>

      {/* Search, Filters & Inline Meter Type Quick Chips */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
          />
          <AddFilterBar
            fields={meterFilterFields}
            values={{
              floorId: searchFloorId,
              meterType: filterMeterType,
              category: filterCategory,
              chargeTypeId: filterChargeTypeId,
            }}
            onChange={(key, value) => {
              if (key === 'floorId') setSearchFloorId(value);
              else if (key === 'meterType') setFilterMeterType(value);
              else if (key === 'category') setFilterCategory(value);
              else if (key === 'chargeTypeId') setFilterChargeTypeId(value);
              setPage(1);
            }}
            onClearAll={() => {
              setSearchFloorId('');
              setFilterMeterType('');
              setFilterCategory('');
              setFilterChargeTypeId('');
              setPage(1);
            }}
          />
        </div>

        <div className="meter-type-chips">
          {(mepeCount > 0 || filterMeterType === 'mepe') && (
            <button
              type="button"
              className={`meter-type-chip meter-type-chip--mepe${filterMeterType === 'mepe' ? ' active' : ''}`}
              onClick={() => { setFilterMeterType(filterMeterType === 'mepe' ? '' : 'mepe'); setPage(1); }}
            >
              {mepeCount} MEPE
            </button>
          )}
          {(subMeterCount > 0 || filterMeterType === 'sub_meter') && (
            <button
              type="button"
              className={`meter-type-chip meter-type-chip--sub${filterMeterType === 'sub_meter' ? ' active' : ''}`}
              onClick={() => { setFilterMeterType(filterMeterType === 'sub_meter' ? '' : 'sub_meter'); setPage(1); }}
            >
              {subMeterCount} Sub Meter
            </button>
          )}
          {(ctMeterCount > 0 || filterMeterType === 'ct_meter') && (
            <button
              type="button"
              className={`meter-type-chip meter-type-chip--ct${filterMeterType === 'ct_meter' ? ' active' : ''}`}
              onClick={() => { setFilterMeterType(filterMeterType === 'ct_meter' ? '' : 'ct_meter'); setPage(1); }}
            >
              {ctMeterCount} CT
            </button>
          )}
          {(waterMeterCount > 0 || filterMeterType === 'water_meter') && (
            <button
              type="button"
              className={`meter-type-chip meter-type-chip--water${filterMeterType === 'water_meter' ? ' active' : ''}`}
              onClick={() => { setFilterMeterType(filterMeterType === 'water_meter' ? '' : 'water_meter'); setPage(1); }}
            >
              {waterMeterCount} Water
            </button>
          )}
          {(lightingCount > 0 || filterMeterType === 'lighting') && (
            <button
              type="button"
              className={`meter-type-chip meter-type-chip--lighting${filterMeterType === 'lighting' ? ' active' : ''}`}
              onClick={() => { setFilterMeterType(filterMeterType === 'lighting' ? '' : 'lighting'); setPage(1); }}
            >
              {lightingCount} Lighting
            </button>
          )}
        </div>
      </div>

      {/* Meter Setup Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
          <thead>
            <tr>
              {visibleColumns.map((col) => {
                const align = METER_SETUP_COL_META[col.key]?.align;
                const sortField = col.key as MeterSetupSortField;
                return (
                  <th
                    key={col.key}
                    className={align === 'right' ? 'text-right' : undefined}
                    aria-sort={getAriaSort(sortState?.field === sortField ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label={col.label}
                      order={sortState?.field === sortField ? sortState.order : null}
                      onClick={() => handleToggleSort(sortField)}
                      kind={col.key === 'rate' || col.key === 'maintenanceFee' ? 'number' : 'text'}
                      align={align || 'left'}
                    />
                  </th>
                );
              })}
              <th className="text-center" style={{ width: 56 }}></th>
            </tr>
          </thead>
          <tbody>
            {isFetching && meters.length === 0 ? (
              <TableSkeletonRows columns={visibleColumns.length + 1} />
            ) : meters.length === 0 ? (
              <tr><td colSpan={visibleColumns.length + 1} className="billing-empty">No meters set up yet</td></tr>
            ) : filteredMeters.length === 0 ? (
              <tr><td colSpan={visibleColumns.length + 1} className="billing-empty">No meters match your search</td></tr>
            ) : paginatedMeters.map((m) => (
              <tr key={m.id}>
                {visibleColumns.map((col) => {
                  switch (col.key) {
                    case 'meterNo':
                      return (
                        <td key={col.key}>
                          {canEditMeter ? (
                            <span
                              className={m.meterNo ? 'user-name-link cell-mono' : 'user-name-link'}
                              onClick={() => openEdit(m)}
                              role="button"
                              tabIndex={0}
                              title="Edit meter"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  openEdit(m);
                                }
                              }}
                            >
                              {m.meterNo || '—'}
                            </span>
                          ) : (
                            m.meterNo ? <span className="cell-mono">{m.meterNo}</span> : '—'
                          )}
                        </td>
                      );
                    case 'meterType':
                      return <td key={col.key}>{labelFor(METER_TYPES, m.meterType)}</td>;
                    case 'floor':
                      return <td key={col.key}>{m.floor?.floorLabel ?? '—'}</td>;
                    case 'category':
                      return <td key={col.key}>{labelFor(CATEGORIES, m.category)}</td>;
                    case 'chargeType':
                      return <td key={col.key}>{m.chargeType?.name ?? '—'}</td>;
                    case 'rate':
                      return <td key={col.key} className="text-right">{m.rate != null && m.rate !== '' ? Number(m.rate).toFixed(2) : '—'}</td>;
                    case 'maintenanceFee':
                      return (
                        <td key={col.key} className="text-right">
                          {m.maintenanceFee != null && m.maintenanceFee !== ''
                            ? m.meterType === 'lighting'
                              ? `${Number(m.maintenanceFee).toLocaleString(undefined, { maximumFractionDigits: 2 })} W`
                              : `${Number(m.maintenanceFee).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${baseCurrencyByProperty.get(m.propertyId) ? ` ${baseCurrencyByProperty.get(m.propertyId)}` : ''}`
                            : '—'}
                        </td>
                      );
                    case 'usageType':
                      return <td key={col.key}>{m.usageType ? labelFor(USAGE_TYPES, m.usageType) : '—'}</td>;
                    default:
                      return <td key={col.key}>—</td>;
                  }
                })}
                <td className="text-center">
                  <PermissionGuard permission="meter.delete">
                    <button type="button" className="action-btn danger" title="Delete" onClick={() => handleDelete(m)}>
                      <Trash2 size={13} />
                    </button>
                  </PermissionGuard>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </TableScrollWrapper>

        {/* Pagination */}
        {filteredMeters.length > 25 && (
          <div className="billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, filteredMeters.length)} of {filteredMeters.length}</span>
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
                Page {page} of {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage(p => p + 1)}
                title="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create / Edit Form Modal */}
      {showForm && (
        <div className="ud-modal-overlay" onClick={closeForm}>
          <div className="ud-modal-box billing-modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>{editing ? 'Edit Meter' : 'New Meter'}</h2>
                <p>{editing ? 'Update meter configuration and rate details' : 'Configure a new utility meter'}</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={closeForm} aria-label="Close"><X size={16} /></button>
            </div>
            <form onSubmit={handleSubmit} noValidate>
              <div className="ud-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
                <div className="inv-form-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
                  <div className="inv-field">
                    <label>Floor</label>
                    <select value={form.floorId} disabled={!effectiveFormPropertyId}
                      onChange={(e) => setForm({ ...form, floorId: e.target.value })}>
                      <option value="">Select floor…</option>
                      {floors.map((f) => <option key={f.id} value={f.id}>{f.floorLabel}</option>)}
                    </select>
                  </div>
                  <div className="inv-field">
                    <label>Meter Type <span className="req">*</span></label>
                    <select
                      className={isMeterTypeMissing ? 'inv-input-error' : ''}
                      value={form.meterType}
                      onChange={(e) => handleMeterTypeChange(e.target.value)}
                    >
                      <option value="">Select type…</option>
                      {METER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                    {isMeterTypeMissing && <span className="inv-error-text">Meter type is required</span>}
                  </div>
                  {form.meterType === 'sub_meter' && (
                    <div className="inv-field">
                      <label>Main Meter <span className="req">*</span></label>
                      <select
                        className={isMainMeterMissing ? 'inv-input-error' : ''}
                        value={form.mainMeterId}
                        disabled={!effectiveFormPropertyId}
                        onChange={(e) => setForm({ ...form, mainMeterId: e.target.value })}
                      >
                        <option value="">Select main meter…</option>
                        {mainMeterOptions.map((m) => (
                          <option key={m.id} value={m.id}>{m.meterNo}</option>
                        ))}
                      </select>
                      {isMainMeterMissing && <span className="inv-error-text">Main meter is required</span>}
                    </div>
                  )}
                  <div className="inv-field">
                    <label>Meter No <span className="req">*</span></label>
                    <input
                      className={isMeterNoMissing ? 'inv-input-error' : ''}
                      placeholder={isLighting ? 'e.g. LT-0001' : 'e.g. MT-00123'}
                      value={form.meterNo}
                      onChange={(e) => setForm({ ...form, meterNo: e.target.value })}
                    />
                    {isMeterNoMissing && <span className="inv-error-text">Meter number is required</span>}
                  </div>
                  <div className="inv-field">
                    <label>Category <span className="req">*</span></label>
                    <select
                      className={isCategoryMissing ? 'inv-input-error' : ''}
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                    >
                      <option value="">Select category…</option>
                      {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                    {isCategoryMissing && <span className="inv-error-text">Category is required</span>}
                  </div>
                  <div className="inv-field">
                    <label>Charge Type <span className="req">*</span></label>
                    <ChargeTypeBrowser
                      variant="field"
                      chargeTypes={chargeTypes.filter((ct) => ct.isActive !== false || ct.id === form.chargeTypeId)}
                      value={form.chargeTypeId}
                      onChange={(id) => setForm({ ...form, chargeTypeId: id })}
                      error={isChargeTypeMissing}
                      clearable
                      placeholder="Select charge type…"
                    />
                    {isChargeTypeMissing && <span className="inv-error-text">Charge type is required</span>}
                  </div>
                  <div className="inv-field">
                    <label>Horse Power</label>
                    <input type="number" className="no-spinner" placeholder="e.g. 5" value={form.horsePower}
                      onChange={(e) => setForm({ ...form, horsePower: e.target.value })} />
                  </div>
                  <div className="inv-field">
                    <label>Unit Lost (%)</label>
                    <input type="number" className="no-spinner" min={0} max={100} step="0.01" placeholder="e.g. 2.5" value={form.unitLostPct}
                      onChange={(e) => setForm({ ...form, unitLostPct: e.target.value })} />
                  </div>
                  <div className="inv-field">
                    <label>Factor</label>
                    <input type="number" className="no-spinner" placeholder="e.g. 1" value={form.factor}
                      onChange={(e) => setForm({ ...form, factor: e.target.value })} />
                  </div>
                  <div className="inv-field">
                    <label>
                      {isLighting
                        ? 'Total Watt (W)'
                        : `Maintenance Fee${effectiveFormPropertyId && baseCurrencyByProperty.get(effectiveFormPropertyId) ? ` (${baseCurrencyByProperty.get(effectiveFormPropertyId)})` : ''}`}
                    </label>
                    <input
                      type="number"
                      className="no-spinner"
                      step="0.01"
                      placeholder={isLighting ? 'e.g. 500' : 'e.g. 25.00'}
                      value={form.maintenanceFee}
                      onChange={(e) => setForm({ ...form, maintenanceFee: e.target.value })}
                    />
                  </div>
                  <div className="inv-field">
                    <label>Rate <span className="req">*</span></label>
                    <input
                      type="number"
                      className={`no-spinner ${isRateMissing ? 'inv-input-error' : ''}`}
                      step="0.0001"
                      min={0}
                      placeholder="e.g. 150.00"
                      value={form.rate}
                      onChange={(e) => setForm({ ...form, rate: e.target.value })}
                    />
                    {isRateMissing && <span className="inv-error-text">Valid rate is required</span>}
                  </div>
                  <div className="inv-field">
                    <label>Calculation <span className="req">*</span></label>
                    <select
                      className={isCalculationMissing ? 'inv-input-error' : ''}
                      value={isLighting ? 'per_unit' : form.calculationType}
                      disabled={isLighting}
                      onChange={(e) => setForm({ ...form, calculationType: e.target.value })}
                    >
                      {CALCULATION_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                    {isCalculationMissing && <span className="inv-error-text">Calculation type is required</span>}
                  </div>
                  <div className="inv-field">
                    <label>Meter Usage Type</label>
                    <select
                      value={isLighting ? 'tenant_used' : form.usageType}
                      disabled={isLighting}
                      onChange={(e) => setForm({ ...form, usageType: e.target.value })}
                    >
                      <option value="">— Select —</option>
                      {USAGE_TYPES.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                    </select>
                  </div>
                </div>
              </div>
              <div className="ud-modal-footer">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeForm}>Cancel</button>
                <PermissionGuard permission={editing ? 'meter.update' : 'meter.create'}>
                  <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={creating || updating}>
                    {creating || updating ? 'Saving…' : editing ? 'Save Changes' : 'Create Meter'}
                  </button>
                </PermissionGuard>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
