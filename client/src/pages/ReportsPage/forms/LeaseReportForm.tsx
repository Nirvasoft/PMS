import { useState, useMemo } from 'react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { FileText, RotateCcw, FileEdit } from 'lucide-react';
import { ReportNoticeModal, type ReportNoticeState } from '../components/ReportNoticeModal';
import { LeaseFormTemplateModal } from '../components/LeaseFormTemplateModal';
import {
  useGetInvoiceReportFiltersQuery,
  useGetCurrencyRatesQuery,
} from '../../../store/api/billingApi';
import {
  useLazyGetLeasesQuery,
  useLazyGetLeaseQuery,
  useLazyGetLeaseFormPrintTemplateQuery,
} from '../../../store/api/leasesApi';
import { useGetUsersQuery } from '../../../store/api/usersApi';
import { useGetLeadsQuery } from '../../../store/api/crmApi';
import { TenantBrowser } from '../../../components/common/TenantBrowser';
import {
  openLeasesReportPreview,
  type LeaseReportType,
} from '../../admin/LeasesPage/utils/leasePrintPreview';
import {
  useReportTenantMaps,
  buildReportTenantItems,
  buildCurrencyOptions,
  LEASE_STATUS_OPTIONS,
} from '../reportHelpers';

export default function LeaseReportForm({ activeProperty }: { activeProperty: string }) {
  const { data: filterMetaResp } = useGetInvoiceReportFiltersQuery(
    activeProperty ? { propertyId: activeProperty } : undefined,
  );
  const filterMeta = filterMetaResp?.data;

  const [triggerFetchLeases, { isFetching: fetchingLeases }] =
    useLazyGetLeasesQuery();
  const [triggerFetchLeaseDetail] = useLazyGetLeaseQuery();
  const [triggerFetchFormTemplate] = useLazyGetLeaseFormPrintTemplateQuery();
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [showFormTemplateModal, setShowFormTemplateModal] = useState(false);

  const { data: usersData } = useGetUsersQuery({ limit: '200' });
  const { data: leadsData } = useGetLeadsQuery({ limit: 100 });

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

  const defaultDates = useMemo(() => {
    const now = new Date();
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return {
      min: format(firstDay, 'yyyy-MM-dd'),
      max: format(lastDay, 'yyyy-MM-dd'),
    };
  }, []);

  const [reportType, setReportType] = useState<LeaseReportType>('summary');
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>(() => defaultDates.min);
  const [toDate, setToDate] = useState<string>(() => defaultDates.max);
  const [expiringWithinDays, setExpiringWithinDays] = useState<string>('');
  const [startLease, setStartLease] = useState<string>('');
  const [endLease, setEndLease] = useState<string>('');
  const [floor, setFloor] = useState<string>('');
  const [unitNumber, setUnitNumber] = useState<string>('');
  const [tenantId, setTenantId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('leaseNumber');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [notice, setNotice] = useState<ReportNoticeState | null>(null);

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

  const handleResetFilters = () => {
    setCurrencyFilter('ALL');
    setFromDate(defaultDates.min);
    setToDate(defaultDates.max);
    setExpiringWithinDays('');
    setStartLease('');
    setEndLease('');
    setFloor('');
    setUnitNumber('');
    setTenantId('');
    setStatusFilter('');
    setSortBy('leaseNumber');
    setSortOrder('asc');
    setNotice(null);
  };

  const handleGenerateLeaseReport = async () => {
    if (fromDate && toDate && fromDate > toDate) {
      setNotice({
        variant: 'error',
        title: 'Invalid Date Range',
        message: 'From Date cannot be later than To Date. Please adjust the dates to continue.',
      });
      return;
    }
    if (
      startLease.trim() &&
      endLease.trim() &&
      startLease.trim().localeCompare(endLease.trim(), undefined, { numeric: true }) > 0
    ) {
      setNotice({
        variant: 'error',
        title: 'Invalid Lease Range',
        message: 'Start Lease cannot be greater than End Lease. Please adjust the range.',
      });
      return;
    }

    setNotice(null);

    try {
      setLoadingDetails(true);
      const res = await triggerFetchLeases({
        propertyId: activeProperty || undefined,
        tenantId: tenantId || undefined,
        status: statusFilter || undefined,
        expiringWithinDays: expiringWithinDays ? Number(expiringWithinDays) : undefined,
        page: 1,
        limit: 1000,
      }).unwrap();

      let list = [...(res?.data || [])];

      if (currencyFilter && currencyFilter !== 'ALL') {
        list = list.filter(
          (l) => (l.currency || 'MMK').toUpperCase() === currencyFilter.toUpperCase(),
        );
      }
      if (fromDate) {
        list = list.filter((l) => (l.startDate || '').slice(0, 10) >= fromDate);
      }
      if (toDate) {
        list = list.filter((l) => (l.endDate || '').slice(0, 10) <= toDate);
      }
      if (startLease.trim()) {
        const s = startLease.trim().toLowerCase();
        list = list.filter(
          (l) =>
            (l.leaseNumber || '')
              .toLowerCase()
              .localeCompare(s, undefined, { numeric: true }) >= 0,
        );
      }
      if (endLease.trim()) {
        const e = endLease.trim().toLowerCase();
        list = list.filter(
          (l) =>
            (l.leaseNumber || '')
              .toLowerCase()
              .localeCompare(e, undefined, { numeric: true }) <= 0,
        );
      }
      if (floor) {
        list = list.filter((l) => {
          const fl =
            l.unit?.floorLabel ||
            (l.unit?.floorNumber != null ? `Floor ${l.unit.floorNumber}` : '');
          return fl === floor || String(l.unit?.floorNumber ?? '') === floor;
        });
      }
      if (unitNumber) {
        list = list.filter((l) => l.unit?.unitNumber === unitNumber);
      }

      if (list.length === 0) {
        setNotice({
          variant: 'empty',
          title: 'No Leases Found',
          message: 'No leases match your current filter criteria. Try widening the date range or resetting your filters.',
        });
        return;
      }

      list.sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'leaseNumber') {
          cmp = (a.leaseNumber || '').localeCompare(b.leaseNumber || '', undefined, {
            numeric: true,
          });
        } else if (sortBy === 'startDate') {
          cmp = (a.startDate || '').localeCompare(b.startDate || '');
        } else if (sortBy === 'endDate') {
          cmp = (a.endDate || '').localeCompare(b.endDate || '');
        } else if (sortBy === 'floor') {
          cmp = (a.unit?.floorLabel || '').localeCompare(b.unit?.floorLabel || '', undefined, {
            numeric: true,
          });
        } else if (sortBy === 'unit') {
          cmp = (a.unit?.unitNumber || '').localeCompare(b.unit?.unitNumber || '', undefined, {
            numeric: true,
          });
        } else if (sortBy === 'tenant') {
          const ta = a.tenant?.lastName || a.tenant?.companyName || a.tenant?.firstName || '';
          const tb = b.tenant?.lastName || b.tenant?.companyName || b.tenant?.firstName || '';
          cmp = ta.localeCompare(tb);
        } else if (sortBy === 'rentAmount') {
          cmp = (Number(a.rentAmount) || 0) - (Number(b.rentAmount) || 0);
        }
        return sortOrder === 'asc' ? cmp : -cmp;
      });

      const previewWin = window.open('', '_blank');
      if (!previewWin) {
        toast.error(
          'Popup blocked! Please allow popups for this site to view the report.',
        );
        return;
      }

      let finalLeases: any[] = list;
      if (reportType === 'detail' || reportType === 'form' || reportType === 'preview') {
        const subset = reportType === 'form' || reportType === 'preview' ? list.slice(0, 25) : list.slice(0, 100);
        const detailed = await Promise.all(
          subset.map(async (item) => {
            try {
              const d = await triggerFetchLeaseDetail(item.id).unwrap();
              return d?.data || item;
            } catch {
              return item;
            }
          }),
        );
        finalLeases = detailed;
      }

      let customFormTemplateHtml: string | null = null;
      if (reportType === 'form') {
        const tmplRes = await triggerFetchFormTemplate({
          propertyId: activeProperty || null,
        })
          .unwrap()
          .catch(() => null);
        customFormTemplateHtml = tmplRes?.data?.html || null;
      }

      openLeasesReportPreview({
        reportType,
        leases: finalLeases,
        users: usersData?.data || [],
        leads: leadsData?.data || [],
        targetWindow: previewWin,
        customFormTemplateHtml,
        filters: {
          currency: currencyFilter !== 'ALL' ? currencyFilter : undefined,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          expiringWithinDays: expiringWithinDays ? Number(expiringWithinDays) : undefined,
          startLease: startLease.trim() || undefined,
          endLease: endLease.trim() || undefined,
          floor: floor || undefined,
          unit: unitNumber || undefined,
          tenant: selectedTenantDisplay || undefined,
          status: statusFilter || undefined,
        },
      });
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to generate lease report');
    } finally {
      setLoadingDetails(false);
    }
  };

  const isBusy = fetchingLeases || loadingDetails;

  return (
    <div className="rp-clean-card">
      <div className="rp-grid-3">
        {/* Row 1: Report Type, Currency, Expiring Within */}
        <div className="rb-field">
          <label>
            Report Type <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value as LeaseReportType)}
          >
            <option value="summary">Lease Summary Report</option>
            <option value="detail">Lease Detail Report</option>
            <option value="form">Lease Form Print Preview</option>
            <option value="preview">Lease Preview (A4 Voucher)</option>
          </select>
        </div>

        <div className="rb-field">
          <label>Currency</label>
          <select
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
          >
            <option value="ALL">All Currencies</option>
            {currencyOptions.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
                {c.isBase ? ' (Base)' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="rb-field">
          <label>Expiring Within</label>
          <select
            value={expiringWithinDays}
            onChange={(e) => setExpiringWithinDays(e.target.value)}
          >
            <option value="">All Leases</option>
            <option value="30">Expiring within 30 Days</option>
            <option value="60">Expiring within 60 Days</option>
            <option value="90">Expiring within 90 Days</option>
          </select>
        </div>

        {/* Row 2: From Date, To Date, Status */}
        <div className="rb-field">
          <label>From Date (Start Date)</label>
          <input
            type="date"
            value={fromDate}
            max={toDate || undefined}
            onChange={(e) => setFromDate(e.target.value)}
          />
        </div>

        <div className="rb-field">
          <label>To Date (End Date)</label>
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
            {LEASE_STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        {/* Row 3: Start Lease #, End Lease #, Tenant */}
        <div className="rb-field">
          <label>Start Lease #</label>
          <input
            type="text"
            placeholder="e.g. LSE-00001"
            value={startLease}
            onChange={(e) => setStartLease(e.target.value)}
          />
        </div>

        <div className="rb-field">
          <label>End Lease #</label>
          <input
            type="text"
            placeholder="e.g. LSE-00500"
            value={endLease}
            onChange={(e) => setEndLease(e.target.value)}
          />
        </div>

        <div className="rb-field">
          <label>Tenant</label>
          <TenantBrowser
            id="central-lease-report-tenant"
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
              <option value="leaseNumber">Lease Number</option>
              <option value="startDate">Start Date</option>
              <option value="endDate">End Date</option>
              <option value="floor">Floor</option>
              <option value="unit">Unit / Room</option>
              <option value="tenant">Tenant</option>
              <option value="rentAmount">Rent Amount</option>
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
          {reportType === 'form' && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowFormTemplateModal(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <FileEdit size={14} /> Edit Template
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleGenerateLeaseReport}
            disabled={isBusy}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FileText size={14} /> {isBusy ? 'Loading…' : 'Preview'}
          </button>
        </div>
      </div>

      <LeaseFormTemplateModal
        open={showFormTemplateModal}
        propertyId={activeProperty || null}
        onClose={() => setShowFormTemplateModal(false)}
      />

      <ReportNoticeModal
        notice={notice}
        onClose={() => setNotice(null)}
        onReset={handleResetFilters}
      />
    </div>
  );
}

