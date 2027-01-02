import { useState, useMemo, useEffect } from 'react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { FileText, RotateCcw } from 'lucide-react';
import { ReportNoticeModal, type ReportNoticeState } from '../components/ReportNoticeModal';
import {
  useLazyGetInvoicesQuery,
  useGetInvoiceReportFiltersQuery,
  useGetCurrencyRatesQuery,
} from '../../../store/api/billingApi';
import { TenantBrowser } from '../../../components/common/TenantBrowser';
import {
  openInvoicesReportPreview,
  type InvoiceReportType,
} from '../../admin/BillingPage/utils/invoicePrintPreview';
import { useReportTenantMaps, buildReportTenantItems, buildCurrencyOptions } from '../reportHelpers';

export default function InvoiceReportForm({ activeProperty }: { activeProperty: string }) {
  const { data: filterMetaResp } = useGetInvoiceReportFiltersQuery(
    activeProperty ? { propertyId: activeProperty } : undefined,
  );
  const filterMeta = filterMetaResp?.data;

  const [triggerFetchReportInvoices, { isFetching: generatingReport }] =
    useLazyGetInvoicesQuery();

  const defaultDates = useMemo(() => {
    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return {
      min: format(firstDay, 'yyyy-MM-dd'),
      max: format(lastDay, 'yyyy-MM-dd'),
    };
  }, []);

  const { data: currencyRatesData } = useGetCurrencyRatesQuery(
    activeProperty ? { propertyId: activeProperty } : undefined,
  );
  const currencyRates = currencyRatesData?.data ?? [];
  const baseCurrencyCode =
    currencyRates.find((r) => r.isBaseCurrency)?.currency || 'MMK';

  const currencyOptions = useMemo(
    () => buildCurrencyOptions(currencyRates, baseCurrencyCode),
    [currencyRates, baseCurrencyCode],
  );

  const [reportType, setReportType] = useState<InvoiceReportType>('summary');
  const [billType, setBillType] = useState<string>('');
  const [currencyFilter, setCurrencyFilter] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>(() => defaultDates.min);
  const [toDate, setToDate] = useState<string>(() => defaultDates.max);
  const [startInvoice, setStartInvoice] = useState<string>('');
  const [endInvoice, setEndInvoice] = useState<string>('');
  const [floor, setFloor] = useState<string>('');
  const [unitNumber, setUnitNumber] = useState<string>('');
  const [tenantId, setTenantId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('invoiceNumber');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [notice, setNotice] = useState<ReportNoticeState | null>(null);

  useEffect(() => {
    setCurrencyFilter(baseCurrencyCode);
  }, [activeProperty, baseCurrencyCode]);

  const activeCurrency =
    currencyFilter === 'ALL' ? undefined : currencyFilter || baseCurrencyCode;

  const floorOptions = useMemo(
    () => filterMeta?.floors || [],
    [filterMeta?.floors],
  );

  const unitOptions = useMemo(() => {
    const list = filterMeta?.units || [];
    const set = new Set<string>();
    list.forEach((u) => {
      if (floor && u.floor !== floor) return;
      if (u.unitNumber) set.add(u.unitNumber);
    });
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
  }, [filterMeta?.units, floor]);

  const { byId: reportTenantsById } = useReportTenantMaps(activeProperty);

  const tenantBrowserItems = useMemo(
    () => buildReportTenantItems(filterMeta?.tenantItems || [], reportTenantsById),
    [filterMeta?.tenantItems, reportTenantsById],
  );

  const selectedTenantDisplay = useMemo(() => {
    if (!tenantId) return '';
    const found = (filterMeta?.tenantItems || []).find(
      (t) => t.id === tenantId,
    );
    if (!found) return '';
    return [found.firstName, found.lastName].filter(Boolean).join(' - ');
  }, [tenantId, filterMeta?.tenantItems]);

  const statusOptions = useMemo(
    () => filterMeta?.statuses || [],
    [filterMeta?.statuses],
  );

  const handleReportTypeChange = (nextType: InvoiceReportType) => {
    setReportType(nextType);
    if (nextType === 'voucher') {
      setBillType('monthly');
    } else if (reportType === 'voucher') {
      setBillType('');
    }
  };

  const handleResetFilters = () => {
    setBillType(reportType === 'voucher' ? 'monthly' : '');
    setCurrencyFilter(baseCurrencyCode);
    setFromDate(defaultDates.min);
    setToDate(defaultDates.max);
    setStartInvoice('');
    setEndInvoice('');
    setFloor('');
    setUnitNumber('');
    setTenantId('');
    setStatusFilter('');
    setSortBy('invoiceNumber');
    setSortOrder('asc');
    setNotice(null);
  };

  const handleGenerateReport = async () => {
    if (!reportType) {
      setNotice({
        variant: 'error',
        title: 'Report Type Required',
        message: 'Please select a Report Type before previewing.',
      });
      return;
    }
    if (fromDate && toDate && fromDate > toDate) {
      setNotice({
        variant: 'error',
        title: 'Invalid Date Range',
        message: 'From Date cannot be later than To Date. Please adjust the dates to continue.',
      });
      return;
    }
    if (
      startInvoice.trim() &&
      endInvoice.trim() &&
      startInvoice.trim() > endInvoice.trim()
    ) {
      setNotice({
        variant: 'error',
        title: 'Invalid Invoice Range',
        message: 'Start Invoice cannot be greater than End Invoice. Please adjust the range.',
      });
      return;
    }

    setNotice(null);

    const baseFilterParams: Record<string, any> = {
      includeLines: reportType !== 'summary',
      sortBy,
      sortOrder,
    };
    if (activeProperty) baseFilterParams.propertyId = activeProperty;
    if (activeCurrency) baseFilterParams.currency = activeCurrency;
    if (billType) baseFilterParams.billType = billType;
    if (startInvoice.trim()) baseFilterParams.startInvoice = startInvoice.trim();
    if (endInvoice.trim()) baseFilterParams.endInvoice = endInvoice.trim();
    if (fromDate) baseFilterParams.from = fromDate;
    if (toDate) baseFilterParams.to = toDate;
    if (floor) baseFilterParams.floor = floor;
    if (unitNumber) baseFilterParams.unitNumber = unitNumber;
    if (tenantId) baseFilterParams.tenantId = tenantId;
    if (statusFilter) baseFilterParams.status = statusFilter;

    const reportFiltersInfo = {
      currency: activeCurrency || undefined,
      billType: billType
        ? ({ monthly: 'Monthly Invoice', rental: 'Rental Invoice', deposit: 'Deposit Invoice', other: 'Other' }[billType] || billType)
        : undefined,
      startInvoice: startInvoice.trim() || undefined,
      endInvoice: endInvoice.trim() || undefined,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      floor: floor || undefined,
      unit: unitNumber || undefined,
      tenant: selectedTenantDisplay || undefined,
      status: statusFilter || undefined,
    };

    let previewWin: Window | null = null;

    const loadReportPage = async (
      targetPage: number,
      targetPageSize: number,
      cachedTotals?: Record<
        string,
        {
          subtotal: number;
          tax: number;
          total: number;
          paid: number;
          outstanding: number;
        }
      >,
    ) => {
      try {
        const res = await triggerFetchReportInvoices({
          ...baseFilterParams,
          page: targetPage,
          limit: targetPageSize,
          includeTotals: !cachedTotals,
        }).unwrap();

        const fetched = res?.data || [];
        if (fetched.length === 0 && targetPage === 1) {
          if (previewWin) previewWin.close();
          setNotice({
            variant: 'empty',
            title: 'No Invoices Found',
            message: 'No invoices match your current filter criteria. Try widening the date range or resetting your filters.',
          });
          return;
        }

        if (!previewWin || previewWin.closed) {
          previewWin = window.open('', '_blank');
          if (!previewWin) {
            toast.error(
              'Popup blocked! Please allow popups for this site to view the report.',
            );
            return;
          }
        }

        const total = res?.meta?.total ?? fetched.length;
        const totalPages =
          res?.meta?.totalPages ?? Math.max(1, Math.ceil(total / targetPageSize));
        const totalsByCurrency = cachedTotals || res?.meta?.totalsByCurrency;

        openInvoicesReportPreview({
          reportType,
          invoices: fetched,
          targetWindow: previewWin,
          filters: reportFiltersInfo,
          pagination: {
            page: targetPage,
            pageSize: targetPageSize,
            total,
            totalPages,
            totalsByCurrency,
            onPageChange: (nextPage, nextSize) => {
              loadReportPage(nextPage, nextSize, totalsByCurrency);
            },
          },
        });
      } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
        if (targetPage === 1 && previewWin) {
          previewWin.close();
        }
        toast.error(
          _errObj.data?.errors?.[0]?.message || 'Failed to generate invoice report',
        );
      }
    };

    await loadReportPage(1, 100);
  };

  return (
    <div className="rp-clean-card">
      <div className="rp-grid-3">
        {/* Row 1: Report Type, Invoice Type, Currency */}
        <div className="rb-field">
          <label>
            Report Type <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <select
            value={reportType}
            onChange={(e) => handleReportTypeChange(e.target.value as InvoiceReportType)}
          >
            <option value="summary">Invoice Summary Report</option>
            <option value="detail">Invoice Detail Report</option>
            <option value="voucher">Invoice Voucher Print Preview</option>
          </select>
        </div>

        <div className="rb-field">
          <label>Invoice Type</label>
          <select
            value={billType}
            onChange={(e) => setBillType(e.target.value)}
          >
            <option value="">All Invoices</option>
            <option value="monthly">Monthly Invoice</option>
            <option value="rental">Rental Invoice</option>
            <option value="deposit">Deposit Invoice</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div className="rb-field">
          <label>Currency</label>
          <select
            value={currencyFilter || baseCurrencyCode}
            onChange={(e) => setCurrencyFilter(e.target.value)}
          >
            {currencyOptions.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
                {c.isBase ? ' (Base)' : ''}
              </option>
            ))}
            <option value="ALL">All Currencies</option>
          </select>
        </div>

        {/* Row 2: From Date, To Date, Status */}
        <div className="rb-field">
          <label>From Date (Issue Date)</label>
          <input
            type="date"
            value={fromDate}
            max={toDate || undefined}
            onChange={(e) => setFromDate(e.target.value)}
          />
        </div>

        <div className="rb-field">
          <label>To Date (Issue Date)</label>
          <input
            type="date"
            value={toDate}
            min={fromDate || undefined}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>

        <div className="rb-field">
          <label>Status</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            {statusOptions.map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ').toUpperCase()}
              </option>
            ))}
          </select>
        </div>

        {/* Row 3: Start Invoice, End Invoice, Tenant */}
        <div className="rb-field">
          <label>Start Invoice</label>
          <input
            type="text"
            placeholder="e.g. INV-000001"
            value={startInvoice}
            onChange={(e) => setStartInvoice(e.target.value)}
          />
        </div>

        <div className="rb-field">
          <label>End Invoice</label>
          <input
            type="text"
            placeholder="e.g. INV-000500"
            value={endInvoice}
            onChange={(e) => setEndInvoice(e.target.value)}
          />
        </div>

        <div className="rb-field">
          <label>Tenant</label>
          <TenantBrowser
            id="central-invoice-report-tenant"
            value={tenantId}
            placeholder="All Tenants"
            emptyMessage="No tenants found"
            items={tenantBrowserItems}
            onChange={(val) => setTenantId(val)}
          />
        </div>

        {/* Row 4: Floor, Unit / Room, Sort By & Order */}
        <div className="rb-field">
          <label>Floor</label>
          <select
            value={floor}
            onChange={(e) => {
              setFloor(e.target.value);
              setUnitNumber('');
            }}
          >
            <option value="">All Floors</option>
            {floorOptions.map((fl) => (
              <option key={fl} value={fl}>
                {fl}
              </option>
            ))}
          </select>
        </div>

        <div className="rb-field">
          <label>Unit / Room</label>
          <select
            value={unitNumber}
            onChange={(e) => setUnitNumber(e.target.value)}
          >
            <option value="">All Units</option>
            {unitOptions.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>

        <div className="rp-sort-pair">
          <div className="rb-field">
            <label>Sort By</label>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
            >
              <option value="invoiceNumber">Invoice Number</option>
              <option value="issueDate">Issue Date</option>
              <option value="dueDate">Due Date</option>
              <option value="floor">Floor</option>
              <option value="unit">Unit / Room</option>
              <option value="tenant">Tenant</option>
              <option value="totalAmount">Total Amount</option>
            </select>
          </div>
          <div className="rb-field">
            <label>Order</label>
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
            >
              <option value="asc">Asc</option>
              <option value="desc">Desc</option>
            </select>
          </div>
        </div>
      </div>

      {/* Footer Bar */}
      <div className="rp-card-footer">
        <span className="rb-hint" style={{ margin: 0 }}>
          <FileText size={13} />
          Opens a printable report preview window (Print / Save as PDF).
        </span>
        <div className="rp-footer-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleResetFilters}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <RotateCcw size={14} /> Reset
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleGenerateReport}
            disabled={generatingReport}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FileText size={14} /> {generatingReport ? 'Loading…' : 'Preview'}
          </button>
        </div>
      </div>

      <ReportNoticeModal
        notice={notice}
        onClose={() => setNotice(null)}
        onReset={handleResetFilters}
      />
    </div>
  );
}

