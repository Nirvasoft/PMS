import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import {
  useGetInvoicesQuery,
  useRunBillingMutation, useGetBillingSchedulesQuery, useGetPendingScheduleSummaryQuery,
  useVoidInvoiceMutation, useSendInvoiceMutation, useLazyGetInvoicePdfQuery,
  useGetCurrencyRatesQuery,
  INVOICE_BILL_TYPE_LABELS,
} from '../../../store/api/billingApi';
import { usePushInvoicesToV6ErpMutation } from '../../../store/api/integrationsApi';
import { useGetPropertiesQuery, useGetMyPropertyScopeQuery, useGetFloorSetupsQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import {
  FileText, Plus, Play, Search, ChevronLeft, ChevronRight,
  DollarSign, AlertTriangle, CheckCircle, Receipt,
  Send, Ban, Download, XCircle, X, Building2, UploadCloud, Filter,
} from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import './BillingPage.css';

import {
  formatCurrency as formatCurrencyHelper,
  formatFullAmount,
  formatCompactAmount as formatCompactAmountHelper,
} from '../../../utils/formatCurrency';

const STATUS_OPTIONS = ['', 'draft', 'issued', 'sent', 'partially_paid', 'paid', 'overdue', 'void', 'disputed'];
const formatCurrency = (amount: string | number, currency = 'USD') =>
  formatCurrencyHelper(amount, currency, 'code');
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
  showFilters: boolean;
  status: string;
  currencyFilter: string;
  billType: string;
  floorFilter?: string;
  fromDate: string;
  toDate: string;
  search: string;
  sortBy?: 'issueDate' | 'invoiceNumber';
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
  const urlSearch = searchParams.get('search') || '';
  const activePropertyFilter = useSelectedPropertyFilter();
  const initialSaved = useMemo(() => loadSavedInvoiceListState(activePropertyFilter), []);

  const [page, setPage] = useState<number>(() => (urlSearch ? 1 : initialSaved.page || 1));
  const [pageSize, setPageSize] = useState<number>(() => initialSaved.pageSize || 10);
  const [showFilters, setShowFilters] = useState<boolean>(() => initialSaved.showFilters ?? false);
  const [status, setStatus] = useState<string>(() => initialSaved.status || '');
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
  const [sortBy, setSortBy] = useState<'issueDate' | 'invoiceNumber'>(() => initialSaved.sortBy || 'issueDate');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [runBillingModalOpen, setRunBillingModalOpen] = useState(false);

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

  const hasActiveFilters = Boolean(
    status ||
    billType ||
    floorFilter !== '' ||
    fromDate ||
    toDate ||
    (currencyFilter && currencyFilter !== baseCurrencyCode)
  );

  // Debounce the search box so typing doesn't fire a request per keystroke.
  const [debouncedSearch, setDebouncedSearch] = useState<string>(() => initialSaved.search || '');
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
        showFilters,
        status,
        currencyFilter,
        billType,
        floorFilter,
        fromDate,
        toDate,
        search,
        sortBy,
      };
      sessionStorage.setItem(INVOICE_LIST_STATE_KEY, JSON.stringify(stateToSave));
    } catch {
      // Ignore storage quota errors
    }
  }, [activePropertyFilter, page, pageSize, showFilters, status, currencyFilter, billType, floorFilter, fromDate, toDate, search, sortBy]);

  const { data, isFetching, refetch } = useGetInvoicesQuery({
    propertyId: activePropertyFilter || undefined,
    status: status || undefined,
    currency: activeCurrency,
    billType: billType || undefined,
    floorNumber: activeFloorNumber,
    from: fromDate || undefined,
    to: toDate || undefined,
    search: debouncedSearch || undefined,
    sortBy,
    sortOrder: 'desc',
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
      sortBy,
      sortOrder: 'desc',
      includeLines: false,
      all: true,
    },
    { skip: Boolean(status && status !== 'issued') },
  );

  const [runBilling, { isLoading: runningBilling }] = useRunBillingMutation();
  const [voidInvoice] = useVoidInvoiceMutation();
  const [sendInvoice] = useSendInvoiceMutation();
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

  const displayCurrencyCode = activeCurrency || baseCurrencyCode || 'MMK';

  const stats = useMemo(() => {
    let totalInDisplayCurrency = 0;
    for (const inv of invoices) {
      const cur = inv.currency || 'USD';
      totalInDisplayCurrency += convertCurrency(Number(inv.totalAmount), cur, displayCurrencyCode);
    }
    return {
      total: meta?.total || 0,
      totalInDisplayCurrency,
      overdue: invoices.filter(i => i.status === 'overdue').length,
      paid: invoices.filter(i => i.status === 'paid').length,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices, meta, currencyRates, baseCurrencyCode, displayCurrencyCode]);

  // ── Selection Helpers (Issued Invoices Across All Pages) ───────────────────
  const toggleSelect = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (allIssuedInvoices.length === 0) return;
    if (allIssuedInvoices.every(inv => selectedIds.has(inv.id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(allIssuedInvoices.map(i => i.id)));
    }
  }, [allIssuedInvoices, selectedIds]);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const selectedInvoices = useMemo(() => {
    const byId = new Map<string, typeof invoices[number]>();
    for (const inv of allIssuedInvoices) byId.set(inv.id, inv);
    for (const inv of invoices) {
      if (inv.status === 'issued') byId.set(inv.id, inv);
    }
    return Array.from(byId.values()).filter(inv => selectedIds.has(inv.id));
  }, [allIssuedInvoices, invoices, selectedIds]);

  // ── Bulk Actions ───────────────────────────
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
    const voidable = selectedInvoices.filter(inv => inv.status === 'issued');
    if (voidable.length === 0) return toast.error('No issued invoices selected');
    const reason = prompt(`Void ${voidable.length} issued invoice(s)? Enter reason:`);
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
    refetchAllIssued();
    toast.success(`Voided ${success} invoice(s)${failed > 0 ? `, ${failed} failed` : ''}`);
  };

  const handleBulkDownload = async () => {
    setBulkProcessing(true);
    let success = 0, failed = 0;
    for (const inv of selectedInvoices) {
      try {
        const result = await triggerPdf(inv.id).unwrap();
        const url = typeof result === 'string' ? result : (result as any)?.data?.url;
        if (url) {
          window.open(url, '_blank');
          success++;
        }
      } catch { failed++; }
    }
    setBulkProcessing(false);
    toast.success(`Opened ${success} PDF(s)${failed > 0 ? `, ${failed} failed` : ''}`);
  };

  const handleRunBilling = async (propertyId: string, asOfDate: string) => {
    try {
      const result = await runBilling({ propertyId: propertyId || undefined, asOfDate }).unwrap();
      toast.success(`Generated ${result.data.generated} invoices from ${result.data.processed} schedules.`);
      if (result.data.errors.length > 0) {
        toast.error(`${result.data.errors.length} errors occurred during billing run`);
      }
      setRunBillingModalOpen(false);
      refetchAllIssued();
    } catch (err: any) {
      toast.error(err?.data?.errors?.[0]?.message || 'Failed to run billing');
    }
  };

  // ── V6 ERP Handlers ────────────────────────────────────────────────────────

  /** Send issued invoices across all pages (or currently selected issued invoices) to V6 ERP (header button) */
  const handleSendAllToV6Erp = async () => {
    const targetIssued = selectedInvoices.length > 0 ? selectedInvoices : allIssuedInvoices;
    const issuedCount = targetIssued.length;
    if (issuedCount === 0) {
      return toast.error('No "issued" invoices found to send.');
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
    } catch (err: any) {
      const msg = err?.data?.errors?.[0]?.message
        || err?.data?.message
        || err?.error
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
    } catch (err: any) {
      toast.error(err?.data?.errors?.[0]?.message || 'Failed to connect to V6 ERP.');
    }
  };

  const allSelected = allIssuedInvoices.length > 0 && allIssuedInvoices.every(inv => selectedIds.has(inv.id));
  const someSelected = selectedInvoices.length > 0;

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div className="page-title-row">
          <div className="page-icon-lg" style={{ background: 'rgba(16, 185, 129, 0.15)', color: 'var(--accent)', borderRadius: 12 }}>
            <Receipt size={22} />
          </div>
          <div style={{ flex: 1 }}>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Invoices</h1>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
              {meta ? `${meta.total} total invoices` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
          <PermissionGuard permission="billing-invoices.write">
            <button className="btn btn-primary" onClick={() => navigate('/admin/billing/invoices/new')}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Plus size={14} /> New Invoice
            </button>
          </PermissionGuard>
        </div>
      </div>

      {/* Summary Cards (Compact Modified Design) */}
      <div className="billing-summary-cards">
        <div className="billing-stat-card">
          <div className="bsc-icon" style={{ background: 'rgba(99,102,241,0.12)', color: '#818cf8' }}>
            <Receipt size={17} />
          </div>
          <div className="bsc-info">
            <span className="bsc-label">Total Invoices</span>
            <span className="bsc-value">{stats.total.toLocaleString()}</span>
          </div>
        </div>

        <div className="billing-stat-card">
          <div className="bsc-icon" style={{ background: 'rgba(16,185,129,0.12)', color: '#34d399' }}>
            <DollarSign size={17} />
          </div>
          <div className="bsc-info">
            <span className="bsc-label">Page Revenue</span>
            <span
              className="bsc-value"
              title={formatAmount(stats.totalInDisplayCurrency)}
              style={{ cursor: 'help' }}
            >
              {formatCompactAmount(stats.totalInDisplayCurrency)}
            </span>
          </div>
        </div>

        <div className="billing-stat-card">
          <div className="bsc-icon" style={{ background: 'rgba(239,68,68,0.12)', color: '#f87171' }}>
            <AlertTriangle size={17} />
          </div>
          <div className="bsc-info">
            <span className="bsc-label">Overdue</span>
            <span className="bsc-value" style={{ color: stats.overdue > 0 ? '#f87171' : undefined }}>
              {stats.overdue}
            </span>
          </div>
        </div>

        <div className="billing-stat-card">
          <div className="bsc-icon" style={{ background: 'rgba(16,185,129,0.12)', color: '#34d399' }}>
            <CheckCircle size={17} />
          </div>
          <div className="bsc-info">
            <span className="bsc-label">Paid</span>
            <span className="bsc-value" style={{ color: '#34d399' }}>
              {stats.paid}
            </span>
          </div>
        </div>
      </div>

      {/* Toolbar: Search + Filter Toggle (Left) & Actions (Right) */}
      <div className="billing-filters" style={showFilters ? { marginBottom: 12 } : undefined}>
        <div className="billing-filters-left">
          <div className="search-wrap">
            <Search size={15} className="search-icon" />
            <input
              type="text"
              placeholder="Search invoice or tenant"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {search && (
              <button type="button" className="search-clear-btn" onClick={() => setSearch('')} title="Clear search">
                <X size={13} />
              </button>
            )}
          </div>
          <button
            type="button"
            className={`btn btn-secondary billing-filter-toggle-btn${showFilters || hasActiveFilters ? ' active' : ''}`}
            onClick={() => setShowFilters(!showFilters)}
          >
            <Filter size={14} /> Filters{hasActiveFilters ? ' •' : ''}
          </button>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <label htmlFor="invoice-sort-by" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
              Sort By
            </label>
            <select
              id="invoice-sort-by"
              className="filter-select"
              value={sortBy}
              onChange={e => {
                setSortBy(e.target.value as 'issueDate' | 'invoiceNumber');
                setPage(1);
                clearSelection();
              }}
              title="Sort By"
            >
              <option value="issueDate">Date</option>
              <option value="invoiceNumber">Invoice Number</option>
            </select>
          </div>
        </div>

        <div className="billing-filters-actions">
          <PermissionGuard permission="billing-invoices.write">
            {isV6Active && (
              <button
                className="btn btn-secondary"
                onClick={handleSendAllToV6Erp}
                disabled={pushingToV6}
                title="Send all issued invoices to V6 ERP"
                style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(16,185,129,0.1)', color: '#10b981', border: '1px solid rgba(16,185,129,0.3)' }}
              >
                <UploadCloud size={14} />
                {pushingToV6 ? 'Sending…' : 'Send to V6 ERP'}
              </button>
            )}
            <button className="btn btn-secondary" onClick={() => setRunBillingModalOpen(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Play size={14} /> Run Billing
            </button>
          </PermissionGuard>
        </div>
      </div>

      {showFilters && (
        <div className="billing-filter-bar">
          <select
            className="filter-select"
            value={currencyFilter || baseCurrencyCode}
            onChange={e => { setCurrencyFilter(e.target.value); setPage(1); clearSelection(); }}
            title="Currency"
          >
            {currencyOptions.map(c => (
              <option key={c.code} value={c.code}>
                {c.code}{c.isBase ? ' (Base)' : ''}
              </option>
            ))}
            <option value="ALL">All Currencies</option>
          </select>

          <select
            className="filter-select"
            value={status}
            onChange={e => { setStatus(e.target.value); setPage(1); clearSelection(); }}
            title="Status"
          >
            <option value="">All Statuses</option>
            {STATUS_OPTIONS.filter(Boolean).map(s => (
              <option key={s} value={s}>{s.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase())}</option>
            ))}
          </select>

          <select
            className="filter-select"
            value={billType}
            onChange={e => { setBillType(e.target.value); setPage(1); clearSelection(); }}
            title="Invoice Type"
          >
            <option value="">All Invoices</option>
            <option value="monthly">Monthly Invoice</option>
            <option value="rental">Rental Invoice</option>
            <option value="deposit">Deposit Invoice</option>
            <option value="other">Other</option>
          </select>

          <select
            className="filter-select"
            value={floorFilter}
            onChange={e => { setFloorFilter(e.target.value); setPage(1); clearSelection(); }}
            title="Floor Level"
          >
            <option value="">All Floors</option>
            {floorOptions.map(f => (
              <option key={f.floorNumber} value={String(f.floorNumber)}>
                {f.floorLabel}
              </option>
            ))}
          </select>

          <div className="billing-filter-date-range">
            <input
              type="date"
              className="filter-date-input"
              value={fromDate}
              onChange={e => { setFromDate(e.target.value); setPage(1); clearSelection(); }}
              title="From Issue Date"
            />
            <span className="filter-date-sep">to</span>
            <input
              type="date"
              className="filter-date-input"
              value={toDate}
              onChange={e => { setToDate(e.target.value); setPage(1); clearSelection(); }}
              title="To Issue Date"
            />
          </div>

          <button
            type="button"
            className="btn-ghost billing-filter-reset-btn"
            onClick={() => {
              setCurrencyFilter('');
              setStatus('');
              setBillType('');
              setFloorFilter('');
              setFromDate('');
              setToDate('');
              setPage(1);
              clearSelection();
            }}
          >
            <X size={14} /> Reset
          </button>
        </div>
      )}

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
                  disabled={allIssuedInvoices.length === 0}
                  ref={el => { if (el) el.indeterminate = someSelected && !allSelected; }}
                  onChange={toggleSelectAll}
                  title={
                    allIssuedInvoices.length > 0
                      ? `Select all ${allIssuedInvoices.length} issued invoice(s) across all pages`
                      : 'No issued invoices available to select'
                  }
                />
              </th>
              <th style={{ width: 140 }}>Invoice #</th>
              <th style={{ width: 130 }}>Invoice Type</th>
              <th style={{ width: 110 }}>Invoice Date</th>
              <th style={{ width: 160 }}>Tenant</th>
              <th style={{ width: 120 }}>Unit</th>
              <th className="text-right" style={{ width: 110 }}>Total</th>
              <th className="text-right" style={{ width: 110 }}>Paid</th>
              <th style={{ width: 120 }}>Status</th>
              <th style={{ width: 110 }}>Due Date</th>
            </tr>
          </thead>
          <tbody>
            {invoices.length === 0 ? (
              <tr>
                <td colSpan={10}>
                  <div className="billing-empty">
                    {isFetching ? 'Loading invoices…' : 'No invoices found.'}
                  </div>
                </td>
              </tr>
            ) : (
              invoices.map(inv => {
                const paidNum = Number(inv.paidAmount);
                const totalNum = Number(inv.totalAmount);
                const isIssued = inv.status === 'issued';
                const isSelected = isIssued && selectedIds.has(inv.id);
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
                        disabled={!isIssued}
                        onChange={() => {}}
                        onClick={(e) => { if (isIssued) toggleSelect(inv.id, e); }}
                        title={isIssued ? 'Select issued invoice' : 'Only issued invoices can be selected'}
                      />
                    </td>
                    <td>
                      <div>
                        <Link to={`/admin/billing/invoices/${inv.id}`} className="user-name-link">
                          {inv.invoiceNumber}
                        </Link>
                      </div>
                      {inv.invoiceType !== 'invoice' && (
                        <span className={`inv-type inv-type--${inv.invoiceType}`}>{inv.invoiceType.replace('_', ' ')}</span>
                      )}
                    </td>
                    <td>
                      {inv.billType ? (
                        <span className={`inv-bill-type inv-bill-type--${inv.billType}`}>
                          {INVOICE_BILL_TYPE_LABELS[inv.billType] || inv.billType}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>—</span>
                      )}
                    </td>
                    <td>
                      <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                        {inv.invoiceDate ? format(new Date(inv.invoiceDate), 'yyyy-MM-dd') : '—'}
                      </div>
                    </td>
                    <td>
                      <div className="cell-primary">{getTenantName(inv)}</div>
                    </td>
                    <td>
                      <div className="cell-primary">{inv.unit?.unitNumber || '—'}</div>
                    </td>
                    <td className="text-right">
                      <span className="cell-amount" title={formatAmount(displayTotal)}>
                        {formatCompactAmount(displayTotal)}
                      </span>
                    </td>
                    <td className="text-right">
                      <span
                        className={`cell-amount ${paidNum > 0 ? (paidNum >= totalNum ? 'paid' : '') : 'zero'}`}
                        title={formatAmount(displayPaid)}
                      >
                        {formatCompactAmount(displayPaid)}
                      </span>
                    </td>
                    <td>
                      <span className={`inv-status inv-status--${inv.status}`}>{inv.status.replace('_', ' ')}</span>
                    </td>
                    <td>
                      <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                        {inv.dueDate ? format(new Date(inv.dueDate), 'yyyy-MM-dd') : '—'}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        </TableScrollWrapper>

        {/* Pagination */}
        {meta && meta.total >= 10 && (
          <div className="billing-pagination">
            <div className="pagination-left">
              <div className="page-size-selector">
                <label htmlFor="inv-page-size">Rows per page:</label>
                <select
                  id="inv-page-size"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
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
            <span>issued invoice{selectedInvoices.length !== 1 ? 's' : ''} selected</span>
          </div>
          <div className="bulk-btns">
            <PermissionGuard permission="billing-invoices.write">
              <button className="bulk-btn send" onClick={handleBulkSend} disabled={bulkProcessing}
                title="Send selected invoices to tenants">
                <Send size={14} /> Send
              </button>
            </PermissionGuard>
            <button className="bulk-btn download" onClick={handleBulkDownload} disabled={bulkProcessing}
              title="Download PDF for selected invoices">
              <Download size={14} /> Download PDFs
            </button>
            <PermissionGuard permission="billing-invoices.write">
              {/* V6 ERP Bulk Push — only issued invoices will be forwarded */}
              {isV6Active && (
                <button
                  className="bulk-btn v6-erp"
                  onClick={handleBulkSendToV6Erp}
                  disabled={bulkProcessing || pushingToV6}
                  title="Send selected issued invoices to V6 ERP"
                >
                  <UploadCloud size={14} /> Send to V6 ERP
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
  onSubmit: (propertyId: string, asOfDate: string) => void;
  isLoading: boolean;
}) {
  const confirmDialog = useConfirm();
  const todayStr = new Date().toISOString().split('T')[0];
  // Locked to the sidebar's Active Property, same convention as elsewhere — only when
  // "All Properties" is active can a specific property (or "All Properties" itself) be
  // chosen here.
  const propertyLocked = !!activeProperty;
  const [manualPropertyId, setManualPropertyId] = useState('');
  const propertyId = propertyLocked ? activeProperty : manualPropertyId;
  const [asOfDate, setAsOfDate] = useState(todayStr);

  const { data: propertiesData } = useGetPropertiesQuery({ limit: 200 });
  const properties = propertiesData?.data || [];
  // /properties requires properties.read, which a billing-only role may lack — use the
  // permission-free /properties/my-scope endpoint so the locked field still resolves
  // a name instead of silently rendering as unselected. See useSelectedPropertyId.ts.
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const lockedPropertyName = (scopeData?.data || []).find((p) => p.id === activeProperty)?.name;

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
    if (hasPending || dueTotal === 0) return;
    if (!(await confirmDialog(`Generate invoices for ${dueTotal} confirmed schedule(s) due on or before ${asOfDate}?`))) return;
    onSubmit(propertyId, asOfDate);
  };

  return (
    <div className="rb-overlay">
      <div className="rb-modal rb-modal-lg" onClick={e => e.stopPropagation()}>
        <div className="rb-header">
          <div className="rb-title"><Play size={16} /> Run Billing</div>
          <button className="btn-icon" onClick={onClose}><X size={18} /></button>
        </div>

        <div className="rb-body">
          <div className="rb-grid-2">
            <div className="rb-field">
              <label>Property</label>
              <select value={propertyId} disabled={propertyLocked} onChange={e => setManualPropertyId(e.target.value)}>
                {propertyLocked ? (
                  <option value={propertyId}>{lockedPropertyName || 'Loading…'}</option>
                ) : (
                  <>
                    <option value="">All Properties</option>
                    {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </>
                )}
              </select>
            </div>
            <div className="rb-field">
              <label>Bill Date</label>
              <input
                type="date"
                value={asOfDate}
                max={todayStr}
                onChange={e => setAsOfDate(e.target.value)}
              />
            </div>
          </div>

          <div className="rb-field">
            <label>Confirmed Due Schedules ({dueTotal})</label>
            <div className="rb-schedule-list">
              <div className="rb-schedule-row rb-schedule-header">
                <span>Charge</span>
                <span>Unit</span>
                <span>Tenant</span>
                <span>Next Billing Day</span>
                <span className="text-right">Amount</span>
              </div>
              {schedulesLoading ? (
                <TableSkeleton columns={5} rows={4} />
              ) : dueSchedules.length === 0 ? (
                <div className="rb-schedule-empty">
                  No confirmed schedules due on or before this date.{' '}
                  <Link to={reviewUrl()} onClick={onClose}>Review &amp; confirm schedules</Link> first.
                </div>
              ) : (
                dueSchedules.map(s => (
                  <div key={s.id} className="rb-schedule-row">
                    <span className="rb-schedule-charge">{s.description || s.chargeType.name}</span>
                    <span className="rb-schedule-unit" title={s.unit?.floorLabel || undefined}>{s.unit?.unitNumber || '—'}</span>
                    <span>{getTenantName(s)}</span>
                    <span>{s.nextBillingDate ? format(new Date(s.nextBillingDate), 'yyyy-MM-dd') : '—'}</span>
                    <span className="text-right">{formatCurrency(s.amount, s.currency)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {dueTotal > dueSchedules.length && (
            <p className="rb-hint">Showing first {dueSchedules.length} of {dueTotal} confirmed schedules — all {dueTotal} will be billed.</p>
          )}
          {hasPending && (
            <div className="rb-warning" role="alert">
              <div className="rb-warning-head">
                <AlertTriangle size={15} />
                <span>
                  <strong>{pendingTotal}</strong> due schedule{pendingTotal === 1 ? '' : 's'} remaining to confirm.
                  Please confirm all Charge Categories first before running billing.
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
                  Go to Review &amp; Confirm →
                </Link>
              </div>
            </div>
          )}

          <p className="rb-hint">
            <Building2 size={12} />
            Generates invoices only for Confirmed billing schedules due on or before the selected date
            {propertyId ? '' : ', across all properties'}. Billed schedules return to Active with their next billing date.
          </p>
        </div>

        <div className="rb-footer">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            onClick={handleSubmit}
            disabled={isLoading || schedulesLoading || pendingLoading || hasPending || dueTotal === 0}
            title={hasPending ? 'Confirm all remaining Charge Categories before running billing' : undefined}
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <Play size={14} /> {isLoading ? 'Running…' : 'Run Billing'}
          </button>
        </div>
      </div>
    </div>
  );
}

