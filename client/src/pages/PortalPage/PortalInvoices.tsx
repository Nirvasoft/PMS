import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  useGetPortalDashboardQuery,
  useGetPortalInvoicesQuery,
  useLazyGetPortalInvoicePdfQuery,
  useGetPortalPaymentHistoryQuery,
  useGetPortalPaymentProofsQuery,
} from '../../store/api/portalApi';
import PaymentSlipUploadModal from './PaymentSlipUploadModal';
import { useSelectedPortalUnitId } from '../../utils/portalActiveUnit';
import { TableSkeletonRows } from '../../components/common/SkeletonLoaders';
import { SearchInput } from '../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../components/common/AddFilterBar';
import {
  SortHeaderButton,
  cycleSortState,
  getAriaSort,
  type SortState,
} from '../../components/common/SortHeaderButton';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import {
  Receipt,
  Download,
  Upload,
  Eye,
  Loader2,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import '../admin/BillingPage/BillingPage.css';

const INVOICE_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'issued,sent,partially_paid', label: 'Outstanding' },
      { value: 'overdue', label: 'Overdue' },
      { value: 'paid', label: 'Paid' },
    ],
  },
];

type PortalInvoiceSortField =
  | 'invoiceNumber'
  | 'invoiceDate'
  | 'total'
  | 'paid'
  | 'status'
  | 'dueDate';

const PAGE_SIZE = 25;

function formatNum(amount: number): string {
  return Number(amount || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatWithCurrency(currency: string, amount: number): string {
  return `${currency || 'MMK'} ${formatNum(amount)}`;
}

export default function PortalInvoices() {
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<'invoices' | 'payments' | 'slips'>('invoices');
  const [selectedInvoice, setSelectedInvoice] = useState<Record<string, any> | null>(null);
  const [uploadSlipInvoice, setUploadSlipInvoice] = useState<Record<string, any> | null>(null);
  const [sortState, setSortState] = useState<SortState<PortalInvoiceSortField> | null>({
    field: 'invoiceDate',
    order: 'desc',
  });

  const selectedUnitId = useSelectedPortalUnitId();
  const { data: dashboard } = useGetPortalDashboardQuery(selectedUnitId ? { unitId: selectedUnitId } : undefined);
  const showOnlinePayment = dashboard?.branding?.showOnlinePayment !== false;
  const { data: invoiceData, isFetching: fetchingInvoices } = useGetPortalInvoicesQuery({
    status: statusFilter || undefined,
    page,
    limit: PAGE_SIZE,
    unitId: selectedUnitId,
  });

  const { data: payments, isFetching: fetchingPayments } = useGetPortalPaymentHistoryQuery(undefined, {
    skip: tab !== 'payments',
  });
  const { data: paymentProofs = [], isFetching: fetchingProofs } = useGetPortalPaymentProofsQuery();

  const [fetchInvoicePdf] = useLazyGetPortalInvoicePdfQuery();
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const handleToggleSort = (field: PortalInvoiceSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const invoices = useMemo(() => {
    const raw = [...((invoiceData?.data ?? []) as Array<Record<string, any>>)];
    const q = search.trim().toLowerCase();
    const filtered = q
      ? raw.filter((inv) => {
          const hay = `${inv.invoiceNumber || ''} ${inv.description || ''} ${inv.status || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : raw;

    if (!sortState) return filtered;
    const dir = sortState.order === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      switch (sortState.field) {
        case 'invoiceNumber':
          return String(a.invoiceNumber || '').localeCompare(String(b.invoiceNumber || '')) * dir;
        case 'invoiceDate':
          return (new Date(a.invoiceDate || 0).getTime() - new Date(b.invoiceDate || 0).getTime()) * dir;
        case 'dueDate':
          return (new Date(a.dueDate || 0).getTime() - new Date(b.dueDate || 0).getTime()) * dir;
        case 'total':
          return (Number(a.totalAmount || 0) - Number(b.totalAmount || 0)) * dir;
        case 'paid':
          return (Number(a.paidAmount || 0) - Number(b.paidAmount || 0)) * dir;
        case 'status':
          return String(a.status || '').localeCompare(String(b.status || '')) * dir;
        default:
          return 0;
      }
    });
    return filtered;
  }, [invoiceData?.data, search, sortState]);

  const filteredPayments = useMemo(() => {
    const raw = payments ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((p) => {
      const allocText = (p.allocations ?? []).map((a) => a.invoiceNumber || '').join(' ');
      const hay = `${p.receiptNumber || ''} ${p.paymentMethod || ''} ${allocText}`.toLowerCase();
      return hay.includes(q);
    });
  }, [payments, search]);

  const totalCount = invoiceData?.meta?.total ?? invoices.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const startItem = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endItem = Math.min(page * PAGE_SIZE, totalCount);

  const handleDownloadPdf = async (invoiceId: string, invoiceNumber?: string) => {
    setDownloadingId(invoiceId);
    try {
      const blobUrl = await fetchInvoicePdf(invoiceId, false).unwrap();
      if (!blobUrl) throw new Error('No PDF returned');
      const safeName = `${(invoiceNumber || 'invoice').replace(/[^a-zA-Z0-9-_]/g, '_')}.pdf`;
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = safeName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (blobUrl.startsWith('blob:')) {
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      }
    } catch {
      toast.error('Failed to download invoice PDF');
    } finally {
      setDownloadingId(null);
    }
  };

  const detailTotals = useMemo(() => {
    if (!selectedInvoice) return null;
    const total = Number(selectedInvoice.totalAmount || 0);
    const paid = Number(selectedInvoice.paidAmount || 0);
    const rawBalance =
      selectedInvoice.outstandingAmount !== undefined && selectedInvoice.outstandingAmount !== null
        ? Number(selectedInvoice.outstandingAmount)
        : Math.max(0, total - paid);
    const balance = Math.round(rawBalance * 100) / 100;
    return { total, paid, balance };
  }, [selectedInvoice]);

  return (
    <div className="billing-page">
      {/* Header — exact PMS InvoiceListPage */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Receipt size={22} />
          </div>
          <div>
            <h1>{tab === 'invoices' ? 'Invoices' : 'Payment History'}</h1>
            <p>
              {tab === 'invoices' ? `${totalCount} total` : `${filteredPayments.length} total`}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/portal')}
          >
            Close
          </button>
        </div>
      </div>

      {/* #5 Clean Segmented Control Tab Bar (Invoices | Payment History | Payment Slips) */}
      <div className="portal-segmented-tabs portal-segmented-tabs--3" role="tablist" aria-label="Billing sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'invoices'}
          className={`portal-seg-tab${tab === 'invoices' ? ' active' : ''}`}
          onClick={() => {
            setTab('invoices');
            setSearch('');
          }}
        >
          Invoices
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'payments'}
          className={`portal-seg-tab${tab === 'payments' ? ' active' : ''}`}
          onClick={() => {
            setTab('payments');
            setSearch('');
          }}
        >
          Payments
        </button>
        {showOnlinePayment && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'slips'}
            className={`portal-seg-tab${tab === 'slips' ? ' active' : ''}`}
            onClick={() => {
              setTab('slips');
              setSearch('');
            }}
          >
            Payment Slips{paymentProofs.filter((p) => p.status === 'pending').length > 0 ? ` (${paymentProofs.filter((p) => p.status === 'pending').length})` : ''}
          </button>
        )}
      </div>

      {tab === 'invoices' && (
        <>
          {/* Toolbar: Search & Filters */}
          <div className="billing-filters">
            <div className="billing-filters-left">
              <SearchInput
                id="portal-invoices-search"
                value={search}
                onChange={setSearch}
              />
              <AddFilterBar
                fields={INVOICE_FILTER_FIELDS}
                values={{ status: statusFilter }}
                onChange={(key, value) => {
                  if (key === 'status') {
                    setStatusFilter(value);
                    setPage(1);
                  }
                }}
                onClearAll={() => {
                  setStatusFilter('');
                  setPage(1);
                }}
              />
            </div>
          </div>

          {/* #9 1-Tap Horizontal Scrollable Status Filter Pills */}
          <div className="portal-status-pills" role="tablist" aria-label="Filter invoices by status">
            {[
              { value: '', label: 'All' },
              { value: 'overdue', label: 'Overdue' },
              { value: 'issued', label: 'Issued' },
              { value: 'partially_paid', label: 'Partially Paid' },
              { value: 'paid', label: 'Paid' },
            ].map((pill) => (
              <button
                key={pill.value || 'all'}
                type="button"
                role="tab"
                aria-selected={statusFilter === pill.value}
                className={`portal-status-pill${statusFilter === pill.value ? ' active' : ''}`}
                onClick={() => {
                  setStatusFilter(pill.value);
                  setPage(1);
                }}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* Table — clean PMS Invoices table without Description column; click row or Invoice # for Detail */}
          <div className="billing-table-wrap" id="portal-invoice-list">
            <TableScrollWrapper>
              <table className="billing-table portal-mobile-cards">
                <thead>
                  <tr>
                    <th
                      style={{ width: 175 }}
                      aria-sort={getAriaSort(sortState?.field === 'invoiceNumber' ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label="Invoice #"
                        order={sortState?.field === 'invoiceNumber' ? sortState.order : null}
                        onClick={() => handleToggleSort('invoiceNumber')}
                        kind="text"
                        align="left"
                      />
                    </th>
                    <th
                      style={{ width: 140 }}
                      aria-sort={getAriaSort(sortState?.field === 'invoiceDate' ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label="Invoice Date"
                        order={sortState?.field === 'invoiceDate' ? sortState.order : null}
                        onClick={() => handleToggleSort('invoiceDate')}
                        kind="date"
                        align="left"
                      />
                    </th>
                    <th
                      className="text-right"
                      style={{ width: 150 }}
                      aria-sort={getAriaSort(sortState?.field === 'total' ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label="Total"
                        order={sortState?.field === 'total' ? sortState.order : null}
                        onClick={() => handleToggleSort('total')}
                        kind="number"
                        align="right"
                      />
                    </th>
                    <th
                      className="text-right"
                      style={{ width: 140 }}
                      aria-sort={getAriaSort(sortState?.field === 'paid' ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label="Paid"
                        order={sortState?.field === 'paid' ? sortState.order : null}
                        onClick={() => handleToggleSort('paid')}
                        kind="number"
                        align="right"
                      />
                    </th>
                    <th
                      className="text-center"
                      style={{ width: 130 }}
                      aria-sort={getAriaSort(sortState?.field === 'status' ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label="Status"
                        order={sortState?.field === 'status' ? sortState.order : null}
                        onClick={() => handleToggleSort('status')}
                        kind="text"
                        align="center"
                      />
                    </th>
                    <th
                      style={{ width: 140 }}
                      aria-sort={getAriaSort(sortState?.field === 'dueDate' ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label="Due Date"
                        order={sortState?.field === 'dueDate' ? sortState.order : null}
                        onClick={() => handleToggleSort('dueDate')}
                        kind="date"
                        align="left"
                      />
                    </th>
                    <th className="text-right" style={{ width: 96 }}>
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {fetchingInvoices && invoices.length === 0 ? (
                    <TableSkeletonRows columns={7} />
                  ) : invoices.length === 0 ? (
                    <tr>
                      <td colSpan={7}>
                        <div className="billing-empty">No invoices found.</div>
                      </td>
                    </tr>
                  ) : (
                    invoices.map((inv) => {
                      const totalNum = Number(inv.totalAmount || 0);
                      const paidNum = Number(inv.paidAmount || 0);

                      return (
                        <tr
                          key={inv.id}
                          data-status={inv.status || 'issued'}
                          style={{ cursor: 'pointer' }}
                          onClick={() => setSelectedInvoice(inv)}
                        >
                          <td className="pmc-primary">
                            <span
                              className="user-name-link"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedInvoice(inv);
                              }}
                            >
                              {inv.invoiceNumber}
                            </span>
                          </td>
                          <td data-label="Invoice Date">
                            <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                              {inv.invoiceDate ? format(new Date(inv.invoiceDate), 'dd MMM yyyy') : '—'}
                            </div>
                          </td>
                          <td className="text-right" data-label="Total">
                            <span className="cell-amount" title={formatWithCurrency(inv.currency, totalNum)}>
                              {formatNum(totalNum)}
                            </span>
                          </td>
                          <td className="text-right" data-label="Paid">
                            <span
                              className={`cell-amount ${paidNum > 0 ? (paidNum >= totalNum ? 'paid' : '') : 'zero'}`}
                              title={formatWithCurrency(inv.currency, paidNum)}
                            >
                              {formatNum(paidNum)}
                            </span>
                          </td>
                          <td className="text-center pmc-status">
                            <span className={`inv-status inv-status--${inv.status}`}>
                              {(inv.status || '').replace('_', ' ')}
                            </span>
                          </td>
                          <td data-label="Due Date">
                            <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                              {inv.dueDate ? format(new Date(inv.dueDate), 'dd MMM yyyy') : '—'}
                            </div>
                          </td>
                          <td className="text-right pmc-actions" onClick={(e) => e.stopPropagation()}>
                            <div className="portal-row-actions portal-mobile-action-strip">
                              <button
                                type="button"
                                className="pms-act-btn pms-act-btn--outline portal-mobile-only-act"
                                title="View Invoice"
                                onClick={() => setSelectedInvoice(inv)}
                              >
                                <Eye size={12} />
                                <span>View</span>
                              </button>
                              {showOnlinePayment && inv.status !== 'paid' && Math.max(0, totalNum - paidNum) > 0 && (
                                <button
                                  type="button"
                                  className="pms-act-btn pms-act-btn--accent-soft portal-mobile-only-act"
                                  title="Upload Payment Slip"
                                  onClick={() => setUploadSlipInvoice(inv)}
                                >
                                  <Upload size={12} />
                                  <span>Slip</span>
                                </button>
                              )}
                              <button
                                type="button"
                                className="pms-act-btn pms-act-btn--outline"
                                style={{ height: 28, padding: '0 10px', fontSize: '0.75rem' }}
                                title="Download Invoice PDF"
                                disabled={downloadingId === inv.id}
                                onClick={() => handleDownloadPdf(inv.id, inv.invoiceNumber)}
                              >
                                {downloadingId === inv.id ? (
                                  <Loader2 size={12} className="spin" />
                                ) : (
                                  <Download size={12} />
                                )}
                                <span>PDF</span>
                              </button>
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
            {totalCount > PAGE_SIZE && (
              <div className="billing-pagination">
                <div className="pagination-left">
                  <span className="page-info">
                    {startItem}–{endItem} of {totalCount}
                  </span>
                </div>
                <div className="page-btns">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    title="Previous page"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="page-num-display">
                    Page {page} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    title="Next page"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'payments' && (
        <>
          <div className="billing-filters">
            <div className="billing-filters-left">
              <SearchInput
                id="portal-payments-search"
                value={search}
                onChange={setSearch}
              />
            </div>
          </div>

          <div className="billing-table-wrap" id="portal-payment-list">
            <TableScrollWrapper>
              <table className="billing-table portal-mobile-cards">
                <thead>
                  <tr>
                    <th style={{ width: 165 }}>Receipt #</th>
                    <th style={{ width: 130 }}>Receipt Date</th>
                    <th style={{ width: 140 }}>Method</th>
                    <th>Allocated Invoices</th>
                    <th className="text-right" style={{ width: 150 }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {fetchingPayments && filteredPayments.length === 0 ? (
                    <TableSkeletonRows columns={5} />
                  ) : filteredPayments.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <div className="billing-empty">No payment history found.</div>
                      </td>
                    </tr>
                  ) : (
                    filteredPayments.map((p) => (
                      <tr key={p.id}>
                        <td className="pmc-primary">
                          <span className="user-name-link" style={{ cursor: 'default' }}>
                            {p.receiptNumber}
                          </span>
                        </td>
                        <td data-label="Receipt Date">
                          <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                            {p.receiptDate ? format(new Date(p.receiptDate), 'dd MMM yyyy') : '—'}
                          </div>
                        </td>
                        <td className="pmc-status">
                          <span className="inv-status inv-status--sent" style={{ textTransform: 'capitalize' }}>
                            {(p.paymentMethod || '—').replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td data-label="Allocated Invoices">
                          {p.allocations && p.allocations.length > 0 ? (
                            <div className="portal-alloc-pills">
                              {p.allocations.map((a, i) => (
                                <span key={i} className="portal-alloc-pill">
                                  {a.invoiceNumber}: {formatNum(Number(a.amount || 0))}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className="text-right" data-label="Amount">
                          <span className="cell-amount paid" title={formatWithCurrency(p.currency, Number(p.amount || 0))}>
                            {formatNum(Number(p.amount || 0))}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>
        </>
      )}

      {tab === 'slips' && (
        <div className="billing-table-wrap">
          <TableScrollWrapper>
            <table className="billing-table portal-mobile-cards">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Method</th>
                  <th className="text-right">Amount</th>
                  <th>Reference</th>
                  <th className="text-center">Status</th>
                  <th>Submitted</th>
                  <th className="text-right">Slip</th>
                </tr>
              </thead>
              <tbody>
                {fetchingProofs ? (
                  <TableSkeletonRows columns={7} rows={4} />
                ) : paymentProofs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="billing-empty">
                      No payment slips uploaded yet. Open any unpaid invoice to upload a KBZPay, WavePay, or Bank Transfer receipt.
                    </td>
                  </tr>
                ) : (
                  paymentProofs.map((proof) => (
                    <tr key={proof.id}>
                      <td className="pmc-primary">{proof.invoiceNumber || 'Invoice'}</td>
                      <td data-label="Method" style={{ textTransform: 'uppercase', fontWeight: 600 }}>
                        {proof.paymentMethod.replace('_', ' ')}
                      </td>
                      <td className="text-right" data-label="Amount">
                        {formatWithCurrency(proof.currency || 'MMK', proof.amount)}
                      </td>
                      <td data-label="Reference">{proof.referenceNo || '—'}</td>
                      <td className="text-center pmc-status">
                        <span
                          className={`inv-status inv-status--${
                            proof.status === 'approved'
                              ? 'paid'
                              : proof.status === 'rejected'
                                ? 'overdue'
                                : 'partially_paid'
                          }`}
                        >
                          {proof.status}
                        </span>
                      </td>
                      <td data-label="Submitted">
                        {proof.createdAt ? format(new Date(proof.createdAt), 'dd MMM yyyy') : '—'}
                      </td>
                      <td className="text-right pmc-actions">
                        <a
                          href={proof.slipUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="pms-act-btn pms-act-btn--accent-soft"
                        >
                          View Slip
                        </a>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableScrollWrapper>
        </div>
      )}

      {/* Invoice Detail Modal — PMS Standard Design */}
      {selectedInvoice && detailTotals && (
        <div className="portal-inv-overlay" onClick={() => setSelectedInvoice(null)}>
          <div
            className="portal-inv-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="portal-inv-modal-title"
          >
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Receipt size={18} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="portal-inv-modal-title-row">
                    <h2 id="portal-inv-modal-title">{selectedInvoice.invoiceNumber}</h2>
                    <span className={`inv-status inv-status--${selectedInvoice.status}`}>
                      {(selectedInvoice.status || '').replace('_', ' ')}
                    </span>
                  </div>
                  <p className="portal-inv-modal-sub">Invoice Details</p>
                </div>
              </div>
              <button
                type="button"
                className="portal-inv-modal-close"
                onClick={() => setSelectedInvoice(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="portal-inv-modal-body">
              {/* #10 Invoice Status Timeline & Payment Progress Bar */}
              {(() => {
                const st = String(selectedInvoice.status || '').toLowerCase();
                const stepIdx = st === 'paid' ? 2 : st === 'partially_paid' ? 1 : 0;
                const paidPct =
                  detailTotals.total > 0
                    ? Math.min(100, Math.round((detailTotals.paid / detailTotals.total) * 100))
                    : 0;
                const steps = ['Issued', 'Partial', 'Paid'];
                return (
                  <div className="portal-stepper-card">
                    <div className="portal-stepper">
                      {steps.map((label, idx) => (
                        <div
                          key={label}
                          className={`portal-step${idx <= stepIdx ? ' is-done' : ''}${idx === stepIdx ? ' is-current' : ''}`}
                        >
                          <span className="portal-step-dot">{idx + 1}</span>
                          <span className="portal-step-label">{label}</span>
                        </div>
                      ))}
                    </div>
                    <div className="portal-paybar-wrap">
                      <div className="portal-paybar-head">
                        <span>Payment Progress</span>
                        <strong>{paidPct}% Paid</strong>
                      </div>
                      <div className="portal-paybar-track">
                        <div className="portal-paybar-fill" style={{ width: `${paidPct}%` }} />
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="portal-inv-meta-grid">
                <div className="portal-inv-meta-cell">
                  <span className="portal-inv-meta-label">Invoice Date</span>
                  <span className="portal-inv-meta-val">
                    {selectedInvoice.invoiceDate ? format(new Date(selectedInvoice.invoiceDate), 'dd MMM yyyy') : '—'}
                  </span>
                </div>
                <div className="portal-inv-meta-cell">
                  <span className="portal-inv-meta-label">Due Date</span>
                  <span className="portal-inv-meta-val">
                    {selectedInvoice.dueDate ? format(new Date(selectedInvoice.dueDate), 'dd MMM yyyy') : '—'}
                  </span>
                </div>
                <div className="portal-inv-meta-cell">
                  <span className="portal-inv-meta-label">Currency</span>
                  <span className="portal-inv-meta-val">{selectedInvoice.currency || 'MMK'}</span>
                </div>
              </div>

              {selectedInvoice.description && (
                <div className="portal-inv-desc-box">{selectedInvoice.description}</div>
              )}

              {Array.isArray(selectedInvoice.lines) && selectedInvoice.lines.length > 0 && (
                <div className="portal-inv-items-card">
                  <table className="portal-inv-items-table">
                    <thead>
                      <tr>
                        <th>Item Description</th>
                        <th style={{ width: 150, textAlign: 'right' }}>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedInvoice.lines.map((l: any, idx: number) => (
                        <tr key={idx}>
                          <td>{l.description || 'Charge'}</td>
                          <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                            {formatNum(Number(l.amount || 0))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="portal-inv-summary-box">
                <div className="portal-inv-summary-row">
                  <span className="portal-kv-label">Total</span>
                  <span className="portal-kv-val">
                    {formatWithCurrency(selectedInvoice.currency, detailTotals.total)}
                  </span>
                </div>
                <div className="portal-inv-summary-row">
                  <span className="portal-kv-label">Paid</span>
                  <span className="portal-kv-val is-accent">
                    {formatWithCurrency(selectedInvoice.currency, detailTotals.paid)}
                  </span>
                </div>
                <div className="portal-inv-summary-row is-total">
                  <span style={{ color: 'var(--text-primary)' }}>Balance Due</span>
                  <span
                    style={{
                      fontVariantNumeric: 'tabular-nums',
                      color: detailTotals.balance > 0 ? 'var(--error, #f87171)' : 'var(--accent, #34d399)',
                    }}
                  >
                    {formatWithCurrency(selectedInvoice.currency, detailTotals.balance)}
                  </span>
                </div>
              </div>
            </div>

            <div className="portal-inv-modal-foot">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--outline"
                onClick={() => setSelectedInvoice(null)}
              >
                Close
              </button>
              {showOnlinePayment && detailTotals.balance > 0 && selectedInvoice.status !== 'paid' && (
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--accent-soft"
                  onClick={() => {
                    const inv = selectedInvoice;
                    setSelectedInvoice(null);
                    setUploadSlipInvoice(inv);
                  }}
                >
                  <Upload size={13} />
                  <span>Upload Slip</span>
                </button>
              )}
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                disabled={downloadingId === selectedInvoice.id}
                onClick={() => handleDownloadPdf(selectedInvoice.id, selectedInvoice.invoiceNumber)}
              >
                {downloadingId === selectedInvoice.id ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
                <span>Download PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* #2 Payment Slip Upload Modal */}
      {uploadSlipInvoice && (
        <PaymentSlipUploadModal
          invoice={{
            id: uploadSlipInvoice.id,
            invoiceNumber: uploadSlipInvoice.invoiceNumber,
            currency: uploadSlipInvoice.currency,
          }}
          defaultAmount={
            Math.round(
              (uploadSlipInvoice.outstandingAmount !== undefined && uploadSlipInvoice.outstandingAmount !== null
                ? Number(uploadSlipInvoice.outstandingAmount)
                : Math.max(0, Number(uploadSlipInvoice.totalAmount || 0) - Number(uploadSlipInvoice.paidAmount || 0))) *
                100,
            ) / 100
          }
          onClose={() => setUploadSlipInvoice(null)}
        />
      )}
    </div>
  );
}
