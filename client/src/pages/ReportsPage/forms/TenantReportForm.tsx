import { useState, useMemo } from 'react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { FileText, RotateCcw } from 'lucide-react';
import { ReportNoticeModal, type ReportNoticeState } from '../components/ReportNoticeModal';
import {
  useGetInvoiceReportFiltersQuery,
  useGetCurrencyRatesQuery,
} from '../../../store/api/billingApi';
import { useLazyGetLeasesQuery } from '../../../store/api/leasesApi';
import { TenantBrowser } from '../../../components/common/TenantBrowser';
import {
  openTenantReportPreview,
  isCurrentOccupancyLease,
  isPreviousOccupancyLease,
  type TenantReportType,
  type TenantOccupancyFilter,
} from '../../admin/LeasesPage/utils/leasePrintPreview';
import {
  useReportTenantMaps,
  buildReportTenantItems,
  buildCurrencyOptions,
  LEASE_STATUS_OPTIONS,
} from '../reportHelpers';

export default function TenantReportForm({ activeProperty }: { activeProperty: string }) {
  const { data: filterMetaResp } = useGetInvoiceReportFiltersQuery(
    activeProperty ? { propertyId: activeProperty } : undefined,
  );
  const filterMeta = filterMetaResp?.data;

  const [triggerFetchLeases, { isFetching: fetchingLeases }] =
    useLazyGetLeasesQuery();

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

  const [reportType, setReportType] = useState<TenantReportType>('detail');
  const [occupancyFilter, setOccupancyFilter] =
    useState<TenantOccupancyFilter>('all');
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>(() => defaultDates.min);
  const [toDate, setToDate] = useState<string>(() => defaultDates.max);
  const [startLease, setStartLease] = useState<string>('');
  const [endLease, setEndLease] = useState<string>('');
  const [floor, setFloor] = useState<string>('');
  const [unitNumber, setUnitNumber] = useState<string>('');
  const [tenantId, setTenantId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('tenant');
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
    setReportType('detail');
    setOccupancyFilter('all');
    setCurrencyFilter('ALL');
    setFromDate(defaultDates.min);
    setToDate(defaultDates.max);
    setStartLease('');
    setEndLease('');
    setFloor('');
    setUnitNumber('');
    setTenantId('');
    setStatusFilter('');
    setSortBy('tenant');
    setSortOrder('asc');
    setNotice(null);
  };

  const handleGenerateTenantReport = async () => {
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
      startLease
        .trim()
        .localeCompare(endLease.trim(), undefined, { numeric: true }) > 0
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
      const res = await triggerFetchLeases({
        propertyId: activeProperty || undefined,
        tenantId: tenantId || undefined,
        status: statusFilter || undefined,
        page: 1,
        limit: 1000,
      }).unwrap();

      const allLeases = [...(res?.data || [])];

      const getFl = (l: any) =>
        String(l.unit?.floorLabel || l.unit?.floorNumber || '').trim();

      // Step 1: Find which tenants have at least one lease matching the selected date window
      // (a lease matches the date window if its [startDate, endDate] overlaps [fromDate, toDate],
      // or its startDate/endDate falls inside [fromDate, toDate]).
      // Then, when occupancyFilter === 'all', include all historical (previous owned) leases
      // for those matched tenants so the report always shows both Current Unit and Before Owned Units!
      const matchesDateRange = (l: any): boolean => {
        if (!fromDate && !toDate) return true;
        const s = l.startDate ? String(l.startDate).slice(0, 10) : '';
        const e = l.endDate ? String(l.endDate).slice(0, 10) : s;
        if (fromDate && toDate) {
          return s <= toDate && e >= fromDate;
        }
        if (fromDate) return e >= fromDate;
        if (toDate) return s <= toDate;
        return true;
      };

      const matchesNonDateFilters = (l: any): boolean => {
        if (currencyFilter && currencyFilter !== 'ALL') {
          if ((l.currency || 'MMK') !== currencyFilter) return false;
        }
        if (occupancyFilter === 'current' && !isCurrentOccupancyLease(l.status)) {
          return false;
        }
        if (
          occupancyFilter === 'previous' &&
          !isPreviousOccupancyLease(l.status)
        ) {
          return false;
        }
        if (startLease.trim()) {
          if (
            (l.leaseNumber || '').localeCompare(
              startLease.trim(),
              undefined,
              { numeric: true, sensitivity: 'base' },
            ) < 0
          ) {
            return false;
          }
        }
        if (endLease.trim()) {
          if (
            (l.leaseNumber || '').localeCompare(
              endLease.trim(),
              undefined,
              { numeric: true, sensitivity: 'base' },
            ) > 0
          ) {
            return false;
          }
        }
        if (floor && getFl(l) !== floor) return false;
        if (unitNumber && (l.unit?.unitNumber || '') !== unitNumber) {
          return false;
        }
        return true;
      };

      // Identify tenants that have at least one lease overlapping the date range
      const matchedTenantIds = new Set<string>();
      for (const l of allLeases) {
        if (matchesDateRange(l)) {
          const tId =
            l.tenant?.id ||
            `${l.tenant?.firstName || ''}__${l.tenant?.lastName || l.tenant?.companyName || ''}`;
          matchedTenantIds.add(tId);
        }
      }

      let items = allLeases.filter((l) => {
        if (!matchesNonDateFilters(l)) return false;
        const tId =
          l.tenant?.id ||
          `${l.tenant?.firstName || ''}__${l.tenant?.lastName || l.tenant?.companyName || ''}`;
        if (occupancyFilter === 'all') {
          // Include all current & previous owned units of any tenant active/overlapping in the date window
          return matchedTenantIds.has(tId);
        }
        return matchesDateRange(l);
      });

      // Fallback: if no lease overlapped the current month window (e.g. only older historical leases exist),
      // show all leases matching the non-date filters so previous owned units are still visible
      if (items.length === 0 && allLeases.length > 0 && occupancyFilter !== 'current') {
        items = allLeases.filter(matchesNonDateFilters);
      }

      if (items.length === 0) {
        setNotice({
          variant: 'empty',
          title: 'No Tenant Records Found',
          message: 'No tenant unit or lease records match your current filter criteria. Try widening the date range or resetting your filters.',
        });
        return;
      }

      const dir = sortOrder === 'asc' ? 1 : -1;
      items.sort((a: any, b: any) => {
        switch (sortBy) {
          case 'leaseNumber':
            return (
              dir *
              (a.leaseNumber || '').localeCompare(
                b.leaseNumber || '',
                undefined,
                { numeric: true },
              )
            );
          case 'startDate':
            return (
              dir *
              ((a.startDate ? new Date(a.startDate).getTime() : 0) -
                (b.startDate ? new Date(b.startDate).getTime() : 0))
            );
          case 'endDate':
            return (
              dir *
              ((a.endDate ? new Date(a.endDate).getTime() : 0) -
                (b.endDate ? new Date(b.endDate).getTime() : 0))
            );
          case 'floor':
            return (
              dir *
              getFl(a).localeCompare(getFl(b), undefined, { numeric: true })
            );
          case 'unit':
            return (
              dir *
              (a.unit?.unitNumber || '').localeCompare(
                b.unit?.unitNumber || '',
                undefined,
                { numeric: true },
              )
            );
          case 'rentAmount':
            return (
              dir * ((Number(a.rentAmount) || 0) - (Number(b.rentAmount) || 0))
            );
          case 'tenant':
          default: {
            const ta = `${a.tenant?.firstName || ''} ${
              a.tenant?.lastName || a.tenant?.companyName || ''
            }`.trim();
            const tb = `${b.tenant?.firstName || ''} ${
              b.tenant?.lastName || b.tenant?.companyName || ''
            }`.trim();
            return (
              dir * ta.localeCompare(tb, undefined, { numeric: true })
            );
          }
        }
      });

      const sortLabels: Record<string, string> = {
        tenant: 'Tenant',
        unit: 'Unit / Room',
        floor: 'Floor',
        leaseNumber: 'Lease Number',
        startDate: 'Start Date',
        endDate: 'End Date',
        rentAmount: 'Rent Amount',
      };

      const ok = openTenantReportPreview(items, {
        reportType,
        occupancyFilter,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        floor: floor || undefined,
        unit: unitNumber || undefined,
        tenant: selectedTenantDisplay || undefined,
        status: statusFilter || undefined,
        currency:
          currencyFilter === 'ALL' ? 'All Currencies' : currencyFilter,
        sortByLabel: sortLabels[sortBy] || sortBy,
        sortOrder,
      });

      if (!ok) {
        toast.error('Please allow pop-ups to view the printable report');
      }
    } catch {
      toast.error('Failed to load tenant report data');
    }
  };

  return (
    <div className="rp-clean-card">
      <div className="rp-grid-3">
        {/* Row 1: Report Type | Unit History | Currency */}
        <div className="rb-field">
          <label>
            Report Type <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value as TenantReportType)}
          >
            <option value="summary">Tenant Summary Report</option>
            <option value="detail">Tenant Detail Report</option>
          </select>
        </div>

        <div className="rb-field">
          <label>Unit History</label>
          <select
            value={occupancyFilter}
            onChange={(e) =>
              setOccupancyFilter(e.target.value as TenantOccupancyFilter)
            }
          >
            <option value="all">All Units</option>
            <option value="current">Current Units</option>
            <option value="previous">Previous Units</option>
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

        {/* Row 2: From Date | To Date | Lease Status */}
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
          <label>Lease Status</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            {LEASE_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Row 3: Start Lease # | End Lease # | Tenant */}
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
            id="central-tenant-report-tenant"
            value={tenantId}
            onChange={(id) => setTenantId(id)}
            items={tenantBrowserItems}
            placeholder="All Tenants"
            emptyMessage="No tenants found"
          />
        </div>

        {/* Row 4: Floor | Unit / Room | Sort By + Order */}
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
              <option value="tenant">Tenant</option>
              <option value="unit">Unit / Room</option>
              <option value="floor">Floor</option>
              <option value="leaseNumber">Lease Number</option>
              <option value="startDate">Start Date</option>
              <option value="endDate">End Date</option>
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
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleGenerateTenantReport}
            disabled={fetchingLeases}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <FileText size={14} /> {fetchingLeases ? 'Loading…' : 'Preview'}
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

