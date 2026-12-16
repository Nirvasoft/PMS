import { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query';
import {
  useGetBillingSchedulesQuery, usePauseScheduleMutation,
  useResumeScheduleMutation, useCancelScheduleMutation,
  useCreateBillingScheduleMutation, useUpdateScheduleMutation,
  useGetChargeTypesQuery, useGetCurrencyRatesQuery,
  useGetChargeCategoriesQuery, useGetBillingScheduleReviewQuery,
} from '../../../store/api/billingApi';
import type { BillingSchedule } from '../../../store/api/billingApi';
import { useGetDepartmentCentersQuery, useGetCostCentersQuery } from '../../../store/api/glApi';
import { useGetPropertiesQuery, useGetFloorSetupsQuery, useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useGetUnitsQuery } from '../../../store/api/unitsApi';
import { useGetLeasesQuery } from '../../../store/api/leasesApi';
import { useGetTenantsQuery } from '../../../store/api/tenantsApi';
import { CalendarClock, Pause, Play, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { format } from 'date-fns';
import { useConfirm, useAlertDialog } from '../../../components/DialogProvider';
import { useSelectedPropertyFilter, useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { ChargeTypeBrowser } from '../../../components/common/ChargeTypeBrowser';
import { TenantBrowser, tenantToBrowserItem, type TenantBrowserItem } from '../../../components/common/TenantBrowser';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import { ScheduleReviewPanel } from './components/ScheduleReviewPanel';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import toast from 'react-hot-toast';
import {
  formatFullAmount,
  formatCompactAmount as formatCompactAmountHelper,
} from '../../../utils/formatCurrency';
import './BillingPage.css';

const formatAmount = (amount: string | number) =>
  formatFullAmount(amount, { minDecimals: 2, maxDecimals: 2 });
const formatCompactAmount = (amount: string | number) =>
  formatCompactAmountHelper(amount, { minDecimals: 2, maxDecimals: 2 });

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const BILLING_CYCLES = ['monthly', 'quarterly', 'semi_annual', 'tri_quarterly', 'annual'] as const;

const SCHEDULE_COLUMNS: TableColumnDef[] = [
  { key: 'charge',      label: 'Charge',       required: true },
  { key: 'tenant',      label: 'Tenant' },
  { key: 'floorUnit',   label: 'Floor / Unit' },
  { key: 'qty',         label: 'Qty' },
  { key: 'amount',      label: 'Amount' },
  { key: 'cycle',       label: 'Cycle' },
  { key: 'startDate',   label: 'Start Date' },
  { key: 'nextBilling', label: 'Next Billing' },
  { key: 'status',      label: 'Status' },
  { key: 'invoices',    label: 'Invoices' },
];

const SCHEDULE_COL_META: Record<string, { width: number; align?: 'center' | 'right' }> = {
  charge:      { width: 140 },
  tenant:      { width: 140 },
  floorUnit:   { width: 115 },
  qty:         { width: 65, align: 'center' },
  amount:      { width: 115, align: 'right' },
  cycle:       { width: 90 },
  startDate:   { width: 115 },
  nextBilling: { width: 120 },
  status:      { width: 100, align: 'center' },
  invoices:    { width: 75, align: 'center' },
};

interface ScheduleForm {
  chargeTypeId: string; propertyId: string; tenantId: string; unitId: string; leaseId: string;
  departmentCenterId: string; costCenterId: string;
  isTemporary: boolean;
  amount: number; quantity: number; currency: string; billingCycle: string; billingDay: number;
  paymentDueDays: number; startDate: string; endDate: string; description: string;
}

const emptyForm: ScheduleForm = {
  chargeTypeId: '', propertyId: '', tenantId: '', unitId: '', leaseId: '',
  departmentCenterId: '', costCenterId: '',
  isTemporary: false,
  amount: 0, quantity: 1, currency: 'USD', billingCycle: 'monthly', billingDay: 1,
  paymentDueDays: 14, startDate: new Date().toISOString().split('T')[0], endDate: '', description: '',
};

export default function BillingSchedulesPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const tableSettings = useTableSettings('billing_schedules_list', SCHEDULE_COLUMNS);
  const visibleColumns = useMemo(
    () =>
      tableSettings.visibleKeys
        .map((k) => SCHEDULE_COLUMNS.find((c) => c.key === k))
        .filter((c): c is TableColumnDef => Boolean(c)),
    [tableSettings.visibleKeys],
  );
  const initialView = searchParams.get('view') === 'review' ? 'review' : 'list';
  const initialBillDate = searchParams.get('billDate') || undefined;
  const initialCategory = searchParams.get('category') || undefined;
  const [activeView, setActiveView] = useState<'list' | 'review'>(initialView);
  const [reviewBillDate, setReviewBillDate] = useState(initialBillDate || todayIso());
  const [reviewPeriodFrom, setReviewPeriodFrom] = useState('');
  const [reviewPeriodTo, setReviewPeriodTo] = useState('');
  const [billPeriodError, setBillPeriodError] = useState(false);
  const [reviewCategoryFilter, setReviewCategoryFilter] = useState(initialCategory || '');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [statusFilter, setStatusFilter] = useState('');
  const canWriteSchedules = usePermission('billing-schedules.write');
  const [currencyFilter, setCurrencyFilter] = useState<string>('');
  const [cycleFilter, setCycleFilter] = useState<string>('');
  const [floorFilter, setFloorFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const selectedProperty = useSelectedPropertyFilter();
  const defaultPropertyId = useSelectedPropertyId();
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [selectedSchedule, setSelectedSchedule] = useState<BillingSchedule | null>(null);
  const [form, setForm] = useState<ScheduleForm>(emptyForm);
  const [floorId, setFloorId] = useState('');
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  type ScheduleSortField = 'charge' | 'tenant' | 'floorUnit' | 'qty' | 'amount' | 'cycle' | 'startDate' | 'nextBilling' | 'status' | 'invoices';
  const [sortState, setSortState] = useState<SortState<ScheduleSortField> | null>(null);
  const handleToggleSort = (field: ScheduleSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const { data: listCurrencyRatesData } = useGetCurrencyRatesQuery(
    selectedProperty ? { propertyId: selectedProperty } : undefined,
  );
  const listCurrencyRates = listCurrencyRatesData?.data ?? [];
  const listBaseCurrencyCode = listCurrencyRates.find(r => r.isBaseCurrency)?.currency || 'MMK';

  const listCurrencyOptions = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const r of listCurrencyRates) {
      if (!r.currency) continue;
      map.set(r.currency, Boolean(map.get(r.currency) || r.isBaseCurrency));
    }
    if (map.size === 0) {
      map.set(listBaseCurrencyCode, true);
    }
    return Array.from(map.entries())
      .sort((a, b) => (b[1] ? 1 : 0) - (a[1] ? 1 : 0) || a[0].localeCompare(b[0]))
      .map(([code, isBase]) => ({ code, isBase }));
  }, [listCurrencyRates, listBaseCurrencyCode]);

  const { data: listFloorsData } = useGetFloorSetupsQuery(
    selectedProperty ? { propertyId: selectedProperty } : undefined,
  );
  const listFloorOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of listFloorsData?.data ?? []) {
      if (!map.has(f.floorNumber)) {
        map.set(f.floorNumber, f.floorLabel?.trim() || `Floor ${f.floorNumber}`);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([floorNumber, floorLabel]) => ({ floorNumber, floorLabel }));
  }, [listFloorsData]);

  useEffect(() => {
    setCurrencyFilter(listBaseCurrencyCode);
  }, [selectedProperty, listBaseCurrencyCode]);

  useEffect(() => {
    setFloorFilter('');
  }, [selectedProperty]);

  const activeListCurrency = currencyFilter === 'ALL' ? undefined : (currencyFilter || listBaseCurrencyCode);
  const activeListFloorNumber = floorFilter !== '' ? Number(floorFilter) : undefined;

  const { data: reviewChargeCategoriesData } = useGetChargeCategoriesQuery(
    selectedProperty ? { propertyId: selectedProperty } : undefined,
    { skip: activeView !== 'review' },
  );
  const { data: reviewSummaryData } = useGetBillingScheduleReviewQuery(
    { asOfDate: reviewBillDate, propertyId: selectedProperty || undefined, currency: activeListCurrency, floorNumber: activeListFloorNumber },
    { skip: activeView !== 'review' },
  );

  const reviewCategoryOptions = useMemo(() => {
    const revByKey = new Map<string, { activeCount: number; confirmedCount: number; categoryCode: string; categoryName: string }>();
    for (const g of reviewSummaryData?.data?.categories ?? []) {
      revByKey.set(g.categoryCode.trim().toLowerCase(), g);
    }

    const seen = new Set<string>();
    const list: Array<{ id: string; label: string; activeCount: number; confirmedCount: number; totalDue: number }> = [];

    for (const c of reviewChargeCategoriesData?.data ?? []) {
      const key = c.code.trim().toLowerCase();
      if (!c.isActive || seen.has(key)) continue;
      seen.add(key);
      const rev = revByKey.get(key);
      const activeCount = rev?.activeCount ?? 0;
      const confirmedCount = rev?.confirmedCount ?? 0;
      list.push({
        id: c.code,
        label: c.description?.trim() || c.code,
        activeCount,
        confirmedCount,
        totalDue: activeCount + confirmedCount,
      });
    }

    for (const g of reviewSummaryData?.data?.categories ?? []) {
      const key = g.categoryCode.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        id: g.categoryCode,
        label: g.categoryName,
        activeCount: g.activeCount,
        confirmedCount: g.confirmedCount,
        totalDue: g.activeCount + g.confirmedCount,
      });
    }

    return list
      .sort((a, b) => {
        const pa = a.activeCount > 0 ? 0 : a.totalDue > 0 ? 1 : 2;
        const pb = b.activeCount > 0 ? 0 : b.totalDue > 0 ? 1 : 2;
        return pa - pb || a.label.localeCompare(b.label);
      })
      .map((o) => ({
        id: o.id,
        label: o.label,
        sublabel:
          o.activeCount > 0 && o.confirmedCount > 0
            ? `${o.activeCount} pending · ${o.confirmedCount} confirmed`
            : o.activeCount > 0
              ? `${o.activeCount} pending`
              : o.confirmedCount > 0
                ? `${o.confirmedCount} confirmed`
                : '0 due',
      }));
  }, [reviewChargeCategoriesData, reviewSummaryData]);

  useEffect(() => {
    if (activeView !== 'review' || reviewCategoryOptions.length === 0) return;
    const key = reviewCategoryFilter.trim().toLowerCase();
    if (!key || !reviewCategoryOptions.some((o) => o.id.trim().toLowerCase() === key)) {
      setReviewCategoryFilter(reviewCategoryOptions[0].id);
    }
  }, [activeView, reviewCategoryOptions, reviewCategoryFilter]);

  const activeReviewCategoryLabel =
    reviewCategoryOptions.find((o) => o.id.trim().toLowerCase() === reviewCategoryFilter.trim().toLowerCase())?.label ||
    reviewCategoryFilter;

  const scheduleFilterFields = useMemo<FilterFieldDef[]>(() => {
    const fields: FilterFieldDef[] = [
      {
        key: 'currency',
        label: 'Currency',
        options: [
          ...listCurrencyOptions.map((c) => ({
            value: c.code,
            label: `${c.code}${c.isBase ? ' (Base)' : ''}`,
          })),
          { value: 'ALL', label: 'All Currencies' },
        ],
      },
    ];
    if (activeView === 'list') {
      fields.push(
        {
          key: 'status',
          label: 'Status',
          options: [
            { value: 'active', label: 'Active' },
            { value: 'confirmed', label: 'Confirmed' },
            { value: 'paused', label: 'Paused' },
            { value: 'cancelled', label: 'Cancelled' },
            { value: 'completed', label: 'Completed' },
          ],
        },
        {
          key: 'cycle',
          label: 'Billing Cycle',
          options: [
            { value: 'monthly', label: 'Monthly' },
            { value: 'quarterly', label: 'Quarterly' },
            { value: 'semi_annual', label: 'Semi-Annual' },
            { value: 'tri_quarterly', label: 'Tri-Quarterly' },
            { value: 'annual', label: 'Annual' },
          ],
        },
      );
    } else if (reviewCategoryOptions.length > 0) {
      fields.push({
        key: 'category',
        label: 'Category',
        searchable: true,
        options: reviewCategoryOptions.map((o) => ({
          value: o.id,
          label: `${o.label} (${o.sublabel})`,
        })),
      });
    }
    if (listFloorOptions.length > 0) {
      fields.push({
        key: 'floor',
        label: 'Floor',
        options: listFloorOptions.map((f) => ({
          value: String(f.floorNumber),
          label: f.floorLabel,
        })),
      });
    }
    return fields;
  }, [activeView, listCurrencyOptions, reviewCategoryOptions, listFloorOptions]);

  // Debounce the search box so typing doesn't fire a request per keystroke.
  const [debouncedSearch, setDebouncedSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Reset pagination whenever Active Property, filters, or search changes.
  useEffect(() => { setPage(1); }, [selectedProperty, statusFilter, currencyFilter, cycleFilter, floorFilter, debouncedSearch]);

  const { data, isFetching } = useGetBillingSchedulesQuery({
    ...(statusFilter ? { status: statusFilter } : {}),
    propertyId: selectedProperty || undefined,
    currency: activeListCurrency,
    billingCycle: cycleFilter || undefined,
    floorNumber: activeListFloorNumber,
    search: debouncedSearch || undefined,
    page,
    limit: pageSize,
  });
  const setupPropertyId = form.propertyId || selectedProperty || defaultPropertyId || undefined;
  const { isAccountingIntegrationActive } = useV6IntegrationStatus(setupPropertyId);
  const { data: chargeTypesData } = useGetChargeTypesQuery(
    setupPropertyId ? { propertyId: setupPropertyId } : undefined,
  );
  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 100 });
  const { data: departmentCentersData = [] } = useGetDepartmentCentersQuery(
    {
      isActive: true,
      propertyId: setupPropertyId,
    },
    { skip: !isAccountingIntegrationActive },
  );
  const { data: costCentersData = [] } = useGetCostCentersQuery(
    {
      isActive: true,
      propertyId: setupPropertyId,
    },
    { skip: !isAccountingIntegrationActive },
  );
  // /properties requires properties.read, which a billing-only role may lack — use the
  // permission-free /properties/my-scope endpoint so the locked field still resolves
  // a name instead of silently rendering as unselected. See useSelectedPropertyId.ts.
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const { data: floorsData } = useGetFloorSetupsQuery(form.propertyId ? { propertyId: form.propertyId } : skipToken);
  const floorNumber = floorsData?.data.find(f => f.id === floorId)?.floorNumber;
  const { data: unitsData } = useGetUnitsQuery(
    form.propertyId ? { propertyId: form.propertyId, floor: floorNumber, limit: 5000 } : skipToken,
  );
  // Tenant choices come from the property's active leases (or all property tenants when Is Temporary is checked).
  const { data: leasesData } = useGetLeasesQuery(
    form.propertyId ? { propertyId: form.propertyId, status: 'active', limit: 5000 } : skipToken,
  );
  const { data: tenantsData } = useGetTenantsQuery(
    form.propertyId ? { propertyId: form.propertyId, page: 1, limit: 5000 } : skipToken,
  );

  const [pauseSchedule] = usePauseScheduleMutation();
  const [resumeSchedule] = useResumeScheduleMutation();
  const [cancelSchedule] = useCancelScheduleMutation();
  const [createSchedule, { isLoading: creating }] = useCreateBillingScheduleMutation();
  const [updateSchedule, { isLoading: updating }] = useUpdateScheduleMutation();
  const confirmDialog = useConfirm();
  const alertDialog = useAlertDialog();

  const schedules = data?.data || [];
  const meta = data?.meta;
  const chargeTypes = chargeTypesData?.data || [];
  const properties = propertiesData?.data || [];
  const departmentCenters = departmentCentersData;
  const costCenters = costCentersData;
  const scopeProperties = scopeData?.data || [];
  const floors = (floorsData?.data || []).slice().sort((a, b) => a.floorNumber - b.floorNumber);
  const units = unitsData?.data || [];
  const leases = leasesData?.data || [];
  const tenants = tenantsData?.data || [];
  const tenantsById = useMemo(() => new Map(tenants.map((t) => [t.id, t])), [tenants]);

  const filteredChargeTypes = useMemo(() => {
    if (!isAccountingIntegrationActive) {
      return chargeTypes.filter((ct) => ct.isActive);
    }
    if (!form.departmentCenterId && !form.costCenterId) return [];
    return chargeTypes.filter((ct) => {
      if (!ct.isActive) return false;
      const ctDeptId = ct.departmentCenterId || ct.departmentCenter?.id || '';
      const ctCcId = ct.costCenterId || ct.costCenter?.id || '';
      if (form.departmentCenterId && ctDeptId !== form.departmentCenterId) return false;
      if (form.costCenterId && ctCcId !== form.costCenterId) return false;
      return true;
    });
  }, [isAccountingIntegrationActive, chargeTypes, form.departmentCenterId, form.costCenterId]);

  useEffect(() => {
    if (!showForm || !form.chargeTypeId) return;
    const validIds = new Set(filteredChargeTypes.map((ct) => ct.id));
    if (!validIds.has(form.chargeTypeId)) {
      setForm((f) => ({ ...f, chargeTypeId: '' }));
    }
  }, [filteredChargeTypes, showForm, form.chargeTypeId]);

  const effectiveCreatePropertyId = selectedProperty || defaultPropertyId || properties[0]?.id || scopeProperties[0]?.id || '';

  // Currency is bound to the selected Unit's own Currency Code (falling back to the
  // property's currency when no unit is picked, or for units created before that field
  // existed) — not something a schedule sets independently, so it's not user-editable here.
  const propertyCurrency = properties.find((p: any) => p.id === form.propertyId)?.currency
    || scopeProperties.find((p) => p.id === form.propertyId)?.currency;
  const boundCurrency =
    units.find((u) => u.id === form.unitId)?.currency ||
    (form.isTemporary ? tenants.find((t) => t.id === form.tenantId)?.currency : '') ||
    propertyCurrency ||
    '';
  useEffect(() => {
    // Only auto-bind for new schedules — editing an existing one keeps its saved
    // currency untouched even though changing property/unit re-runs this effect.
    if (!editId && boundCurrency && form.currency !== boundCurrency) {
      setForm((f) => ({ ...f, currency: boundCurrency }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundCurrency, editId]);

  // Currency dropdown lists Codes from Currency Setup; Base Amount is read-only —
  // it's Amount multiplied (or divided, per the row's own operator) by the Rate from
  // the Currency Setup row matching the schedule's currency. Currency Setup rates (and
  // which one is the Base Currency) are configured per property, so this must be scoped
  // to the schedule's own property — otherwise another property's base currency could
  // leak in when the company has more than one.
  const { data: currencyRatesData } = useGetCurrencyRatesQuery(
    form.propertyId ? { propertyId: form.propertyId } : skipToken,
    { refetchOnMountOrArgChange: true },
  );
  const currencyRates = currencyRatesData?.data ?? [];
  const currencyCodes = [...new Set(currencyRates.map((r) => r.currency))].sort();
  const baseCurrencyCode = currencyRates.find((r) => r.isBaseCurrency)?.currency ?? '';
  const selectedCurrencyRate = currencyRates.find((r) => r.currency === form.currency);
  const baseAmount = selectedCurrencyRate
    ? (selectedCurrencyRate.operator === 'divide'
        ? form.amount / Number(selectedCurrencyRate.rate)
        : form.amount * Number(selectedCurrencyRate.rate))
    : null;

  useEffect(() => {
    if (showForm && !editId && effectiveCreatePropertyId && form.propertyId !== effectiveCreatePropertyId) {
      setForm((f) => ({ ...f, propertyId: effectiveCreatePropertyId, unitId: '', tenantId: '', leaseId: '' }));
      setFloorId('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveCreatePropertyId, showForm, editId]);

  // `units` already reflects the current floor filter (all of the property's units when none is
  // picked yet), so cross-referencing against it is how leases stay scoped to Floor as well as Unit.
  const filteredLeases = leases.filter(l =>
    (!form.unitId || l.unit?.id === form.unitId) && (!l.unit || units.some(u => u.id === l.unit!.id)),
  );
  const deriveFloorId = (unitId: string) => {
    const unit = units.find(u => u.id === unitId);
    const fn = unit?.floorNumber ?? (selectedSchedule?.unit?.id === unitId ? selectedSchedule.unit.floorNumber : undefined);
    const fl = (unit as any)?.floorLabel ?? (selectedSchedule?.unit?.id === unitId ? selectedSchedule.unit.floorLabel : undefined);
    const floor = fn != null
      ? floors.find(f => f.floorNumber === fn)
      : fl
        ? floors.find(f => f.floorLabel.toLowerCase() === fl.toLowerCase())
        : undefined;
    return floor?.id || '';
  };

  // Editing a schedule opens with floorId cleared (its floor isn't known yet), so once
  // the property's floors have loaded, auto-bind the Floor field from the
  // schedule's own unit instead of leaving it on "Select floor".
  useEffect(() => {
    if (editId && form.unitId && !floorId && floors.length) {
      const fid = deriveFloorId(form.unitId);
      if (fid) setFloorId(fid);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, form.unitId, floors, units, floorId, selectedSchedule]);

  const isBaseRentCharge = (ct?: { code?: string; category?: string; name?: string } | null) => {
    if (!ct) return false;
    const code = (ct.code || '').toUpperCase();
    const cat = (ct.category || '').toLowerCase();
    const name = (ct.name || '').toLowerCase();
    return code === 'RENT' || cat === 'rent' || name === 'rent' || name === 'base rent';
  };

  const isPartialLease = (lease?: { paymentType?: string | null } | null) =>
    (lease?.paymentType || '').trim().toLowerCase() === 'partially';

  const isPartialRentSchedule = (
    lease?: { paymentType?: string | null } | null,
    description?: string | null,
  ) =>
    isPartialLease(lease) || (description || '').toLowerCase().includes('remaining balance');

  const resolveScheduleQty = (
    chargeType?: { code?: string; category?: string; name?: string } | null,
    lease?: { leaseTermMonths?: number | null; paymentType?: string | null } | null,
    savedQuantity?: string | number | null,
    description?: string | null,
  ) => {
    const saved = Number(savedQuantity);
    if (!isBaseRentCharge(chargeType)) {
      return saved > 0 ? saved : 1;
    }
    if (isPartialRentSchedule(lease, description)) {
      return saved > 0 ? saved : 1;
    }
    return saved > 1 ? saved : (lease?.leaseTermMonths || (saved > 0 ? saved : 1));
  };

  const quantitySyncedRef = useRef(false);
  useEffect(() => {
    if (!showForm) { quantitySyncedRef.current = false; return; }
    if (!editId || !form.leaseId || quantitySyncedRef.current) return;
    const ct = chargeTypes.find((c) => c.id === form.chargeTypeId) || selectedSchedule?.chargeType;
    if (!isBaseRentCharge(ct)) {
      quantitySyncedRef.current = true;
      const savedQty = Number(selectedSchedule?.quantity);
      setForm((f) => ({ ...f, quantity: savedQty > 0 ? savedQty : 1 }));
      return;
    }
    const lease = leases.find((l) => l.id === form.leaseId);
    if (!lease) return; // not loaded yet (or the lease is no longer active)
    quantitySyncedRef.current = true;
    const nextQty = resolveScheduleQty(ct, lease, selectedSchedule?.quantity, selectedSchedule?.description);
    setForm((f) => ({ ...f, quantity: nextQty }));
  }, [showForm, editId, form.leaseId, form.chargeTypeId, leases, chargeTypes, selectedSchedule]);

  const handleAction = async (id: string, action: 'pause' | 'resume' | 'cancel') => {
    if (action === 'cancel' && !(await confirmDialog('Cancel this billing schedule? No future invoices will be generated.', { danger: true, confirmText: 'Cancel Schedule' }))) return;
    try {
      if (action === 'pause') await pauseSchedule(id).unwrap();
      if (action === 'resume') await resumeSchedule(id).unwrap();
      if (action === 'cancel') await cancelSchedule(id).unwrap();
    } catch (err: any) {
      alertDialog(err?.data?.errors?.[0]?.message || `Failed to ${action} schedule`);
    }
  };

  const openCreate = () => {
    setHasAttemptedSubmit(false);
    setEditId(null);
    setSelectedSchedule(null);
    setForm({ ...emptyForm, propertyId: effectiveCreatePropertyId });
    setFloorId('');
    setShowForm(true);
  };

  const openEdit = (s: BillingSchedule) => {
    setHasAttemptedSubmit(false);
    setEditId(s.id);
    setSelectedSchedule(s);
    setFloorId('');
    const effectiveQty = resolveScheduleQty(s.chargeType, s.lease, s.quantity, s.description);
    quantitySyncedRef.current = true;
    setForm({
      chargeTypeId: s.chargeType.id,
      propertyId: s.property.id,
      tenantId: s.tenant.id,
      unitId: s.unit?.id || '',
      leaseId: s.leaseId || '',
      departmentCenterId:
        s.departmentCenterId ||
        s.departmentCenter?.id ||
        (!s.costCenterId && !s.costCenter?.id ? (s.chargeType as any)?.departmentCenterId || '' : ''),
      costCenterId:
        s.costCenterId ||
        s.costCenter?.id ||
        (!s.departmentCenterId && !s.departmentCenter?.id ? (s.chargeType as any)?.costCenterId || '' : ''),
      isTemporary: Boolean(s.isTemporary),
      amount: Number(s.amount),
      quantity: effectiveQty,
      currency: s.currency,
      billingCycle: s.billingCycle,
      billingDay: s.billingDay,
      paymentDueDays: s.paymentDueDays,
      startDate: s.startDate.split('T')[0],
      endDate: s.endDate ? s.endDate.split('T')[0] : '',
      description: s.description || '',
    });
    setShowForm(true);
  };

  const isViewOnly = Boolean(
    editId &&
      selectedSchedule &&
      (!canWriteSchedules || !['active', 'confirmed', 'paused'].includes(selectedSchedule.status)),
  );

  const isChargeTypeMissing = hasAttemptedSubmit && !form.chargeTypeId;
  const isTenantMissing = hasAttemptedSubmit && (form.isTemporary ? !form.tenantId : !form.leaseId);
  const isAmountMissing = hasAttemptedSubmit && (form.amount === undefined || form.amount === null || isNaN(form.amount) || form.amount <= 0 || String(form.amount).trim() === '');
  const isBillingCycleMissing = hasAttemptedSubmit && !form.billingCycle;
  const isBillingDayMissing = hasAttemptedSubmit && (!form.billingDay || form.billingDay < 1 || form.billingDay > 28);
  const isStartDateMissing = hasAttemptedSubmit && !form.startDate;
  const isDeptMissing = hasAttemptedSubmit && isAccountingIntegrationActive && !form.departmentCenterId;
  const isCostCenterMissing = hasAttemptedSubmit && isAccountingIntegrationActive && !form.costCenterId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isViewOnly) return;
    setHasAttemptedSubmit(true);
    if (
      !form.chargeTypeId ||
      !form.propertyId ||
      (isAccountingIntegrationActive && (!form.departmentCenterId || !form.costCenterId)) ||
      (form.isTemporary ? !form.tenantId : !form.leaseId) ||
      form.amount === undefined || form.amount === null || isNaN(form.amount) || form.amount <= 0 || String(form.amount).trim() === '' ||
      !form.billingCycle ||
      !form.billingDay || form.billingDay < 1 || form.billingDay > 28 ||
      !form.startDate
    ) {
      toast.error('Please fill in all required fields');
      return;
    }
    try {
      const payload: Record<string, unknown> = {
        chargeTypeId: form.chargeTypeId,
        propertyId: form.propertyId,
        tenantId: form.tenantId,
        isTemporary: form.isTemporary,
        amount: form.amount,
        quantity: form.quantity,
        currency: form.currency,
        billingCycle: form.billingCycle,
        billingDay: form.billingDay,
        paymentDueDays: form.paymentDueDays,
        startDate: form.startDate,
        description: form.description || undefined,
      };

      if (editId) {
        // Always send unit/lease/end date/department/cost center on edit (even cleared) so removing any of them actually clears it.
        payload.unitId = form.unitId || null;
        payload.leaseId = form.leaseId || null;
        payload.endDate = form.endDate || null;
        payload.departmentCenterId = form.departmentCenterId || null;
        payload.costCenterId = form.costCenterId || null;
        await updateSchedule({ id: editId, data: payload }).unwrap();
      } else {
        if (form.unitId) payload.unitId = form.unitId;
        if (form.leaseId) payload.leaseId = form.leaseId;
        if (form.endDate) payload.endDate = form.endDate;
        if (form.departmentCenterId) payload.departmentCenterId = form.departmentCenterId;
        if (form.costCenterId) payload.costCenterId = form.costCenterId;
        await createSchedule(payload).unwrap();
      }
      setShowForm(false);
    } catch (err: any) {
      alertDialog(err?.data?.errors?.[0]?.message || `Failed to ${editId ? 'update' : 'create'} schedule`);
    }
  };

  const getTenantName = (s: any) => s.tenant.tenantType !== 'individual'
    ? s.tenant.companyName || ''
    : s.tenant.lastName || '';

  const sortedSchedules = useMemo(() => {
    if (!sortState) return schedules;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...schedules].sort((a, b) => {
      switch (sortState.field) {
        case 'charge':
          return (a.chargeType?.name || '').localeCompare(b.chargeType?.name || '') * dir;
        case 'tenant':
          return getTenantName(a).localeCompare(getTenantName(b)) * dir;
        case 'floorUnit': {
          const fa = a.unit?.floorNumber ?? Number.MAX_SAFE_INTEGER;
          const fb = b.unit?.floorNumber ?? Number.MAX_SAFE_INTEGER;
          if (fa !== fb) return (fa - fb) * dir;
          return (a.unit?.unitNumber || '').localeCompare(b.unit?.unitNumber || '', undefined, { numeric: true }) * dir;
        }
        case 'qty': {
          const qa = Number(resolveScheduleQty(a.chargeType, a.lease, a.quantity, a.description)) || 0;
          const qb = Number(resolveScheduleQty(b.chargeType, b.lease, b.quantity, b.description)) || 0;
          return (qa - qb) * dir;
        }
        case 'amount':
          return ((Number(a.amount) || 0) - (Number(b.amount) || 0)) * dir;
        case 'cycle':
          return (a.billingCycle || '').localeCompare(b.billingCycle || '') * dir;
        case 'startDate':
          return (a.startDate || '').localeCompare(b.startDate || '') * dir;
        case 'nextBilling':
          return (a.nextBillingDate || '').localeCompare(b.nextBillingDate || '') * dir;
        case 'status':
          return (a.status || '').localeCompare(b.status || '') * dir;
        case 'invoices':
          return ((a.invoiceCount || 0) - (b.invoiceCount || 0)) * dir;
        default:
          return 0;
      }
    });
  }, [schedules, sortState]);

  return (
    <div className="billing-page">
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div className="page-title-row">
          <div className="page-icon-lg">
            <CalendarClock size={22} />
          </div>
          <div>
            <h1>Billing Schedules</h1>
            <p>
              {meta ? `${meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="billing-schedules.write">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={openCreate}>
              New
            </button>
          </PermissionGuard>
          {activeView === 'list' && <TableSettingsButton settings={tableSettings} />}
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
            Close
          </button>
        </div>
      </div>

      <div className="sched-view-tabs">
        <button
          type="button"
          className={`sched-view-tab${activeView === 'list' ? ' active' : ''}`}
          onClick={() => setActiveView('list')}
        >
          All Schedules
        </button>
        <button
          type="button"
          className={`sched-view-tab${activeView === 'review' ? ' active' : ''}`}
          onClick={() => setActiveView('review')}
        >
          Review &amp; Confirm
        </button>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          {activeView === 'list' && (
            <SearchInput
              value={search}
              onChange={setSearch}
            />
          )}
          {activeView === 'review' && (
            <>
              <label className="sched-bill-date-inline" title="Bill Date (schedules due on or before this date)">
                <span className="sched-bill-date-label">Bill Date</span>
                <input
                  type="date"
                  value={reviewBillDate}
                  onChange={(e) => setReviewBillDate(e.target.value || todayIso())}
                />
              </label>
              <div
                className={`sched-bill-date-inline sched-bill-period-inline${billPeriodError ? ' is-error' : ''}`}
                title="Billing Period (saved on confirmed schedules as Current Bill Start / End Date)"
              >
                <span className="sched-bill-date-label">Billing Period</span>
                <input
                  type="date"
                  aria-label="Billing Period From"
                  value={reviewPeriodFrom}
                  onChange={(e) => {
                    setReviewPeriodFrom(e.target.value);
                    setBillPeriodError(false);
                  }}
                />
                <span className="sched-period-sep">–</span>
                <input
                  type="date"
                  aria-label="Billing Period To"
                  value={reviewPeriodTo}
                  onChange={(e) => {
                    setReviewPeriodTo(e.target.value);
                    setBillPeriodError(false);
                  }}
                />
              </div>
            </>
          )}
          <AddFilterBar
            fields={scheduleFilterFields}
            values={{
              currency: currencyFilter && currencyFilter !== listBaseCurrencyCode ? currencyFilter : '',
              status: activeView === 'list' ? statusFilter : '',
              cycle: activeView === 'list' ? cycleFilter : '',
              category: activeView === 'review' ? reviewCategoryFilter : '',
              floor: floorFilter,
            }}
            onChange={(key, value) => {
              if (key === 'currency') { setCurrencyFilter(value || listBaseCurrencyCode); setPage(1); }
              else if (key === 'status') { setStatusFilter(value); setPage(1); }
              else if (key === 'cycle') { setCycleFilter(value); setPage(1); }
              else if (key === 'category') { setReviewCategoryFilter(value || reviewCategoryOptions[0]?.id || ''); }
              else if (key === 'floor') { setFloorFilter(value); setPage(1); }
            }}
            onClearAll={() => {
              setCurrencyFilter(listBaseCurrencyCode);
              setFloorFilter('');
              if (activeView === 'list') {
                setStatusFilter('');
                setCycleFilter('');
              } else {
                setReviewPeriodFrom('');
                setReviewPeriodTo('');
                setBillPeriodError(false);
                if (reviewCategoryOptions.length > 0) {
                  setReviewCategoryFilter(reviewCategoryOptions[0].id);
                }
              }
              setPage(1);
            }}
          />
        </div>
      </div>

      {activeView === 'review' ? (
        <ScheduleReviewPanel
          propertyId={selectedProperty || undefined}
          currency={activeListCurrency}
          floorNumber={activeListFloorNumber}
          billDate={reviewBillDate}
          billPeriodFrom={reviewPeriodFrom}
          billPeriodTo={reviewPeriodTo}
          onBillPeriodInvalid={() => setBillPeriodError(true)}
          categoryFilter={reviewCategoryFilter}
          categoryLabel={activeReviewCategoryLabel}
        />
      ) : (
      <div className="billing-table-wrap">
        <TableScrollWrapper className="schedules-scroll">
          <table className="billing-table">
          <thead>
            <tr>
              {visibleColumns.map((col) => {
                const colMeta = SCHEDULE_COL_META[col.key];
                const alignCls = colMeta?.align === 'center' ? 'text-center' : colMeta?.align === 'right' ? 'text-right' : undefined;
                const sortField = col.key as ScheduleSortField;
                const sortKind = (col.key === 'qty' || col.key === 'amount' || col.key === 'invoices')
                  ? 'number'
                  : (col.key === 'startDate' || col.key === 'nextBilling')
                    ? 'date'
                    : 'text';
                return (
                  <th
                    key={col.key}
                    className={alignCls}
                    style={colMeta?.width ? { width: colMeta.width } : undefined}
                    aria-sort={getAriaSort(sortState?.field === sortField ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label={col.label}
                      order={sortState?.field === sortField ? sortState.order : null}
                      onClick={() => handleToggleSort(sortField)}
                      kind={sortKind}
                      align={colMeta?.align || 'left'}
                    />
                  </th>
                );
              })}
              <th className="text-center" style={{ width: 90 }}></th>
            </tr>
          </thead>
          <tbody>
            {isFetching && sortedSchedules.length === 0 ? (
              <TableSkeletonRows columns={visibleColumns.length + 1} rows={6} />
            ) : sortedSchedules.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length + 1}>
                  <div className="billing-empty">
                    No billing schedules found.
                  </div>
                </td>
              </tr>
            ) : (
              sortedSchedules.map(s => {
                const canEditSchedule = canWriteSchedules && ['active', 'confirmed', 'paused'].includes(s.status);
                return (
                  <tr key={s.id}>
                    {visibleColumns.map((col) => {
                      switch (col.key) {
                        case 'charge':
                          return (
                            <td key={col.key}>
                              <div className="cell-primary" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span
                                  className="user-name-link"
                                  role="button"
                                  tabIndex={0}
                                  title={canEditSchedule ? 'Edit schedule' : 'View schedule details'}
                                  onClick={() => openEdit(s)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      openEdit(s);
                                    }
                                  }}
                                >
                                  {s.chargeType.name}
                                </span>
                                {s.isTemporary && (
                                  <span
                                    style={{
                                      fontSize: 10,
                                      fontWeight: 700,
                                      padding: '1px 6px',
                                      borderRadius: 6,
                                      background: 'rgba(245, 158, 11, 0.14)',
                                      color: '#f59e0b',
                                      letterSpacing: '0.02em',
                                    }}
                                  >
                                    TEMP
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        case 'tenant':
                          return (
                            <td key={col.key}>
                              <div className="cell-primary">{getTenantName(s)}</div>
                            </td>
                          );
                        case 'floorUnit':
                          return (
                            <td key={col.key}>
                              {s.unit ? (
                                <>
                                  {(s.unit.floorLabel || s.unit.floorNumber != null) && (
                                    <div className="cell-primary">
                                      {s.unit.floorLabel || `Floor ${s.unit.floorNumber}`}
                                    </div>
                                  )}
                                  <div className="cell-secondary">{s.unit.unitNumber}</div>
                                </>
                              ) : (
                                <span style={{ color: 'var(--text-tertiary)' }}>—</span>
                              )}
                            </td>
                          );
                        case 'qty':
                          return (
                            <td key={col.key} className="text-center">
                              <span style={{ fontWeight: 600, fontSize: 13 }}>
                                {resolveScheduleQty(s.chargeType, s.lease, s.quantity, s.description)}
                              </span>
                            </td>
                          );
                        case 'amount':
                          return (
                            <td key={col.key} className="text-right">
                              <span className="cell-amount" title={formatAmount(s.amount)}>
                                {formatCompactAmount(s.amount)}
                              </span>
                            </td>
                          );
                        case 'cycle':
                          return (
                            <td key={col.key}>
                              <span style={{ fontSize: 12, textTransform: 'capitalize', color: 'var(--text-secondary)' }}>
                                {s.billingCycle.replace('_', ' ')}
                              </span>
                            </td>
                          );
                        case 'startDate':
                          return (
                            <td key={col.key}>
                              {s.startDate ? (
                                <div style={{ fontSize: 13 }}>{format(new Date(`${s.startDate.split('T')[0]}T00:00:00`), 'MMM d, yyyy')}</div>
                              ) : (
                                <span style={{ color: 'var(--text-tertiary)' }}>—</span>
                              )}
                            </td>
                          );
                        case 'nextBilling':
                          return (
                            <td key={col.key}>
                              {s.nextBillingDate ? (
                                <div style={{ fontSize: 13 }}>{format(new Date(`${s.nextBillingDate.split('T')[0]}T00:00:00`), 'MMM d, yyyy')}</div>
                              ) : (
                                <span style={{ color: 'var(--text-tertiary)' }}>—</span>
                              )}
                            </td>
                          );
                        case 'status':
                          return (
                            <td key={col.key} className="text-center">
                              <span className={`sched-status sched-status--${s.status}`}>
                                {s.status}
                              </span>
                            </td>
                          );
                        case 'invoices':
                          return (
                            <td key={col.key} className="text-center">
                              <span style={{
                                fontWeight: 700,
                                fontSize: 13,
                                color: s.invoiceCount > 0 ? 'var(--text-primary)' : 'var(--text-tertiary)',
                                background: s.invoiceCount > 0 ? 'rgba(99,102,241,0.1)' : 'transparent',
                                padding: '2px 9px',
                                borderRadius: 8,
                              }}>
                                {s.invoiceCount}
                              </span>
                            </td>
                          );
                        default:
                          return <td key={col.key}>—</td>;
                      }
                    })}
                    <td className="text-center">
                      <PermissionGuard permission="billing-schedules.write">
                        <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                          {['active', 'confirmed'].includes(s.status) && (
                            <button type="button" className="action-btn" onClick={() => handleAction(s.id, 'pause')} title="Pause schedule">
                              <Pause size={13} />
                            </button>
                          )}
                          {s.status === 'paused' && (
                            <button type="button" className="action-btn" onClick={() => handleAction(s.id, 'resume')} title="Resume schedule">
                              <Play size={13} />
                            </button>
                          )}
                          {['active', 'confirmed', 'paused'].includes(s.status) && (
                            <button type="button" className="action-btn danger" onClick={() => handleAction(s.id, 'cancel')} title="Cancel schedule">
                              <X size={13} />
                            </button>
                          )}
                        </div>
                      </PermissionGuard>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        </TableScrollWrapper>

        {meta && meta.total > 25 && (
          <div className="billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
            </div>
            <div className="page-btns">
              <button disabled={page === 1} onClick={() => setPage(p => p - 1)} title="Previous page">
                <ChevronLeft size={15} />
              </button>
              <span className="page-num-display">
                Page {meta.page} of {Math.max(meta.totalPages, 1)}
              </span>
              <button disabled={page >= meta.totalPages} onClick={() => setPage(p => p + 1)} title="Next page">
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      {/* ═══ Create / Edit Schedule Modal ═══ */}
      {showForm && (
        <div className="ud-modal-overlay" onClick={() => setShowForm(false)}>
          <div className="ud-modal-box billing-modal-lg" onClick={e => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                  {isViewOnly ? 'Schedule Details' : editId ? 'Edit Schedule' : 'New Billing Schedule'}
                  {isViewOnly && selectedSchedule && (
                    <span className={`sched-status sched-status--${selectedSchedule.status}`} style={{ fontSize: '0.72rem' }}>
                      {selectedSchedule.status}
                    </span>
                  )}
                </h2>
                <p>{isViewOnly ? 'Read-only billing schedule summary' : editId ? 'Update recurring billing schedule terms' : 'Configure a recurring billing schedule'}</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setShowForm(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <form onSubmit={handleSubmit} noValidate>
              <div className="ud-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
                <div className="sched-temp-row">
                  <label
                    className="ct-tax-check"
                    style={{
                      cursor: isViewOnly ? 'default' : 'pointer',
                      opacity: isViewOnly ? 0.7 : 1,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={form.isTemporary}
                      disabled={isViewOnly}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        if (checked) {
                          setForm({ ...form, isTemporary: true });
                        } else {
                          const hasActiveLease = Boolean(form.leaseId && filteredLeases.some(l => l.id === form.leaseId));
                          setForm({
                            ...form,
                            isTemporary: false,
                            tenantId: hasActiveLease ? form.tenantId : '',
                            leaseId: hasActiveLease ? form.leaseId : '',
                          });
                        }
                      }}
                    />
                    <span>Is Temporary</span>
                  </label>
                  <span className="sched-temp-hint">Allow scheduling for any tenant without an active lease</span>
                </div>

                <div className="inv-form-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>

                  {/* Row 1: Floor | Unit */}
                  <div className="inv-field">
                    <label>Floor</label>
                    <select value={floorId} disabled={isViewOnly || !form.propertyId} onChange={e => {
                      setFloorId(e.target.value);
                      setForm({
                        ...form,
                        unitId: '',
                        tenantId: form.isTemporary ? form.tenantId : '',
                        leaseId: '',
                      });
                    }}>
                      <option value="">{form.propertyId ? 'Select floor' : 'Select property first'}</option>
                      {floors.map(f => <option key={f.id} value={f.id}>{f.floorLabel}</option>)}
                    </select>
                  </div>
                  <div className="inv-field">
                    <label>Unit</label>
                    <select value={form.unitId} disabled={isViewOnly || !form.propertyId} onChange={e => {
                      const unitId = e.target.value;
                      if (form.isTemporary) {
                        const matchingLease = leases.find(l => l.unit?.id === unitId && l.tenant.id === form.tenantId);
                        setForm({ ...form, unitId, leaseId: matchingLease?.id || '' });
                      } else {
                        setForm({ ...form, unitId, tenantId: '', leaseId: '' });
                      }
                      if (unitId) setFloorId(deriveFloorId(unitId));
                    }}>
                      <option value="">{form.propertyId ? 'No specific unit' : 'Select property first'}</option>
                      {selectedSchedule?.unit && form.unitId === selectedSchedule.unit.id && !units.some(u => u.id === selectedSchedule.unit!.id) && (
                        <option value={selectedSchedule.unit.id}>{selectedSchedule.unit.unitNumber}</option>
                      )}
                      {units.map(u => <option key={u.id} value={u.id}>{u.unitNumber}</option>)}
                    </select>
                  </div>

                  {/* Row 2: Department | Cost Center */}
                  {isAccountingIntegrationActive && (
                    <>
                      <div className={`inv-field ${isDeptMissing ? 'inv-field-error' : ''}`}>
                        <label>Department <span className="req">*</span></label>
                        <select
                          className={isDeptMissing ? 'inv-input-error' : ''}
                          value={form.departmentCenterId}
                          disabled={isViewOnly}
                          onChange={e => setForm({ ...form, departmentCenterId: e.target.value, costCenterId: '' })}
                        >
                          <option value="">— Select —</option>
                          {departmentCenters.filter((d) => d.isActive !== false || d.id === form.departmentCenterId).map((d) => (
                            <option key={d.id} value={d.id}>{d.code}</option>
                          ))}
                        </select>
                        {isDeptMissing && <span className="inv-error-text">Department is required</span>}
                      </div>
                      <div className={`inv-field ${isCostCenterMissing ? 'inv-field-error' : ''}`}>
                        <label>Cost Center <span className="req">*</span></label>
                        <select
                          className={isCostCenterMissing ? 'inv-input-error' : ''}
                          value={form.costCenterId}
                          disabled={isViewOnly}
                          onChange={e => setForm({ ...form, costCenterId: e.target.value })}
                        >
                          <option value="">— Select —</option>
                          {costCenters
                            .filter((c) => {
                              if (c.id === form.costCenterId) return true;
                              if (c.isActive === false) return false;
                              return !form.departmentCenterId || !c.departmentCenterId || c.departmentCenterId === form.departmentCenterId;
                            })
                            .map((c) => (
                              <option key={c.id} value={c.id}>{c.code}</option>
                            ))}
                        </select>
                        {isCostCenterMissing && <span className="inv-error-text">Cost Center is required</span>}
                      </div>
                    </>
                  )}

                  {/* Row 3: Tenant * | Charge Type * */}
                  <div className={`inv-field ${isTenantMissing ? 'inv-field-error' : ''}`}>
                    <label>Tenant <span className="req">*</span></label>
                    {form.isTemporary ? (
                      <TenantBrowser
                        id="schedule-tenant-temp"
                        value={form.tenantId}
                        disabled={isViewOnly || !form.propertyId}
                        clearable={!isViewOnly}
                        error={isTenantMissing}
                        placeholder={!form.propertyId ? 'Select property first' : 'Select tenant…'}
                        emptyMessage="No tenants found"
                        items={(() => {
                          const list: TenantBrowserItem[] = tenants.map((t) => tenantToBrowserItem(t));
                          if (selectedSchedule && form.tenantId && !tenants.some(t => t.id === form.tenantId)) {
                            const full = tenantsById.get(form.tenantId);
                            list.unshift(
                              full
                                ? tenantToBrowserItem(full)
                                : {
                                    id: form.tenantId,
                                    tenantCode: (selectedSchedule.tenant.firstName || '').trim() || null,
                                    name: (selectedSchedule.tenant.lastName || selectedSchedule.tenant.companyName || selectedSchedule.tenant.firstName || 'Selected tenant').trim(),
                                    mobile: null,
                                    idNumber: null,
                                  },
                            );
                          }
                          return list;
                        })()}
                        onChange={(val) => {
                          const matchingLease = filteredLeases.find(l => l.tenant.id === val);
                          setForm({
                            ...form,
                            tenantId: val,
                            leaseId: matchingLease?.id || '',
                          });
                        }}
                      />
                    ) : (
                      <TenantBrowser
                        id="schedule-tenant"
                        value={form.leaseId || (isViewOnly ? form.tenantId : '')}
                        disabled={isViewOnly || !form.propertyId}
                        clearable={!isViewOnly}
                        error={isTenantMissing}
                        placeholder={
                          !form.propertyId
                            ? 'Select property first'
                            : (filteredLeases.length > 0 || (selectedSchedule && (form.leaseId || isViewOnly)))
                            ? 'Select tenant…'
                            : 'No active leases'
                        }
                        emptyMessage="No active leases"
                        items={(() => {
                          const list: TenantBrowserItem[] = filteredLeases.map((l) => {
                            const full = tenantsById.get(l.tenant.id);
                            if (full) {
                              return {
                                ...tenantToBrowserItem(full),
                                id: l.id,
                              };
                            }
                            const name = (l.tenant.lastName || l.tenant.companyName || l.tenant.firstName || '').trim();
                            return {
                              id: l.id,
                              tenantCode: (l.tenant.firstName || '').trim() || null,
                              name: name || '—',
                              mobile: null,
                              idNumber: null,
                            };
                          });
                          const fallbackVal = form.leaseId || (isViewOnly ? form.tenantId : '');
                          if (selectedSchedule && fallbackVal && !list.some(item => item.id === fallbackVal)) {
                            const full = tenantsById.get(selectedSchedule.tenant.id);
                            list.unshift(
                              full
                                ? { ...tenantToBrowserItem(full), id: fallbackVal }
                                : {
                                    id: fallbackVal,
                                    tenantCode: (selectedSchedule.tenant.firstName || '').trim() || null,
                                    name: (selectedSchedule.tenant.lastName || selectedSchedule.tenant.companyName || selectedSchedule.tenant.firstName || 'Selected tenant').trim(),
                                    mobile: null,
                                    idNumber: null,
                                  },
                            );
                          }
                          return list;
                        })()}
                        onChange={(val) => {
                          const lease = leases.find(l => l.id === val);
                          const unitId = lease?.unit?.id || form.unitId;
                          const currentCt = chargeTypes.find(ct => ct.id === form.chargeTypeId) || selectedSchedule?.chargeType;
                          setForm({
                            ...form,
                            leaseId: lease?.id || '',
                            tenantId: lease?.tenant.id || '',
                            unitId,
                            quantity: isBaseRentCharge(currentCt)
                              ? (isPartialLease(lease) ? 1 : (lease?.leaseTermMonths ?? form.quantity))
                              : 1,
                          });
                          if (lease?.unit?.id) setFloorId(deriveFloorId(lease.unit.id));
                        }}
                      />
                    )}
                    {isTenantMissing && <span className="inv-error-text">Tenant is required</span>}
                  </div>
                  <div className="inv-field">
                    <label>Charge Type <span className="req">*</span></label>
                    <ChargeTypeBrowser
                      variant="field"
                      chargeTypes={
                        selectedSchedule?.chargeType &&
                        !filteredChargeTypes.some(ct => ct.id === selectedSchedule.chargeType.id)
                          ? [
                              ...filteredChargeTypes,
                              {
                                ...(selectedSchedule.chargeType as any),
                                isActive: true,
                                isTaxable: false,
                                taxRate: 0,
                              },
                            ]
                          : filteredChargeTypes
                      }
                      value={form.chargeTypeId}
                      onChange={(nextCtId) => {
                        const nextCt = chargeTypes.find(ct => ct.id === nextCtId);
                        const lease = leases.find(l => l.id === form.leaseId);
                        const targetLease = lease ?? selectedSchedule?.lease;
                        const nextQty = isBaseRentCharge(nextCt)
                          ? (isPartialLease(targetLease) ? 1 : (targetLease?.leaseTermMonths ?? 1))
                          : 1;
                        setForm({ ...form, chargeTypeId: nextCtId, quantity: nextQty });
                      }}
                      disabled={isViewOnly || (isAccountingIntegrationActive && !form.departmentCenterId && !form.costCenterId)}
                      error={isChargeTypeMissing}
                      clearable={!isViewOnly}
                      placeholder={
                        isAccountingIntegrationActive && !form.departmentCenterId && !form.costCenterId
                          ? 'Select Dept / CC first…'
                          : filteredChargeTypes.length === 0
                          ? 'No matching charge types'
                          : 'Select charge type…'
                      }
                      emptyMessage="No matching charge types for the selected Dept / Cost Center"
                    />
                    {isChargeTypeMissing && <span className="inv-error-text">Charge type is required</span>}
                  </div>

                  {/* Row 4: Qty | Amount * */}
                  <div className="inv-field">
                    <label>Qty</label>
                    <input type="number" min={0} step="any" value={form.quantity} disabled={isViewOnly}
                      onChange={e => setForm({ ...form, quantity: Number(e.target.value) })} />
                  </div>
                  <div className="inv-field">
                    <label>Amount <span className="req">*</span></label>
                    <input
                      type="number"
                      className={isAmountMissing ? 'inv-input-error' : ''}
                      min={0}
                      step={0.01}
                      value={form.amount}
                      disabled={isViewOnly}
                      onChange={e => setForm({ ...form, amount: Number(e.target.value) })}
                    />
                    {isAmountMissing && <span className="inv-error-text">Amount must be greater than 0</span>}
                  </div>

                  {/* Row 5: Currency | Base Amount */}
                  <div className="inv-field">
                    <label>Currency</label>
                    <select
                      value={form.currency}
                      disabled
                      title="Currency is set from the selected Unit and cannot be changed here"
                      style={{ background: 'var(--bg-tertiary)', color: 'var(--text-muted)', cursor: 'not-allowed' }}
                      onChange={() => {}}
                    >
                      <option value="">{form.unitId ? 'Select a unit currency…' : 'Select a unit first'}</option>
                      {currencyCodes.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div className="inv-field">
                    <label>Base Amount</label>
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={baseAmount != null ? `${baseAmount.toFixed(2)} ${baseCurrencyCode}` : ''}
                      placeholder={baseCurrencyCode ? `— no rate set for ${form.currency || 'this currency'} —` : '— not set in Currency Setup —'}
                      style={{ background: 'var(--bg-tertiary)', color: baseAmount != null ? 'var(--text-primary)' : 'var(--text-muted)', cursor: 'not-allowed' }}
                    />
                  </div>

                  {/* Row 6: Billing Cycle * | Billing Day (of month) * */}
                  <div className="inv-field">
                    <label>Billing Cycle <span className="req">*</span></label>
                    <select
                      className={isBillingCycleMissing ? 'inv-input-error' : ''}
                      value={form.billingCycle}
                      disabled={isViewOnly}
                      onChange={e => setForm({ ...form, billingCycle: e.target.value })}
                    >
                      {BILLING_CYCLES.map(c => (
                        <option key={c} value={c}>{c.replace('_', '-').replace(/\b\w/g, l => l.toUpperCase())}</option>
                      ))}
                    </select>
                    {isBillingCycleMissing && <span className="inv-error-text">Billing cycle is required</span>}
                  </div>
                  <div className="inv-field">
                    <label>Billing Day (of month) <span className="req">*</span></label>
                    <input
                      type="number"
                      className={isBillingDayMissing ? 'inv-input-error' : ''}
                      min={1}
                      max={28}
                      value={form.billingDay}
                      disabled={isViewOnly}
                      onChange={e => setForm({ ...form, billingDay: Number(e.target.value) })}
                    />
                    {isBillingDayMissing && <span className="inv-error-text">Billing day must be between 1 and 28</span>}
                  </div>

                  {/* Row 7: Start Date * | End Date (optional) */}
                  <div className="inv-field">
                    <label>Start Date <span className="req">*</span></label>
                    <input
                      type="date"
                      className={isStartDateMissing ? 'inv-input-error' : ''}
                      value={form.startDate}
                      disabled={isViewOnly}
                      onChange={e => setForm({ ...form, startDate: e.target.value })}
                    />
                    {isStartDateMissing && <span className="inv-error-text">Start date is required</span>}
                  </div>
                  <div className="inv-field">
                    <label>End Date (optional)</label>
                    <input type="date" value={form.endDate} disabled={isViewOnly}
                      onChange={e => setForm({ ...form, endDate: e.target.value })} />
                  </div>

                  {/* Row 8: Payment Due (days after billing) | Description (optional) */}
                  <div className="inv-field">
                    <label>Payment Due (days after billing)</label>
                    <input type="number" min={0} max={90} value={form.paymentDueDays} disabled={isViewOnly}
                      onChange={e => setForm({ ...form, paymentDueDays: Number(e.target.value) })} />
                  </div>
                  <div className="inv-field">
                    <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Description (optional)</span>
                      <span style={{ fontSize: '0.7rem', fontWeight: 500, color: form.description.length >= 25 ? '#ef4444' : 'var(--text-muted)', textTransform: 'none', letterSpacing: 0 }}>
                        {form.description.length} / 25
                      </span>
                    </label>
                    <input
                      placeholder="e.g. Monthly rent Unit A1"
                      value={form.description}
                      maxLength={25}
                      disabled={isViewOnly}
                      onChange={e => setForm({ ...form, description: e.target.value.slice(0, 25) })}
                    />
                  </div>

                  {/* Row 9: Current & Previous Billing Period (read-only audit info on existing schedules) */}
                  {editId && selectedSchedule && (
                    <>
                      <div className="inv-field">
                        <label>Current Bill Period</label>
                        <input
                          type="text"
                          readOnly
                          disabled
                          value={
                            selectedSchedule.currentBillStartDate && selectedSchedule.currentBillEndDate
                              ? `${format(new Date(`${selectedSchedule.currentBillStartDate.split('T')[0]}T00:00:00`), 'MMM d, yyyy')} – ${format(new Date(`${selectedSchedule.currentBillEndDate.split('T')[0]}T00:00:00`), 'MMM d, yyyy')}`
                              : '—'
                          }
                          style={{ background: 'var(--bg-tertiary)', color: selectedSchedule.currentBillStartDate ? 'var(--text-primary)' : 'var(--text-muted)', cursor: 'not-allowed' }}
                        />
                      </div>
                      <div className="inv-field">
                        <label>Previous Bill Period</label>
                        <input
                          type="text"
                          readOnly
                          disabled
                          value={
                            selectedSchedule.preBillStartDate && selectedSchedule.preBillEndDate
                              ? `${format(new Date(`${selectedSchedule.preBillStartDate.split('T')[0]}T00:00:00`), 'MMM d, yyyy')} – ${format(new Date(`${selectedSchedule.preBillEndDate.split('T')[0]}T00:00:00`), 'MMM d, yyyy')}`
                              : '—'
                          }
                          style={{ background: 'var(--bg-tertiary)', color: selectedSchedule.preBillStartDate ? 'var(--text-primary)' : 'var(--text-muted)', cursor: 'not-allowed' }}
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>
              <div className="ud-modal-footer">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowForm(false)}>
                  {isViewOnly ? 'Close' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="pms-act-btn pms-act-btn--primary"
                  disabled={isViewOnly || creating || updating}
                  title={isViewOnly && selectedSchedule ? `Cannot update a ${selectedSchedule.status} schedule` : undefined}
                >
                  {(creating || updating) ? 'Saving…' : editId ? 'Update Schedule' : 'Create Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
