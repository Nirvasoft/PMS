import { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query/react';
import { useGetAgingReportQuery } from '../../../store/api/arApi';
import { useGetCurrencyRatesQuery } from '../../../store/api/billingApi';
import { useSelectedPropertyId, useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useAppSelector } from '../../../store';
import { Clock, ChevronLeft, ChevronRight } from 'lucide-react';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import toast from 'react-hot-toast';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import './ARPage.css';
import { formatLocalIsoDate } from '../../../utils/formatDate';

type AgingColKey = 'tenantName' | 'current' | 'days1to30' | 'days31to60' | 'days61to90' | 'over90' | 'total';
const AGING_COLUMNS: TableColumnDef[] = [
  { key: 'tenantName', label: 'Tenant', required: true },
  { key: 'current', label: 'Current' },
  { key: 'days1to30', label: '1–30' },
  { key: 'days31to60', label: '31–60' },
  { key: 'days61to90', label: '61–90' },
  { key: 'over90', label: '90+' },
  { key: 'total', label: 'Total', required: true },
];

export default function AgingReportPage() {
  const navigate = useNavigate();
  const tableSettings = useTableSettings('ar.aging', AGING_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as AgingColKey[];
  const [sortState, setSortState] = useState<SortState<AgingColKey> | null>(null);
  const propertyId = useSelectedPropertyId();
  const propertyFilter = useSelectedPropertyFilter();
  const accessToken = useAppSelector((s) => s.auth.accessToken);

  const [asOfDate, setAsOfDate] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [exportingCsv, setExportingCsv] = useState(false);

  const { data: currencyRatesData } = useGetCurrencyRatesQuery(
    propertyId ? { propertyId } : skipToken,
  );
  const currencyRates = currencyRatesData?.data ?? [];
  const baseCurrencyCode = currencyRates.find((r) => r.isBaseCurrency)?.currency || 'MMK';

  const currencyOptions = useMemo(() => {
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
  }, [currencyRates, baseCurrencyCode]);

  const filterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'currency',
      label: 'Currency',
      options: currencyOptions.map((c) => ({
        value: c.code,
        label: `${c.code}${c.isBase ? ' (Base)' : ''}`,
      })),
    },
    {
      key: 'asOfDate',
      label: 'As of Date',
      type: 'date',
    },
  ], [currencyOptions]);

  const prevPropertyRef = useRef(propertyFilter);
  useEffect(() => {
    if (prevPropertyRef.current !== propertyFilter) {
      prevPropertyRef.current = propertyFilter;
      setCurrencyFilter('ALL');
      setPage(1);
    }
  }, [propertyFilter]);

  const activeCurrencyParam = currencyFilter === 'ALL' ? undefined : currencyFilter;

  const { data, isFetching } = useGetAgingReportQuery({
    propertyId: propertyFilter || undefined,
    asOfDate: asOfDate || undefined,
    currency: activeCurrencyParam,
  });
  const report = data?.data;
  const summary = report?.summary || { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0, total: 0 };
  const rows = report?.rows || [];
  const displayCurrency =
    report?.currency || (currencyFilter !== 'ALL' ? currencyFilter : baseCurrencyCode);

  const fmtAmount = (amount: number) =>
    (Number(amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? rows.filter(r => r.tenantName.toLowerCase().includes(q)) : rows;
    if (!sortState) return list;
    const mult = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortState.field === 'tenantName') {
        return a.tenantName.localeCompare(b.tenantName, undefined, { sensitivity: 'base' }) * mult;
      }
      return ((a[sortState.field] || 0) - (b[sortState.field] || 0)) * mult;
    });
  }, [rows, search, sortState]);

  const handleToggleSort = (field: AgingColKey) => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  const totalItems = filtered.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const startIndex = (page - 1) * pageSize;
  const paginatedRows = filtered.slice(startIndex, startIndex + pageSize);

  const handleExportCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    try {
      const params = new URLSearchParams();
      if (propertyFilter) params.set('propertyId', propertyFilter);
      if (asOfDate) params.set('asOfDate', asOfDate);
      if (activeCurrencyParam) params.set('currency', activeCurrencyParam);
      const url = `/api/v1/ar/aging-report/csv${params.toString() ? '?' + params.toString() : ''}`;
      const res = await fetch(url, {
        credentials: 'include',
        headers: {
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
      if (!res.ok) {
        throw new Error('Failed to export CSV');
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `aging-report-${formatLocalIsoDate()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      toast.error(_errObj.message || 'Failed to export aging report CSV');
    } finally {
      setExportingCsv(false);
    }
  };

  return (
    <div className="ar-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Clock size={22} />
          </div>
          <div>
            <h1>AR Aging Report</h1>
            <p>{`${filtered.length} total`}</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--accent-soft"
            disabled={exportingCsv}
            onClick={handleExportCsv}
          >
            {exportingCsv ? 'Exporting…' : 'Export CSV'}
          </button>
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

      {/* Aging Bucket Cards */}
      <div className="aging-bucket-cards">
        <div className="aging-bucket current">
          <div className="ab-label">Current</div>
          <div className="ab-amount">{fmtAmount(summary.current)}</div>
        </div>
        <div className="aging-bucket d1-30">
          <div className="ab-label">1–30 Days</div>
          <div className="ab-amount">{fmtAmount(summary.days1to30)}</div>
        </div>
        <div className="aging-bucket d31-60">
          <div className="ab-label">31–60 Days</div>
          <div className="ab-amount">{fmtAmount(summary.days31to60)}</div>
        </div>
        <div className="aging-bucket d61-90">
          <div className="ab-label">61–90 Days</div>
          <div className="ab-amount">{fmtAmount(summary.days61to90)}</div>
        </div>
        <div className="aging-bucket over90">
          <div className="ab-label">Over 90 Days</div>
          <div className="ab-amount">{fmtAmount(summary.over90)}</div>
        </div>
      </div>

      {/* Total banner */}
      <div style={{
        background: 'var(--surface-elevated)', border: '1px solid var(--border-subtle)',
        borderRadius: 14, padding: '16px 24px', marginBottom: 24,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>
          Total Outstanding ({displayCurrency})
        </span>
        <span style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)', letterSpacing: -0.5 }}>
          {fmtAmount(summary.total)}
        </span>
      </div>

      {/* Search & Filters */}
      <div className="ar-filters">
        <SearchInput
          value={search}
          onChange={(val) => { setSearch(val); setPage(1); }}
        />
        <AddFilterBar
          fields={filterFields}
          values={{
            currency: currencyFilter === 'ALL' ? '' : currencyFilter,
            asOfDate,
          }}
          onChange={(key, value) => {
            if (key === 'currency') setCurrencyFilter(value || 'ALL');
            else if (key === 'asOfDate') setAsOfDate(value);
            setPage(1);
          }}
          onClearAll={() => {
            setCurrencyFilter('ALL');
            setAsOfDate('');
            setPage(1);
          }}
        />
      </div>

      {/* Table */}
      <div className="ar-table-wrap">
        <TableScrollWrapper>
          <table className="ar-table">
            <thead>
              <tr>
                {visibleCols.map((colKey) => {
                  const colOrder = sortState?.field === colKey ? sortState.order : null;
                  const metaMap: Record<AgingColKey, { label: string; isNum: boolean }> = {
                    tenantName: { label: 'Tenant', isNum: false },
                    current: { label: 'Current', isNum: true },
                    days1to30: { label: '1–30', isNum: true },
                    days31to60: { label: '31–60', isNum: true },
                    days61to90: { label: '61–90', isNum: true },
                    over90: { label: '90+', isNum: true },
                    total: { label: 'Total', isNum: true },
                  };
                  const m = metaMap[colKey];
                  return (
                    <th key={colKey} className={m.isNum ? 'text-right' : undefined} aria-sort={getAriaSort(colOrder)}>
                      <SortHeaderButton
                        label={m.label}
                        order={colOrder}
                        onClick={() => handleToggleSort(colKey)}
                        kind={m.isNum ? 'number' : 'text'}
                        align={m.isNum ? 'right' : 'left'}
                      />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length}>
                    <div className="ar-empty">
                      {isFetching ? 'Generating report…' : 'No outstanding balances.'}
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedRows.map(row => (
                  <tr key={row.tenantId}>
                    {visibleCols.map((colKey) => {
                      switch (colKey) {
                        case 'tenantName':
                          return <td key="tenantName"><span className="cell-primary">{row.tenantName}</span></td>;
                        case 'current':
                          return <td key="current" className="text-right"><span className={`cell-amount ${row.current > 0 ? '' : 'zero'}`}>{fmtAmount(row.current)}</span></td>;
                        case 'days1to30':
                          return <td key="days1to30" className="text-right"><span className={`cell-amount ${row.days1to30 > 0 ? '' : 'zero'}`}>{fmtAmount(row.days1to30)}</span></td>;
                        case 'days31to60':
                          return <td key="days31to60" className="text-right"><span className={`cell-amount ${row.days31to60 > 0 ? '' : 'zero'}`}>{fmtAmount(row.days31to60)}</span></td>;
                        case 'days61to90':
                          return <td key="days61to90" className="text-right"><span className={`cell-amount ${row.days61to90 > 0 ? '' : 'zero'}`}>{fmtAmount(row.days61to90)}</span></td>;
                        case 'over90':
                          return <td key="over90" className="text-right"><span className={`cell-amount ${row.over90 > 0 ? 'overdue' : 'zero'}`}>{fmtAmount(row.over90)}</span></td>;
                        case 'total':
                          return <td key="total" className="text-right"><span className="cell-amount" style={{ fontWeight: 800 }}>{fmtAmount(row.total)}</span></td>;
                        default:
                          return null;
                      }
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        {totalItems > 25 && (
          <div className="ar-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, totalItems)} of {totalItems}</span>
            </div>
            <div className="page-btns">
              <button disabled={page === 1} onClick={() => setPage(p => p - 1)} title="Previous page">
                <ChevronLeft size={15} />
              </button>
              <span className="page-num-display">
                Page {page} of {Math.max(totalPages, 1)}
              </span>
              <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} title="Next page">
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {report?.generatedAt && (
        <div style={{ marginTop: 12, fontSize: 11, color: 'var(--text-tertiary)', textAlign: 'right' }}>
          Generated: {new Date(report.generatedAt).toLocaleDateString()}
        </div>
      )}
    </div>
  );
}
