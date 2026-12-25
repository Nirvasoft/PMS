import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGetReceiptsQuery } from '../../../store/api/arApi';
import { useGetAdminPaymentProofsQuery } from '../../../store/api/portalApi';
import { useGetPaymentMethodsQuery } from '../../../store/api/glApi';
import { useSelectedPropertyId, useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { skipToken } from '@reduxjs/toolkit/query/react';
import {
  Banknote,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { format } from 'date-fns';
import CreateReceiptModal from './CreateReceiptModal';
import ReceiptDetailDrawer from './ReceiptDetailDrawer';
import AdminPaymentSlipsModal from './AdminPaymentSlipsModal';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import './ARPage.css';

const formatAmount = (amount: string | number) =>
  (Number(amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const STATUS_OPTIONS = ['', 'pending', 'confirmed', 'reversed', 'refunded'];
const RECEIPT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: STATUS_OPTIONS.filter(Boolean).map((s) => ({
      value: s,
      label: s.replace('_', ' ').replace(/\b\w/g, (l) => l.toUpperCase()),
    })),
  },
];

type ReceiptColKey = 'receiptNumber' | 'tenant' | 'receiptDate' | 'method' | 'amount' | 'reference' | 'status' | 'invoices';
const RECEIPT_COLUMNS: TableColumnDef[] = [
  { key: 'receiptNumber', label: 'Receipt #', required: true },
  { key: 'tenant', label: 'Tenant' },
  { key: 'receiptDate', label: 'Date' },
  { key: 'method', label: 'Method' },
  { key: 'amount', label: 'Amount' },
  { key: 'reference', label: 'Reference' },
  { key: 'status', label: 'Status' },
  { key: 'invoices', label: 'Inv.' },
];

export default function ReceiptsPage() {
  const navigate = useNavigate();
  const tableSettings = useTableSettings('ar.receipts', RECEIPT_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as ReceiptColKey[];
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [sortState, setSortState] = useState<SortState<ReceiptColKey> | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showSlips, setShowSlips] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { data: pendingSlips = [] } = useGetAdminPaymentProofsQuery({ status: 'pending' });

  const propertyId = useSelectedPropertyId();
  const propertyFilter = useSelectedPropertyFilter();

  useEffect(() => { setPage(1); }, [propertyFilter]);

  const { data, isLoading, isFetching } = useGetReceiptsQuery({
    status: status || undefined,
    propertyId: propertyFilter || undefined,
    page,
    limit: pageSize,
  });
  const receipts = data?.data || [];
  const meta = data?.meta;

  const getTenantName = (r: any) => {
    if (!r.tenant) return '—';
    if (r.tenant.tenantType && r.tenant.tenantType !== 'individual') {
      return r.tenant.companyName || '—';
    }
    return r.tenant.lastName || r.tenant.firstName || '—';
  };

  const { data: paymentMethods = [] } = useGetPaymentMethodsQuery(
    propertyId ? { propertyId } : skipToken,
  );
  const paymentMethodMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const pm of paymentMethods) {
      map.set(pm.code.toLowerCase(), pm.name);
    }
    return map;
  }, [paymentMethods]);
  const formatPaymentMethod = (code: string) =>
    paymentMethodMap.get((code || '').toLowerCase()) || (code || '').replace(/_/g, ' ');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? receipts.filter(r =>
          r.receiptNumber.toLowerCase().includes(q) ||
          (r.tenant?.firstName || '').toLowerCase().includes(q) ||
          (r.tenant?.lastName || '').toLowerCase().includes(q) ||
          (r.tenant?.companyName || '').toLowerCase().includes(q) ||
          (r.paymentReference || '').toLowerCase().includes(q))
      : receipts;
    if (!sortState) return list;
    const mult = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortState.field) {
        case 'receiptNumber':
          return a.receiptNumber.localeCompare(b.receiptNumber, undefined, { sensitivity: 'base' }) * mult;
        case 'tenant':
          return getTenantName(a).localeCompare(getTenantName(b), undefined, { sensitivity: 'base' }) * mult;
        case 'receiptDate':
          return (new Date(a.receiptDate).getTime() - new Date(b.receiptDate).getTime()) * mult;
        case 'method':
          return formatPaymentMethod(a.paymentMethod).localeCompare(formatPaymentMethod(b.paymentMethod), undefined, { sensitivity: 'base' }) * mult;
        case 'amount':
          return (Number(a.amount) - Number(b.amount)) * mult;
        case 'reference':
          return (a.paymentReference || '').localeCompare(b.paymentReference || '', undefined, { sensitivity: 'base' }) * mult;
        case 'status':
          return a.status.localeCompare(b.status, undefined, { sensitivity: 'base' }) * mult;
        case 'invoices':
          return ((a._count?.allocations || 0) - (b._count?.allocations || 0)) * mult;
        default:
          return 0;
      }
    });
  }, [receipts, search, sortState, paymentMethodMap]);

  const handleToggleSort = (field: ReceiptColKey) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const totalCount = meta ? meta.total : filtered.length;
  const totalPages = meta?.totalPages || 1;

  return (
    <div className="ar-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Banknote size={22} />
          </div>
          <div>
            <h1>Receipts</h1>
            <p>
              {meta ? `${search ? filtered.length : meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--accent-soft"
            onClick={() => setShowSlips(true)}
          >
            Payment Slips{pendingSlips.length > 0 ? ` (${pendingSlips.length})` : ''}
          </button>
          <PermissionGuard permission="ar-receipts.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => setShowCreate(true)}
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

      {/* Filters */}
      <div className="ar-filters">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={RECEIPT_FILTER_FIELDS}
          values={{ status }}
          onChange={(key, value) => {
            if (key === 'status') { setStatus(value); setPage(1); }
          }}
          onClearAll={() => {
            setStatus('');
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
                  switch (colKey) {
                    case 'receiptNumber':
                      return (
                        <th key="receiptNumber" style={{ width: 140 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Receipt #" order={colOrder} onClick={() => handleToggleSort('receiptNumber')} />
                        </th>
                      );
                    case 'tenant':
                      return (
                        <th key="tenant" style={{ width: 'auto', minWidth: 180 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Tenant" order={colOrder} onClick={() => handleToggleSort('tenant')} />
                        </th>
                      );
                    case 'receiptDate':
                      return (
                        <th key="receiptDate" style={{ width: 118 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Date" order={colOrder} onClick={() => handleToggleSort('receiptDate')} kind="date" />
                        </th>
                      );
                    case 'method':
                      return (
                        <th key="method" style={{ width: 130 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Method" order={colOrder} onClick={() => handleToggleSort('method')} />
                        </th>
                      );
                    case 'amount':
                      return (
                        <th key="amount" className="text-right" style={{ width: 140 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Amount" order={colOrder} onClick={() => handleToggleSort('amount')} kind="number" align="right" />
                        </th>
                      );
                    case 'reference':
                      return (
                        <th key="reference" style={{ width: 150 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Reference" order={colOrder} onClick={() => handleToggleSort('reference')} />
                        </th>
                      );
                    case 'status':
                      return (
                        <th key="status" style={{ width: 110 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Status" order={colOrder} onClick={() => handleToggleSort('status')} />
                        </th>
                      );
                    case 'invoices':
                      return (
                        <th key="invoices" className="text-center" style={{ width: 72 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Inv." order={colOrder} onClick={() => handleToggleSort('invoices')} kind="number" />
                        </th>
                      );
                    default:
                      return null;
                  }
                })}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length} rows={6} />
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length}>
                    <div className="ar-empty">
                      {isFetching ? 'Loading receipts…' : 'No receipts found.'}
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map(r => (
                  <tr key={r.id}>
                    {visibleCols.map((colKey) => {
                      switch (colKey) {
                        case 'receiptNumber':
                          return (
                            <td key="receiptNumber">
                              <span
                                className="user-name-link"
                                role="button"
                                tabIndex={0}
                                onClick={() => setSelectedId(r.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setSelectedId(r.id);
                                  }
                                }}
                              >
                                {r.receiptNumber}
                              </span>
                            </td>
                          );
                        case 'tenant':
                          return <td key="tenant"><div className="cell-primary">{getTenantName(r)}</div></td>;
                        case 'receiptDate':
                          return (
                            <td key="receiptDate">
                              <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                                {format(new Date(r.receiptDate), 'MMM d, yyyy')}
                              </div>
                            </td>
                          );
                        case 'method':
                          return (
                            <td key="method">
                              <span className="pay-method">{formatPaymentMethod(r.paymentMethod)}</span>
                            </td>
                          );
                        case 'amount':
                          return (
                            <td key="amount" className="text-right">
                              <span className="cell-amount">{formatAmount(r.amount)}</span>
                            </td>
                          );
                        case 'reference':
                          return (
                            <td key="reference">
                              {r.paymentReference ? (
                                <span className="cell-mono">{r.paymentReference}</span>
                              ) : (
                                <span style={{ color: 'var(--text-tertiary)' }}>—</span>
                              )}
                            </td>
                          );
                        case 'status':
                          return (
                            <td key="status">
                              <span className={`ar-status ar-status--${r.status}`}>{r.status}</span>
                            </td>
                          );
                        case 'invoices':
                          return (
                            <td key="invoices" className="text-center" style={{ color: 'var(--text-secondary)' }}>
                              {r._count?.allocations || 0}
                            </td>
                          );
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

        {totalCount > 25 && (
          <div className="ar-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, totalCount)} of {totalCount}</span>
            </div>
            <div className="page-btns">
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} title="Previous page">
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

      {/* Create Modal */}
      {showCreate && <CreateReceiptModal onClose={() => setShowCreate(false)} />}

      {/* Tenant Payment Slips Review Modal */}
      {showSlips && <AdminPaymentSlipsModal onClose={() => setShowSlips(false)} />}

      {/* Detail Drawer */}
      {selectedId && <ReceiptDetailDrawer receiptId={selectedId} onClose={() => setSelectedId(null)} />}
    </div>
  );
}
