import { TableSkeleton, TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import {
  useGetInvoicesQuery,
  useRunBillingMutation, useGetBillingSchedulesQuery, useGetPendingScheduleSummaryQuery,
  useVoidInvoiceMutation, useSendInvoiceMutation, useBulkIssueInvoicesMutation,
  useLazyGetInvoicePdfQuery,
  useGetCurrencyRatesQuery,
} from '../../../store/api/billingApi';
import { usePushInvoicesToV6ErpMutation } from '../../../store/api/integrationsApi';
import { useGetFloorSetupsQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import {
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  Receipt,
  Send,
  Ban,
  Download,
  XCircle,
  X,
  UploadCloud,
  CheckCircle2,
} from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import './BillingPage.css';

import {
  formatFullAmount,
  formatCompactAmount as formatCompactAmountHelper,
} from '../../../utils/formatCurrency';
import { formatLocalIsoDate } from '../../../utils/formatDate';

const STATUS_OPTIONS = ['', 'draft', 'issued', 'sent', 'partially_paid', 'paid', 'overdue', 'void', 'disputed'];

const INVOICE_COLUMNS: TableColumnDef[] = [
  { key: 'invoiceNumber', label: 'Invoice #',    required: true },
  { key: 'invoiceDate',   label: 'Invoice Date' },
  { key: 'tenant',        label: 'Tenant' },
  { key: 'unit',          label: 'Unit' },
  { key: 'total',         label: 'Total' },
  { key: 'paid',          label: 'Paid' },
  { key: 'status',        label: 'Status' },
  { key: 'dueDate',       label: 'Due Date' },
];

const INVOICE_COL_META: Record<string, { width: number; align?: 'center' | 'right' }> = {
  invoiceNumber: { width: 145 },
  invoiceDate:   { width: 115 },
  tenant:        { width: 165 },
  unit:          { width: 120 },
  total:         { width: 115, align: 'right' },
  paid:          { width: 115, align: 'right' },
  status:        { width: 120, align: 'center' },
  dueDate:       { width: 115 },
};
const formatAmount = (amount: string | number) =>
  formatFullAmount(amount, { minDecimals: 2, maxDecimals: 2 });
const formatCompactAmount = (amount: string | number) =>
  formatCompactAmountHelper(amount, { minDecimals: 2, maxDecimals: 2 });

const getTenantName = (record: { tenant?: { tenantType?: string | null; companyName?: string | null; lastName?: string | null; firstName?: string | null } | null }) => {
  if (!record.tenant) return '—';
  if (record.tenant.tenantType && record.tenant.tenantType !== 'individual') {
    return record.tenant.companyName || '—';
  }
  return record.tenant.lastName || record.tenant.firstName || '—';
};

function buildCurrencyOptions(
  currencyRates: Array<{ currency?: string; isBaseCurrency?: boolean }>,
  baseCurrencyCode: string,
): Array<{ code: string; isBase: boolean }> {
  const map = new Map<string, boolean>();
  for (const r of currencyRates) {
    if (!r.currency) continue;
    map.set(r.currency, Boolean(map.get(r.currency) || r.isBaseCurrency));
  }
  if (map.size === 0) {
    map.set(baseCurrencyCode, true);
  }
  return Array.from(map.entries())
    .sort((a, b) => (b[1] ? 1 : 0) - (a[1] ? 1 : 0) || a[0].localeCompare(b[0]))
    .map(([code, isBase]) => ({ code, isBase }));
}

interface SavedInvoiceListState {
  propertyFilter: string;
  page: number;
  pageSize: number;
  status: string;
  currencyFilter: string;
  billType: string;
  floorFilter?: string;
  fromDate: string;
  toDate: string;
  search: string;
}

const INVOICE_LIST_STATE_KEY = 'pms_invoice_list_state';

function loadSavedInvoiceListState(currentPropertyFilter: string): Partial<SavedInvoiceListState> {
  try {
    const raw = sessionStorage.getItem(INVOICE_LIST_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedInvoiceListState;
    if (parsed.propertyFilter !== currentPropertyFilter) return {};
    return parsed;
  } catch {
    return {};
  }
}

export default function InvoiceListPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const tableSettings = useTableSettings('billing_invoices_list', INVOICE_COLUMNS);
  const visibleColumns = useMemo(
    () =>
      tableSettings.visibleKeys
        .map((k) => INVOICE_COLUMNS.find((c) => c.key === k))
        .filter((c): c is TableColumnDef => Boolean(c)),
    [tableSettings.visibleKeys],
  );
  const urlSearch = searchParams.get('search') || '';
  const urlStatus = searchParams.get('status') || '';
  const activePropertyFilter = useSelectedPropertyFilter();
  const initialSaved = useMemo(() => loadSavedInvoiceListState(activePropertyFilter), []);

  const [page, setPage] = useState<number>(() => (urlSearch || urlStatus ? 1 : initialSaved.page || 1));
  const pageSize = 25;
  const [status, setStatus] = useState<string>(() => urlStatus || initialSaved.status || '');
  const [currencyFilter, setCurrencyFilter] = useState<string>(() => initialSaved.currencyFilter || '');
  const [billType, setBillType] = useState<string>(() => initialSaved.billType || '');
  const [floorFilter, setFloorFilter] = useState<string>(() => initialSaved.floorFilter || '');
  const [fromDate, setFromDate] = useState<string>(() => initialSaved.fromDate || '');
  const [toDate, setToDate] = useState<string>(() => initialSaved.toDate || '');
  const [search, setSearch] = useState<string>(() => urlSearch || initialSaved.search || '');
  useEffect(() => {
    if (urlSearch) {
      setSearch(urlSearch);
      setPage(1);
    }
  }, [urlSearch]);
  useEffect(() => {
    if (urlStatus) {
      setStatus(urlStatus);
      setPage(1);
    }
  }, [urlStatus]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [runBillingModalOpen, setRunBillingModalOpen] = useState(false);
  type InvoiceSortField = 'invoiceNumber' | 'invoiceDate' | 'tenant' | 'unit' | 'total' | 'paid' | 'status' | 'dueDate';
  const [sortState, setSortState] = useState<SortState<InvoiceSortField> | null>({ field: 'invoiceDate', order: 'desc' });
  const handleToggleSort = (field: InvoiceSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  // Fetch currency rates scoped to the active property (or company-wide when All Properties is selected)
  const { data: currencyRatesData } = useGetCurrencyRatesQuery(
    activePropertyFilter ? { propertyId: activePropertyFilter } : undefined,
  );
  const currencyRates = currencyRatesData?.data ?? [];
  const baseCurrencyCode = currencyRates.find(r => r.isBaseCurrency)?.currency || 'MMK';

  const currencyOptions = useMemo(
    () => buildCurrencyOptions(currencyRates, baseCurrencyCode),
    [currencyRates, baseCurrencyCode],
  );

  const { data: floorsData } = useGetFloorSetupsQuery(
    activePropertyFilter ? { propertyId: activePropertyFilter } : undefined,
  );
  const floorOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of floorsData?.data ?? []) {
      if (!map.has(f.floorNumber)) {
        map.set(f.floorNumber, f.floorLabel?.trim() || `Floor ${f.floorNumber}`);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([floorNumber, floorLabel]) => ({ floorNumber, floorLabel }));
  }, [floorsData]);

  // Reset currency & floor filters and page only when the sidebar's Active Property actually changes
  const prevPropertyFilterRef = useRef(activePropertyFilter);
  useEffect(() => {
    if (prevPropertyFilterRef.current !== activePropertyFilter) {
      prevPropertyFilterRef.current = activePropertyFilter;
      setCurrencyFilter('');
      setFloorFilter('');
      setPage(1);
      setSelectedIds(new Set());
    }
  }, [activePropertyFilter]);

  const activeCurrency = currencyFilter === 'ALL' ? undefined : (currencyFilter || baseCurrencyCode);
  const activeFloorNumber = floorFilter !== '' ? Number(floorFilter) : undefined;

  const invoiceFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'currency',
      label: 'Currency',
      options: [
        ...currencyOptions.map((c) => ({
          value: c.code,
          label: `${c.code}${c.isBase ? ' (Base)' : ''}`,
        })),
        { value: 'ALL', label: 'All Currencies' },
      ],
    },
    {
      key: 'status',
      label: 'Status',
      options: STATUS_OPTIONS.filter(Boolean).map((s) => ({
        value: s,
        label: s.replace('_', ' ').replace(/\b\w/g, (l) => l.toUpperCase()),
      })),
    },
    {
      key: 'billType',
      label: 'Invoice Type',
      options: [
        { value: 'monthly', label: 'Monthly Invoice' },
        { value: 'rental', label: 'Rental Invoice' },
        { value: 'deposit', label: 'Deposit Invoice' },
        { value: 'other', label: 'Other' },
      ],
    },
    ...(floorOptions.length > 0
      ? [{
          key: 'floor',
          label: 'Floor',
          options: floorOptions.map((f) => ({
            value: String(f.floorNumber),
            label: f.floorLabel,
          })),
        }]
      : []),
    {
      key: 'dateRange',
      label: 'Date Range',
      type: 'date-range',
      fromKey: 'fromDate',
      toKey: 'toDate',
    },
  ], [currencyOptions, floorOptions]);

  // Debounce the search box so typing doesn't fire a request per keystroke.
  const [debouncedSearch, setDebouncedSearch] = useState<string>(() => urlSearch || initialSaved.search || '');
  const prevSearchRef = useRef(search);
  useEffect(() => {
    if (prevSearchRef.current === search) return;
    prevSearchRef.current = search;
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
      setSelectedIds(new Set());
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // Persist current filters, search, and pagination so navigating to Invoice Detail and back preserves them.
  useEffect(() => {
    try {
      const stateToSave: SavedInvoiceListState = {
        propertyFilter: activePropertyFilter,
        page,
        pageSize,
        status,
        currencyFilter,
        billType,
        floorFilter,
        fromDate,
        toDate,
        search,
      };
      sessionStorage.setItem(INVOICE_LIST_STATE_KEY, JSON.stringify(stateToSave));
    } catch {
      // Ignore storage quota errors
    }
  }, [activePropertyFilter, page, pageSize, status, currencyFilter, billType, floorFilter, fromDate, toDate, search]);

  const sortByParam = sortState
    ? ({
        invoiceNumber: 'invoiceNumber',
        invoiceDate: 'issueDate',
        tenant: 'tenant',
        unit: 'unit',
        total: 'totalAmount',
        paid: 'paidAmount',
        status: 'status',
        dueDate: 'dueDate',
      } as const)[sortState.field]
    : 'issueDate';
  const sortOrderParam = sortState ? sortState.order : 'desc';

  const { data, isFetching, refetch } = useGetInvoicesQuery({
    propertyId: activePropertyFilter || undefined,
    status: status || undefined,
    currency: activeCurrency,
    billType: billType || undefined,
    floorNumber: activeFloorNumber,
    from: fromDate || undefined,
    to: toDate || undefined,
    search: debouncedSearch || undefined,
    sortBy: sortByParam,
    sortOrder: sortOrderParam,
    includeLines: false,
    page, limit: pageSize,
  });

  // Fetch all "issued" invoices across all pages matching current filters so "Select All"
  // and Bulk / V6 ERP actions operate across all pages rather than only the current page.
  const { data: allIssuedData, refetch: refetchAllIssued } = useGetInvoicesQuery(
    {
      propertyId: activePropertyFilter || undefined,
      status: 'issued',
      currency: activeCurrency,
      billType: billType || undefined,
      floorNumber: activeFloorNumber,
      from: fromDate || undefined,
      to: toDate || undefined,
      search: debouncedSearch || undefined,
      sortBy: 'issueDate',
      sortOrder: 'desc',
      includeLines: false,
      all: true,
    },
    { skip: Boolean(status && status !== 'issued') },
  );

  // Fetch all "draft" invoices matching current filters so Draft rows can be bulk-issued across pages.
  const { data: allDraftData, refetch: refetchAllDraft } = useGetInvoicesQuery(
    {
      propertyId: activePropertyFilter || undefined,
      status: 'draft',
      currency: activeCurrency,
      billType: billType || undefined,
      floorNumber: activeFloorNumber,
      from: fromDate || undefined,
      to: toDate || undefined,
      search: debouncedSearch || undefined,
      sortBy: 'issueDate',
      sortOrder: 'desc',
      includeLines: false,
      all: true,
    },
    { skip: Boolean(status && status !== 'draft') },
  );

  const [runBilling, { isLoading: runningBilling }] = useRunBillingMutation();
  const [voidInvoice] = useVoidInvoiceMutation();
  const [sendInvoice] = useSendInvoiceMutation();
  const [bulkIssueInvoices, { isLoading: bulkIssuing }] = useBulkIssueInvoicesMutation();
  const [triggerPdf] = useLazyGetInvoicePdfQuery();
  const [pushInvoicesToV6Erp, { isLoading: pushingToV6 }] = usePushInvoicesToV6ErpMutation();
  const { isV6PushActive: isV6Active } = useV6IntegrationStatus(activePropertyFilter || undefined);
  const confirmDialog = useConfirm();

  const invoices = data?.data || [];
  const meta = data?.meta;
  const allIssuedInvoices = useMemo(
    () => (status && status !== 'issued' ? [] : (allIssuedData?.data || [])),
    [allIssuedData, status],
  );
  const allDraftInvoices = useMemo(
    () => (status && status !== 'draft' ? [] : (allDraftData?.data || [])),
    [allDraftData, status],
  );
  const allSelectableInvoices = useMemo(() => {
    const byId = new Map<string, typeof invoices[number]>();
    for (const inv of allDraftInvoices) byId.set(inv.id, inv);
    for (const inv of allIssuedInvoices) byId.set(inv.id, inv);
    for (const inv of invoices) {
      if (inv.status === 'draft' || inv.status === 'issued') byId.set(inv.id, inv);
    }
    return Array.from(byId.values());
  }, [allDraftInvoices, allIssuedInvoices, invoices]);

  // V6 ERP result modal state
  const [v6ErpResult, setV6ErpResult] = useState<null | {
    sent: number; failed: number; skipped: number;
    results: Array<{ invoiceId: string; invoiceNumber: string; customerCode: string; status: string; error?: string }>;
    message: string;
  }>(null);

  // Convert an amount from `fromCurrency` to the property's base currency using the
  // same two-hop method used across the rest of the app (currency → base via rate/operator).
  const toBase = (amount: number, fromCurrency: string): number => {
    if (!fromCurrency || fromCurrency === baseCurrencyCode) return amount;
    const row = currencyRates.find(r => r.currency === fromCurrency);
    if (!row) return amount;
    return row.operator === 'divide' ? amount / Number(row.rate) : amount * Number(row.rate);
  };

  // Two-hop conversion: fromCurrency → base → toCurrency
  const convertCurrency = (amount: number, fromCurrency: string, toCurrency: string): number => {
    if (!fromCurrency || !toCurrency || fromCurrency === toCurrency) return amount;
    const baseAmount = toBase(amount, fromCurrency);
    if (toCurrency === baseCurrencyCode) return baseAmount;
    const toRow = currencyRates.find(r => r.currency === toCurrency);
    if (!toRow) return baseAmount;
    return toRow.operator === 'divide' ? baseAmount * Number(toRow.rate) : baseAmount / Number(toRow.rate);
  };

  // ── Selection Helpers (Draft & Issued Invoices Across All Pages) ──────────
  const toggleSelect = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (allSelectableInvoices.length === 0) return;
    if (allSelectableInvoices.every(inv => selectedIds.has(inv.id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(allSelectableInvoices.map(i => i.id)));
    }
  }, [allSelectableInvoices, selectedIds]);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const selectedInvoices = useMemo(
    () => allSelectableInvoices.filter(inv => selectedIds.has(inv.id)),
    [allSelectableInvoices, selectedIds],
  );
  const selectedDrafts = useMemo(
    () => selectedInvoices.filter(inv => inv.status === 'draft' && inv.invoiceType === 'invoice'),
    [selectedInvoices],
  );
  const selectedIssued = useMemo(
    () => selectedInvoices.filter(inv => inv.status === 'issued'),
    [selectedInvoices],
  );

  const selectionSummaryLabel = useMemo(() => {
    if (selectedDrafts.length > 0 && selectedIssued.length > 0) {
      return `invoice${selectedInvoices.length !== 1 ? 's' : ''} selected (${selectedDrafts.length} draft, ${selectedIssued.length} issued)`;
    }
    if (selectedDrafts.length > 0) {
      return `draft invoice${selectedDrafts.length !== 1 ? 's' : ''} selected`;
    }
    if (selectedIssued.length > 0) {
      return `issued invoice${selectedIssued.length !== 1 ? 's' : ''} selected`;
    }
    return `invoice${selectedInvoices.length !== 1 ? 's' : ''} selected`;
  }, [selectedDrafts.length, selectedIssued.length, selectedInvoices.length]);

  // ── Bulk Actions ───────────────────────────
  const handleBulkIssue = async () => {
    if (selectedDrafts.length === 0) return toast.error('No draft invoices selected');
    if (!(await confirmDialog(
      `Issue ${selectedDrafts.length} draft invoice(s)?\n\nThis will finalize them, post accounting entries, and notify tenants.`,
      {
        title: 'Issue Draft Invoices',
        confirmText: `Issue ${selectedDrafts.length} Invoice${selectedDrafts.length > 1 ? 's' : ''}`,
        variant: 'primary',
      },
    ))) return;

    setBulkProcessing(true);
    try {
      const result = await bulkIssueInvoices({ invoiceIds: selectedDrafts.map(i => i.id) }).unwrap();
      const issuedCount = result.data?.issued ?? 0;
      const failedCount = result.data?.failed?.length ?? 0;
      clearSelection();
      refetch();
      if (!status || status === 'issued') refetchAllIssued();
      if (!status || status === 'draft') refetchAllDraft();
      if (issuedCount > 0) {
        toast.success(`Issued ${issuedCount} invoice(s)${failedCount > 0 ? `, ${failedCount} failed` : ''}`);
      } else if (failedCount > 0) {
        toast.error(result.data.failed[0]?.message || `Failed to issue ${failedCount} invoice(s)`);
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to issue draft invoices');
    } finally {
      setBulkProcessing(false);
    }
  };

  const handleBulkSend = async () => {
    const sendable = selectedInvoices.filter(inv => inv.status === 'issued');
    if (sendable.length === 0) return toast.error('No issued invoices selected');
    if (!(await confirmDialog(`Send ${sendable.length} issued invoice(s) to tenants via email?`))) return;

    setBulkProcessing(true);
    let success = 0, failed = 0;
    for (const inv of sendable) {
      try { await sendInvoice(inv.id).unwrap(); success++; }
      catch { failed++; }
    }
    setBulkProcessing(false);
    clearSelection();
    refetch();
    refetchAllIssued();
    toast.success(`Sent ${success} invoice(s)${failed > 0 ? `, ${failed} failed` : ''}`);
  };

  const handleBulkVoid = async () => {
    const voidable = selectedInvoices.filter(inv => inv.status === 'draft' || inv.status === 'issued');
    if (voidable.length === 0) return toast.error('No draft or issued invoices selected');
    const reason = prompt(`Void ${voidable.length} selected invoice(s)? Enter reason:`);
    if (!reason) return;

    setBulkProcessing(true);
    let success = 0, failed = 0;
    for (const inv of voidable) {
      try { await voidInvoice({ id: inv.id, reason }).unwrap(); success++; }
      catch { failed++; }
    }
    setBulkProcessing(false);
    clearSelection();
    refetch();
    if (!status || status === 'issued') refetchAllIssued();
    if (!status || status === 'draft') refetchAllDraft();
    toast.success(`Voided ${success} invoice(s)${failed > 0 ? `, ${failed} failed` : ''}`);
  };

  const handleBulkDownload = async () => {
    setBulkProcessing(true);
    let success = 0, failed = 0;
    for (const inv of selectedInvoices) {
      try {
        const result = await triggerPdf(inv.id, false).unwrap();
        const url = typeof result === 'string' ? result : (result as any)?.data?.url;
        if (url) {
          window.open(url, '_blank');
          if (url.startsWith('blob:')) {
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
          }
          success++;
        }
      } catch { failed++; }
    }
    setBulkProcessing(false);
    toast.success(`Opened ${success} PDF(s)${failed > 0 ? `, ${failed} failed` : ''}`);
  };

  const handleRunBilling = async (propertyId: string, asOfDate: string, allowPending?: boolean) => {
    try {
      const result = await runBilling({ propertyId: propertyId || undefined, asOfDate, allowPending }).unwrap();
      toast.success(`Generated ${result.data.generated} invoices from ${result.data.processed} schedules.`);
      if (result.data.errors.length > 0) {
        toast.error(`${result.data.errors.length} errors occurred during billing run`);
      }
      setRunBillingModalOpen(false);
      if (!status || status === 'issued') refetchAllIssued();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to run billing');
    }
  };

  // ── V6 ERP Handlers ────────────────────────────────────────────────────────

  /** Send issued invoices across all pages (or currently selected issued invoices) to V6 ERP (header button) */
  const handleSendAllToV6Erp = async () => {
    const targetIssued = selectedInvoices.length > 0 ? selectedIssued : allIssuedInvoices;
    const issuedCount = targetIssued.length;
    if (issuedCount === 0) {
      return toast.error(
        selectedInvoices.length > 0
          ? 'None of the selected invoices have status "issued". Issue draft invoices first.'
          : 'No "issued" invoices found to send.',
      );
    }
    if (!(await confirmDialog(
      `Send ${issuedCount} issued invoice(s) to V6 ERP?\n\nOnly invoices with status "issued" will be sent. Status will change to "sent" upon completion.`,
    ))) return;
    try {
      const result = await pushInvoicesToV6Erp({
        invoiceIds: targetIssued.map(i => i.id),
        propertyId: activePropertyFilter || undefined,
      }).unwrap();
      setV6ErpResult(result.data);
      clearSelection();
      refetch();
      refetchAllIssued();
      if (result.data.sent > 0) toast.success(`${result.data.sent} invoice(s) sent to V6 ERP (status changed to sent).`);
      if (result.data.failed > 0) toast.error(`${result.data.failed} invoice(s) failed.`);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> }; error?: string };
      const msg = _errObj.data?.errors?.[0]?.message
        || _errObj.data?.message
        || _errObj.error
        || 'Failed to connect to V6 ERP. Check Developer → Integrations → V6 ERP config.';
      toast.error(msg);
      console.error('[V6 ERP] push error:', err);
    }
  };

  /** Send only SELECTED issued invoices to V6 ERP (bulk action bar) */
  const handleBulkSendToV6Erp = async () => {
    const issuedSelected = selectedInvoices.filter(i => i.status === 'issued');
    if (issuedSelected.length === 0) {
      return toast.error('None of the selected invoices have status "issued".');
    }
    if (!(await confirmDialog(
      `Send ${issuedSelected.length} selected issued invoice(s) to V6 ERP?\n\nStatus will change to "sent" upon completion.`,
    ))) return;
    try {
      const result = await pushInvoicesToV6Erp({ invoiceIds: issuedSelected.map(i => i.id), propertyId: activePropertyFilter || undefined }).unwrap();
      setV6ErpResult(result.data);
      clearSelection();
      refetch();
      refetchAllIssued();
      if (result.data.sent > 0) toast.success(`${result.data.sent} invoice(s) sent to V6 ERP (status changed to sent).`);
      if (result.data.failed > 0) toast.error(`${result.data.failed} invoice(s) failed.`);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to connect to V6 ERP.');
    }
  };

  const allSelected = allSelectableInvoices.length > 0 && allSelectableInvoices.every(inv => selectedIds.has(inv.id));
  const someSelected = selectedInvoices.length > 0;

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Receipt size={22} />
          </div>
          <div>
            <h1>Invoices</h1>
            <p>
              {meta ? `${meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="billing-invoices.write">
            {isV6Active && (
              <button
                type="button"
                className="pms-act-btn pms-act-btn--accent-soft"
                onClick={handleSendAllToV6Erp}
                disabled={pushingToV6}
                title="Send all issued invoices to V6 ERP"
              >
                {pushingToV6 ? 'Sending…' : 'Send to V6 ERP'}
              </button>
            )}
            <button
              type="button"
              className="pms-act-btn pms-act-btn--accent-soft"
              onClick={() => setRunBillingModalOpen(true)}
            >
              Run Billing
            </button>
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => navigate('/admin/billing/invoices/new')}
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

      {/* Toolbar: Search & Filters */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput
            value={search}
            onChange={setSearch}
          />
          <AddFilterBar
            fields={invoiceFilterFields}
            values={{
              currency: currencyFilter && currencyFilter !== baseCurrencyCode ? currencyFilter : '',
              status,
              billType,
              floor: floorFilter,
              fromDate,
              toDate,
            }}
            onChange={(key, value) => {
              if (key === 'currency') setCurrencyFilter(value);
              else if (key === 'status') setStatus(value);
              else if (key === 'billType') setBillType(value);
              else if (key === 'floor') setFloorFilter(value);
              else if (key === 'fromDate') setFromDate(value);
              else if (key === 'toDate') setToDate(value);
              setPage(1);
              clearSelection();
            }}
            onClearAll={() => {
              setCurrencyFilter('');
              setStatus('');
              setBillType('');
              setFloorFilter('');
              setFromDate('');
              setToDate('');
              setPage(1);
              clearSelection();
            }}
          />
        </div>
      </div>

      {/* Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
          <thead>
            <tr>
              <th style={{ width: 40, paddingLeft: 12 }}>
                <input
                  type="checkbox"
                  className="inv-checkbox"
                  checked={allSelected}
                  disabled={allSelectableInvoices.length === 0}
                  ref={el => { if (el) el.indeterminate = someSelected && !allSelected; }}
                  onChange={toggleSelectAll}
                  title={
                    allSelectableInvoices.length > 0
                      ? `Select all ${allSelectableInvoices.length} ${status === 'draft' ? 'draft' : status === 'issued' ? 'issued' : 'draft/issued'} invoice(s) across all pages`
                      : 'No draft or issued invoices available to select'
                  }
                />
              </th>
              {visibleColumns.map((col) => {
                const colMeta = INVOICE_COL_META[col.key];
                const alignCls = colMeta?.align === 'center' ? 'text-center' : colMeta?.align === 'right' ? 'text-right' : undefined;
                const sortField = col.key as InvoiceSortField;
                const sortKind = (col.key === 'total' || col.key === 'paid')
                  ? 'number'
                  : (col.key === 'invoiceDate' || col.key === 'dueDate')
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
            </tr>
          </thead>
          <tbody>
            {isFetching && invoices.length === 0 ? (
              <TableSkeletonRows columns={visibleColumns.length + 1} />
            ) : invoices.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length + 1}>
                  <div className="billing-empty">
                    No invoices found.
                  </div>
                </td>
              </tr>
            ) : (
              invoices.map(inv => {
                const paidNum = Number(inv.paidAmount);
                const totalNum = Number(inv.totalAmount);
                const isSelectable = inv.status === 'draft' || inv.status === 'issued';
                const isSelected = isSelectable && selectedIds.has(inv.id);
                const displayTotal = inv.tenant?.currency && inv.tenant.currency !== inv.currency
                  ? convertCurrency(totalNum, inv.currency, inv.tenant.currency)
                  : totalNum;
                const displayPaid = inv.tenant?.currency && inv.tenant.currency !== inv.currency
                  ? convertCurrency(paidNum, inv.currency, inv.tenant.currency)
                  : paidNum;

                return (
                  <tr
                    key={inv.id}
                    className={isSelected ? 'row-selected' : ''}
                  >
                    <td style={{ paddingLeft: 12 }} onClick={e => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="inv-checkbox"
                        checked={isSelected}
                        disabled={!isSelectable}
                        onChange={() => {}}
                        onClick={(e) => { if (isSelectable) toggleSelect(inv.id, e); }}
                        title={isSelectable ? `Select ${inv.status} invoice` : 'Only draft or issued invoices can be selected'}
                      />
                    </td>
                    {visibleColumns.map((col) => {
                      switch (col.key) {
                        case 'invoiceNumber':
                          return (
                            <td key={col.key}>
                              <div>
                                <Link to={`/admin/billing/invoices/${inv.id}`} className="user-name-link">
                                  {inv.invoiceNumber}
                                </Link>
                              </div>
                              {inv.invoiceType !== 'invoice' && (
                                <span className={`inv-type inv-type--${inv.invoiceType}`}>{inv.invoiceType.replace('_', ' ')}</span>
                              )}
                            </td>
                          );
                        case 'invoiceDate':
                          return (
                            <td key={col.key}>
                              <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                                {inv.invoiceDate ? format(new Date(inv.invoiceDate), 'yyyy-MM-dd') : '—'}
                              </div>
                            </td>
                          );
                        case 'tenant':
                          return (
                            <td key={col.key}>
                              <div className="cell-primary">{getTenantName(inv)}</div>
                            </td>
                          );
                        case 'unit':
                          return (
                            <td key={col.key}>
                              <div className="cell-primary">{inv.unit?.unitNumber || '—'}</div>
                            </td>
                          );
                        case 'total':
                          return (
                            <td key={col.key} className="text-right">
                              <span className="cell-amount" title={formatAmount(displayTotal)}>
                                {formatCompactAmount(displayTotal)}
                              </span>
                            </td>
                          );
                        case 'paid':
                          return (
                            <td key={col.key} className="text-right">
                              <span
                                className={`cell-amount ${paidNum > 0 ? (paidNum >= totalNum ? 'paid' : '') : 'zero'}`}
                                title={formatAmount(displayPaid)}
                              >
                                {formatCompactAmount(displayPaid)}
                              </span>
                            </td>
                          );
                        case 'status':
                          return (
                            <td key={col.key} className="text-center">
                              <span className={`inv-status inv-status--${inv.status}`}>{inv.status.replace('_', ' ')}</span>
                            </td>
                          );
                        case 'dueDate':
                          return (
                            <td key={col.key}>
                              <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                                {inv.dueDate ? format(new Date(inv.dueDate), 'yyyy-MM-dd') : '—'}
                              </div>
                            </td>
                          );
                        default:
                          return <td key={col.key}>—</td>;
                      }
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        </TableScrollWrapper>

        {/* Pagination */}
        {meta && meta.total > 25 && (
          <div className="billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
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
                Page {meta.page} of {Math.max(meta.totalPages, 1)}
              </span>
              <button
                disabled={page >= meta.totalPages}
                onClick={() => setPage(p => p + 1)}
                title="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ═══ Bulk Actions Bar ═══ */}
      {someSelected && (
        <div className="bulk-actions-bar">
          <div className="bulk-info">
            <span className="bulk-count">{selectedInvoices.length}</span>
            <span>{selectionSummaryLabel}</span>
          </div>
          <div className="bulk-btns">
            <PermissionGuard permission="billing-invoices.write">
              {selectedDrafts.length > 0 && (
                <button
                  className="bulk-btn issue"
                  onClick={handleBulkIssue}
                  disabled={bulkProcessing || bulkIssuing}
                  title="Issue selected draft invoices"
                >
                  <CheckCircle2 size={14} /> {bulkIssuing ? 'Issuing…' : `Issue${selectedIssued.length > 0 ? ` (${selectedDrafts.length})` : ''}`}
                </button>
              )}
              {selectedIssued.length > 0 && (
                <button className="bulk-btn send" onClick={handleBulkSend} disabled={bulkProcessing}
                  title="Send selected issued invoices to tenants">
                  <Send size={14} /> Send{selectedDrafts.length > 0 ? ` (${selectedIssued.length})` : ''}
                </button>
              )}
            </PermissionGuard>
            <button className="bulk-btn download" onClick={handleBulkDownload} disabled={bulkProcessing}
              title="Download PDF for selected invoices">
              <Download size={14} /> Download PDFs
            </button>
            <PermissionGuard permission="billing-invoices.write">
              {/* V6 ERP Bulk Push — only issued invoices will be forwarded */}
              {isV6Active && selectedIssued.length > 0 && (
                <button
                  className="bulk-btn v6-erp"
                  onClick={handleBulkSendToV6Erp}
                  disabled={bulkProcessing || pushingToV6}
                  title="Send selected issued invoices to V6 ERP"
                >
                  <UploadCloud size={14} /> Send to V6 ERP{selectedDrafts.length > 0 ? ` (${selectedIssued.length})` : ''}
                </button>
              )}
              <button className="bulk-btn void" onClick={handleBulkVoid} disabled={bulkProcessing}
                title="Void selected invoices">
                <Ban size={14} /> Void
              </button>
            </PermissionGuard>
            <button className="bulk-btn deselect" onClick={clearSelection} disabled={bulkProcessing}>
              <XCircle size={14} /> Deselect All
            </button>
          </div>
        </div>
      )}

      {runBillingModalOpen && (
        <RunBillingModal
          activeProperty={activePropertyFilter}
          onClose={() => setRunBillingModalOpen(false)}
          onSubmit={handleRunBilling}
          isLoading={runningBilling}
        />
      )}

      {/* ═══ V6 ERP Result Modal ═══ */}
      {v6ErpResult && (
        <div className="mall-modal-overlay">
          <div className="mall-modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
            <div className="mall-modal-header">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <UploadCloud size={18} /> V6 ERP — Push Result
              </h3>
              <button className="mall-modal-close" onClick={() => setV6ErpResult(null)}>✕</button>
            </div>
            <div className="mall-modal-body">
              {/* Summary */}
              <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
                <div style={{ flex: 1, padding: '12px 16px', borderRadius: 10, background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.2)', textAlign: 'center' }}>
                  <div style={{ fontSize: 24, fontWeight: 700, color: '#10b981' }}>{v6ErpResult.sent}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>Sent ✅</div>
                </div>
                <div style={{ flex: 1, padding: '12px 16px', borderRadius: 10, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', textAlign: 'center' }}>
                  <div style={{ fontSize: 24, fontWeight: 700, color: '#ef4444' }}>{v6ErpResult.failed}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>Failed ❌</div>
                </div>
                <div style={{ flex: 1, padding: '12px 16px', borderRadius: 10, background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.2)', textAlign: 'center' }}>
                  <div style={{ fontSize: 24, fontWeight: 700, color: '#f59e0b' }}>{v6ErpResult.skipped}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>Skipped ⚠️</div>
                </div>
              </div>

              {/* Per-invoice results */}
              {v6ErpResult.results.length > 0 && (
                <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {v6ErpResult.results.map(r => (
                    <div key={r.invoiceId} style={{
                      padding: '8px 12px', borderRadius: 8,
                      border: `1px solid ${r.status === 'sent' ? 'rgba(16,185,129,0.2)' : r.status === 'failed' ? 'rgba(239,68,68,0.2)' : 'rgba(245,158,11,0.2)'}`,
                      background: r.status === 'sent' ? 'rgba(16,185,129,0.05)' : r.status === 'failed' ? 'rgba(239,68,68,0.05)' : 'rgba(245,158,11,0.05)',
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{r.invoiceNumber}</span>
                        <span style={{
                          fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 6,
                          color: r.status === 'sent' ? '#10b981' : r.status === 'failed' ? '#ef4444' : '#f59e0b',
                        }}>
                          {r.status === 'sent' ? '✅ Sent' : r.status === 'failed' ? '❌ Failed' : '⚠️ Skipped'}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2 }}>
                        CustomerCode: <strong>{r.customerCode || '—'}</strong>
                      </div>
                      {r.error && (
                        <div style={{
                          fontSize: 11,
                          color: r.status === 'sent'
                            ? (r.error.startsWith('⚠️') ? 'var(--warning)' : '#10b981')
                            : r.status === 'failed'
                            ? '#ef4444'
                            : 'var(--warning)',
                          marginTop: 4,
                          wordBreak: 'break-all',
                          whiteSpace: 'pre-wrap',
                        }}>
                          {r.error}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {v6ErpResult.results.length === 0 && (
                <p style={{ color: 'var(--text-secondary)', textAlign: 'center', padding: '20px 0' }}>
                  No issued invoices were found to send.
                </p>
              )}
            </div>
            <div className="mall-modal-footer">
              <button className="btn btn-primary" onClick={() => setV6ErpResult(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Run Billing Modal ────────────────────────
function RunBillingModal({ activeProperty, onClose, onSubmit, isLoading }: {
  activeProperty: string;
  onClose: () => void;
  onSubmit: (propertyId: string, asOfDate: string, allowPending?: boolean) => void;
  isLoading: boolean;
}) {
  const confirmDialog = useConfirm();
  const todayStr = formatLocalIsoDate();
  const propertyId = activeProperty;
  const [asOfDate, setAsOfDate] = useState(todayStr);

  // Run Billing only invoices schedules that were checked and Confirmed (Billing Schedules → Review & Confirm).
  const { data: schedulesData, isFetching: schedulesLoading } = useGetBillingSchedulesQuery({
    status: 'confirmed',
    dueAsOf: asOfDate,
    propertyId: propertyId || undefined,
    limit: 100,
  });
  const { data: pendingData, isFetching: pendingLoading } = useGetPendingScheduleSummaryQuery(
    { asOfDate, propertyId: propertyId || undefined },
    { skip: !asOfDate },
  );
  const dueSchedules = schedulesData?.data || [];
  const dueTotal = schedulesData?.meta?.total ?? dueSchedules.length;
  const pendingTotal = pendingData?.data?.totalPending ?? 0;
  const pendingCategories = pendingData?.data?.categories ?? [];
  const hasPending = pendingTotal > 0;
  const reviewUrl = (category?: string) => {
    const qs = new URLSearchParams({ view: 'review', billDate: asOfDate });
    if (category) qs.set('category', category);
    return `/admin/billing/schedules?${qs.toString()}`;
  };

  const handleSubmit = async () => {
    if (!asOfDate || asOfDate > todayStr) {
      toast.error('Bill date cannot be in the future');
      return;
    }
    if (dueTotal === 0) return;
    if (hasPending) {
      const catSummary = pendingCategories
        .map((c) => `• ${c.categoryName} (${c.pendingCount})`)
        .join('\n');
      const ok = await confirmDialog(
        `${pendingTotal} due schedule${pendingTotal === 1 ? '' : 's'} remain unconfirmed by category:\n${catSummary}\n\nProceeding now will invoice only the ${dueTotal} confirmed schedule(s). Unconfirmed categories will be generated as separate invoice(s) later once confirmed.\n\nAre you sure you want to proceed?`,
        { confirmText: 'Proceed & Run Billing', cancelText: 'Cancel' },
      );
      if (!ok) return;
      onSubmit(propertyId, asOfDate, true);
      return;
    }
    if (!(await confirmDialog(`Generate invoices for ${dueTotal} confirmed schedule(s) due on or before ${asOfDate}?`))) return;
    onSubmit(propertyId, asOfDate, false);
  };

  return (
    <div className="rb-overlay" onClick={onClose}>
      <div className="rb-modal rb-modal-lg" onClick={e => e.stopPropagation()}>
        <div className="rb-header">
          <div>
            <h2 className="rb-title">Run Billing</h2>
            <p className="rb-subtitle">
              Generate invoices for confirmed billing schedules due on or before the selected date{propertyId ? '' : ' across all properties'}.
            </p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="rb-body">
          <div className="rb-controls-row">
            <div className="rb-field rb-date-field">
              <label htmlFor="rb-bill-date">Bill Date</label>
              <input
                id="rb-bill-date"
                type="date"
                value={asOfDate}
                max={todayStr}
                onChange={e => setAsOfDate(e.target.value)}
              />
            </div>

            <div className="rb-summary-pills">
              <div className={`rb-summary-pill${dueTotal > 0 ? ' is-ready' : ''}`}>
                <span className="rb-summary-pill-label">Confirmed Due</span>
                <strong className="rb-summary-pill-val">{schedulesLoading ? '…' : dueTotal}</strong>
              </div>
              {hasPending && (
                <div className="rb-summary-pill is-pending">
                  <span className="rb-summary-pill-label">Unconfirmed</span>
                  <strong className="rb-summary-pill-val">{pendingTotal}</strong>
                </div>
              )}
            </div>
          </div>

          <div className="rb-field">
            <div className="rb-section-head">
              <label>Confirmed Due Schedules</label>
              {dueTotal > dueSchedules.length && (
                <span className="rb-section-count">Showing {dueSchedules.length} of {dueTotal}</span>
              )}
            </div>
            <div className="rb-schedule-list">
              <div className="rb-schedule-row rb-schedule-header">
                <span>Charge</span>
                <span>Unit</span>
                <span>Tenant</span>
                <span>Next Billing</span>
                <span className="text-right">Amount</span>
              </div>
              {schedulesLoading ? (
                <TableSkeleton columns={5} rows={4} showHeader={false} style={{ border: 'none', borderRadius: 0 }} />
              ) : dueSchedules.length === 0 ? (
                <div className="rb-schedule-empty">
                  <p>No confirmed schedules due on or before this date.</p>
                  <Link to={reviewUrl()} className="rb-empty-link" onClick={onClose}>
                    Review &amp; confirm schedules →
                  </Link>
                </div>
              ) : (
                dueSchedules.map(s => (
                  <div key={s.id} className="rb-schedule-row">
                    <span className="rb-schedule-charge" title={s.description || s.chargeType.name}>
                      {s.description || s.chargeType.name}
                    </span>
                    <span className="rb-schedule-unit" title={s.unit?.floorLabel || undefined}>
                      {s.unit?.unitNumber || '—'}
                    </span>
                    <span className="rb-schedule-tenant" title={getTenantName(s)}>
                      {getTenantName(s)}
                    </span>
                    <span className="rb-schedule-date">
                      {s.nextBillingDate ? format(new Date(s.nextBillingDate), 'yyyy-MM-dd') : '—'}
                    </span>
                    <span className="text-right rb-schedule-amount">
                      {formatAmount(s.amount)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {hasPending && (
            <div className="rb-warning" role="alert">
              <div className="rb-warning-head">
                <AlertTriangle size={15} />
                <span>
                  <strong>{pendingTotal}</strong> due schedule{pendingTotal === 1 ? '' : 's'} remaining to confirm by category.
                  Unconfirmed categories will be generated as separate invoice(s) once confirmed.
                </span>
              </div>
              <div className="rb-warning-cats">
                {pendingCategories.map((cat) => (
                  <Link
                    key={cat.categoryCode}
                    to={reviewUrl(cat.categoryCode)}
                    className="rb-warning-chip"
                    onClick={onClose}
                    title={`Review & confirm ${cat.categoryName}`}
                  >
                    <span>{cat.categoryName}</span>
                    <strong>{cat.pendingCount}</strong>
                  </Link>
                ))}
                <Link to={reviewUrl()} className="rb-warning-link" onClick={onClose}>
                  Review &amp; Confirm →
                </Link>
              </div>
            </div>
          )}

          <p className="rb-hint">
            Billed schedules will automatically return to Active status with their next billing date calculated.
          </p>
        </div>

        <div className="rb-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--primary"
            onClick={handleSubmit}
            disabled={isLoading || schedulesLoading || pendingLoading || dueTotal === 0}
            title={hasPending ? 'Some Charge Categories remain unconfirmed — you will be asked to confirm separate invoicing' : undefined}
          >
            {isLoading ? 'Running…' : `Run Billing${dueTotal > 0 ? ` (${dueTotal})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}

