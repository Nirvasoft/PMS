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
import ComboBox from '../../../components/ComboBox';
import {
  openUnitReportPreview,
  computeUnitAvailability,
  isCurrentOccupancyLease,
  type UnitReportType,
  type UnitReportEntry,
} from '../../admin/LeasesPage/utils/leasePrintPreview';
import {
  buildCurrencyOptions,
  LEASE_STATUS_OPTIONS,
  UNIT_STATUS_OPTIONS,
  AVAILABILITY_WINDOW_OPTIONS,
} from '../reportHelpers';

export default function UnitReportForm({ activeProperty }: { activeProperty: string }) {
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

  const [reportType, setReportType] = useState<UnitReportType>('detail');
  const [availabilityFilter, setAvailabilityFilter] = useState<string>('');
  const [unitStatusFilter, setUnitStatusFilter] = useState<string>('');
  const [leaseStatusFilter, setLeaseStatusFilter] = useState<string>('');
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL');
  const [fromDate, setFromDate] = useState<string>(() => defaultDates.min);
  const [toDate, setToDate] = useState<string>(() => defaultDates.max);
  const [shopNameSearch, setShopNameSearch] = useState<string>('');
  const [startLease, setStartLease] = useState<string>('');
  const [endLease, setEndLease] = useState<string>('');
  const [floor, setFloor] = useState<string>('');
  const [unitNumber, setUnitNumber] = useState<string>('');
  const [tenantId, setTenantId] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('unit');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [notice, setNotice] = useState<ReportNoticeState | null>(null);

  const handleReportTypeChange = (nextType: UnitReportType) => {
    setReportType(nextType);
    if (nextType === 'availability') {
      setSortBy('daysLeft');
      setSortOrder('asc');
    } else if (sortBy === 'daysLeft') {
      setSortBy('unit');
    }
  };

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

  const handleResetFilters = () => {
    setReportType('detail');
    setAvailabilityFilter('');
    setUnitStatusFilter('');
    setLeaseStatusFilter('');
    setCurrencyFilter('ALL');
    setFromDate(defaultDates.min);
    setToDate(defaultDates.max);
    setShopNameSearch('');
    setStartLease('');
    setEndLease('');
    setFloor('');
    setUnitNumber('');
    setTenantId('');
    setSortBy('unit');
    setSortOrder('asc');
    setNotice(null);
  };

  const handleGenerateUnitReport = async () => {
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
        status: leaseStatusFilter || undefined,
        page: 1,
        limit: 1000,
      }).unwrap();

      const allLeases = [...(res?.data || [])];
      const allMetaUnits = filterMeta?.units || [];

      const getFl = (l: any) => {
        const fl = l.unit?.floorLabel;
        const fn = l.unit?.floorNumber;
        if (fl && String(fl).trim()) return String(fl).trim();
        if (fn !== null && fn !== undefined && String(fn).trim() !== '') {
          return `Floor ${fn}`;
        }
        return '';
      };

      const matchesLeaseDate = (l: any): boolean => {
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

      const matchesLeaseSpecificFilters = (l: any): boolean => {
        if (currencyFilter && currencyFilter !== 'ALL') {
          if ((l.currency || 'MMK') !== currencyFilter) return false;
        }
        if (leaseStatusFilter && l.status !== leaseStatusFilter) return false;
        if (tenantId && l.tenant?.id !== tenantId) return false;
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
        return true;
      };

      // Build map of UnitReportEntry from allMetaUnits + any units referenced on leases
      const unitMap = new Map<string, UnitReportEntry>();

      for (const u of allMetaUnits) {
        const key = u.id || u.unitNumber;
        if (!key) continue;
        unitMap.set(u.unitNumber, {
          id: u.id || u.unitNumber,
          unitNumber: u.unitNumber,
          floor: u.floor || '-',
          areaSqft: u.areaSqft ?? null,
          unitStatus: u.status || 'available',
          shopName: u.shopName || null,
          propertyName: u.propertyName || null,
          baseRent: u.baseRent ?? null,
          currency: u.currency || baseCurrencyCode,
          leases: [],
        });
      }

      // Attach leases to their units
      for (const l of allLeases) {
        const uNum = l.unit?.unitNumber;
        if (!uNum) continue;
        let entry = unitMap.get(uNum);
        if (!entry) {
          entry = {
            id: l.unit?.id || uNum,
            unitNumber: uNum,
            floor: getFl(l) || '-',
            areaSqft:
              l.unit?.areaSqft != null ? Number(l.unit.areaSqft) : null,
            unitStatus:
              l.unit?.status ||
              (isCurrentOccupancyLease(l.status) ? 'occupied' : 'available'),
            shopName:
              l.shopName || l.unit?.shopProfile?.brandName || null,
            propertyName: l.property?.name || null,
            baseRent: Number(l.rentAmount) || null,
            currency: l.currency || baseCurrencyCode,
            leases: [],
          };
          unitMap.set(uNum, entry);
        } else {
          if (!entry.shopName && (l.shopName || l.unit?.shopProfile?.brandName)) {
            entry.shopName = l.shopName || l.unit?.shopProfile?.brandName;
          }
          if (!entry.propertyName && l.property?.name) {
            entry.propertyName = l.property.name;
          }
        }

        if (matchesLeaseSpecificFilters(l)) {
          entry.leases.push(l);
        }
      }

      // Sort leases within each unit: Current leases first, then Previous leases (newest startDate first)
      for (const entry of unitMap.values()) {
        entry.leases.sort((a, b) => {
          const aCurr = isCurrentOccupancyLease(a.status) ? 0 : 1;
          const bCurr = isCurrentOccupancyLease(b.status) ? 0 : 1;
          if (aCurr !== bCurr) return aCurr - bCurr;
          const da = a.startDate ? new Date(a.startDate).getTime() : 0;
          const db = b.startDate ? new Date(b.startDate).getTime() : 0;
          return db - da;
        });
      }

      const hasStrictLeaseFilter = Boolean(
        leaseStatusFilter ||
          tenantId ||
          startLease.trim() ||
          endLease.trim(),
      );

      const qShop = shopNameSearch.trim().toLowerCase();

      const entries = Array.from(unitMap.values()).filter((u) => {
        if (floor && u.floor !== floor) return false;
        if (unitNumber && u.unitNumber !== unitNumber) return false;
        if (
          unitStatusFilter &&
          (u.unitStatus || '').toLowerCase() !== unitStatusFilter.toLowerCase()
        ) {
          return false;
        }
        if (
          currencyFilter &&
          currencyFilter !== 'ALL' &&
          u.leases.length === 0 &&
          (u.currency || baseCurrencyCode) !== currencyFilter
        ) {
          return false;
        }
        if (qShop) {
          const uShopMatch = (u.shopName || '').toLowerCase().includes(qShop);
          const lShopMatch = u.leases.some((l) =>
            String(l.shopName || l.unit?.shopProfile?.brandName || '')
              .toLowerCase()
              .includes(qShop),
          );
          if (!uShopMatch && !lShopMatch) return false;
        }

        if (reportType === 'availability' && availabilityFilter) {
          const avail = computeUnitAvailability(u);
          if (availabilityFilter === 'available_now') {
            if (avail.state !== 'available_now') return false;
          } else {
            const maxDays = Number(availabilityFilter);
            if (!Number.isNaN(maxDays)) {
              if (avail.daysLeft === null || avail.daysLeft > maxDays) return false;
            }
          }
        }

        if (hasStrictLeaseFilter && u.leases.length === 0) {
          return false;
        }

        if (u.leases.length > 0 && reportType !== 'availability') {
          const anyInDateWindow = u.leases.some(matchesLeaseDate);
          if (!anyInDateWindow && hasStrictLeaseFilter) return false;
        }

        return true;
      });

      if (entries.length === 0) {
        setNotice({
          variant: 'empty',
          title: 'No Units Found',
          message: 'No unit or lease records match your current filter criteria. Try widening the date range or resetting your filters.',
        });
        return;
      }

      const dir = sortOrder === 'asc' ? 1 : -1;
      entries.sort((a, b) => {
        const aLease = a.leases[0];
        const bLease = b.leases[0];
        switch (sortBy) {
          case 'daysLeft': {
            const avA = computeUnitAvailability(a);
            const avB = computeUnitAvailability(b);
            const da =
              avA.daysLeft !== null ? avA.daysLeft : Number.MAX_SAFE_INTEGER;
            const db =
              avB.daysLeft !== null ? avB.daysLeft : Number.MAX_SAFE_INTEGER;
            if (da !== db) return dir * (da - db);
            return (a.unitNumber || '').localeCompare(
              b.unitNumber || '',
              undefined,
              { numeric: true },
            );
          }
          case 'floor':
            return (
              dir *
              (a.floor || '').localeCompare(b.floor || '', undefined, {
                numeric: true,
              })
            );
          case 'shopName': {
            const sa = a.shopName || aLease?.shopName || '';
            const sb = b.shopName || bLease?.shopName || '';
            return dir * sa.localeCompare(sb, undefined, { numeric: true });
          }
          case 'leaseNumber':
            return (
              dir *
              (aLease?.leaseNumber || '').localeCompare(
                bLease?.leaseNumber || '',
                undefined,
                { numeric: true },
              )
            );
          case 'startDate':
            return (
              dir *
              ((aLease?.startDate ? new Date(aLease.startDate).getTime() : 0) -
                (bLease?.startDate ? new Date(bLease.startDate).getTime() : 0))
            );
          case 'endDate':
            return (
              dir *
              ((aLease?.endDate ? new Date(aLease.endDate).getTime() : 0) -
                (bLease?.endDate ? new Date(bLease.endDate).getTime() : 0))
            );
          case 'rentAmount': {
            const ra = aLease
              ? Number(aLease.rentAmount) || 0
              : Number(a.baseRent) || 0;
            const rb = bLease
              ? Number(bLease.rentAmount) || 0
              : Number(b.baseRent) || 0;
            return dir * (ra - rb);
          }
          case 'status':
            return (
              dir *
              (a.unitStatus || '').localeCompare(b.unitStatus || '')
            );
          case 'unit':
          default:
            return (
              dir *
              (a.unitNumber || '').localeCompare(
                b.unitNumber || '',
                undefined,
                { numeric: true },
              )
            );
        }
      });

      const sortLabels: Record<string, string> = {
        unit: 'Unit No',
        floor: 'Floor',
        shopName: 'Shop Name',
        leaseNumber: 'Lease Number',
        startDate: 'Start Date',
        endDate: 'End Date',
        rentAmount: 'Rent Amount',
        status: 'Unit Status',
        daysLeft: 'Days Left',
      };

      const selectedAvailOption = AVAILABILITY_WINDOW_OPTIONS.find(
        (o) => o.id === availabilityFilter,
      );

      const ok = openUnitReportPreview(entries, {
        reportType,
        availabilityFilterLabel:
          reportType === 'availability' && selectedAvailOption
            ? selectedAvailOption.label
            : undefined,
        unitStatus: unitStatusFilter || undefined,
        leaseStatus: leaseStatusFilter || undefined,
        fromDate: reportType === 'availability' ? undefined : fromDate || undefined,
        toDate: reportType === 'availability' ? undefined : toDate || undefined,
        floor: floor || undefined,
        unit: unitNumber || undefined,
        shopName: shopNameSearch.trim() || undefined,
        currency:
          currencyFilter === 'ALL' ? 'All Currencies' : currencyFilter,
        sortByLabel: sortLabels[sortBy] || sortBy,
        sortOrder,
      });

      if (!ok) {
        toast.error('Please allow pop-ups to view the printable report');
      }
    } catch {
      toast.error('Failed to load unit report data');
    }
  };

  return (
    <div className="rp-clean-card">
      <div className="rp-grid-3">
        {/* Row 1: Report Type | Unit Status | Currency */}
        <div className="rb-field">
          <label>
            Report Type <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <select
            value={reportType}
            onChange={(e) => handleReportTypeChange(e.target.value as UnitReportType)}
          >
            <option value="summary">Unit Summary Report</option>
            <option value="detail">Unit Detail Report</option>
            <option value="availability">Upcoming Available Units Report</option>
          </select>
        </div>

        <div className="rb-field">
          <label>Unit Status</label>
          <select
            value={unitStatusFilter}
            onChange={(e) => setUnitStatusFilter(e.target.value)}
          >
            <option value="">All Statuses</option>
            {UNIT_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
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

        {/* Row 2: From Date | To Date | Availability Window (when availability) or Lease Status */}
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

        {reportType === 'availability' ? (
          <div className="rb-field">
            <label>Available / Expiring Within (Days Left)</label>
            <ComboBox
              id="unit-availability-window"
              value={availabilityFilter}
              onChange={setAvailabilityFilter}
              options={AVAILABILITY_WINDOW_OPTIONS}
              placeholder="All Units (Available & Expiring)"
            />
          </div>
        ) : (
          <div className="rb-field">
            <label>Lease Status</label>
            <select
              value={leaseStatusFilter}
              onChange={(e) => setLeaseStatusFilter(e.target.value)}
            >
              <option value="">All Lease Statuses</option>
              {LEASE_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Row 3: Start Lease # | End Lease # | Shop Name */}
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
          <label>Shop Name</label>
          <input
            type="text"
            placeholder="Search shop name…"
            value={shopNameSearch}
            onChange={(e) => setShopNameSearch(e.target.value)}
          />
        </div>

        {/* Row 4: Floor | Unit No | Sort By + Order */}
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
          <label>Unit No</label>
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
              {reportType === 'availability' && (
                <option value="daysLeft">Days Left</option>
              )}
              <option value="unit">Unit No</option>
              <option value="floor">Floor</option>
              <option value="shopName">Shop Name</option>
              <option value="leaseNumber">Lease Number</option>
              <option value="startDate">Start Date</option>
              <option value="endDate">End Date</option>
              <option value="rentAmount">Rent Amount</option>
              <option value="status">Unit Status</option>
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
            onClick={handleGenerateUnitReport}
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

