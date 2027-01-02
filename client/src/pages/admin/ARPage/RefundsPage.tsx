import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetRefundsQuery, useCreateRefundMutation,
  useApproveRefundMutation, useRejectRefundMutation, useMarkRefundPaidMutation,
} from '../../../store/api/arApi';
import { useGetCurrencyRatesQuery } from '../../../store/api/billingApi';
import TenantComboBox from '../../../components/TenantComboBox';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  Check,
  XCircle,
  Banknote,
  Shield,
  AlertTriangle,
  Landmark,
} from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import './ARPage.css';

const formatCurrency = (amount: string | number, _currency?: string) =>
  (Number(amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type ActionType = 'approve' | 'reject' | 'mark_paid';
type RefundColKey = 'tenant' | 'refundType' | 'amount' | 'reason' | 'status' | 'createdAt';

const REFUND_COLUMNS: TableColumnDef[] = [
  { key: 'tenant', label: 'Tenant', required: true },
  { key: 'refundType', label: 'Type' },
  { key: 'amount', label: 'Amount' },
  { key: 'reason', label: 'Reason' },
  { key: 'status', label: 'Status' },
  { key: 'createdAt', label: 'Created' },
];

const REFUND_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'pending', label: 'Pending' },
      { value: 'approved', label: 'Approved' },
      { value: 'rejected', label: 'Rejected' },
      { value: 'paid', label: 'Paid' },
    ],
  },
];

export default function RefundsPage() {
  const navigate = useNavigate();
  const tableSettings = useTableSettings('ar.refunds', REFUND_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as RefundColKey[];
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [sortState, setSortState] = useState<SortState<RefundColKey> | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [actionModal, setActionModal] = useState<{ type: ActionType; refund: any } | null>(null);

  const { data, isLoading, isFetching } = useGetRefundsQuery({ status: status || undefined, page, limit: pageSize });
  const refunds = data?.data || [];
  const meta = data?.meta;

  const getTenantName = (r: any) => {
    if (!r.tenant) return '—';
    if (r.tenant.tenantType && r.tenant.tenantType !== 'individual') {
      return r.tenant.companyName || '—';
    }
    return r.tenant.lastName || r.tenant.firstName || '—';
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? refunds.filter(r =>
          (r.tenant?.firstName || '').toLowerCase().includes(q) ||
          (r.tenant?.lastName || '').toLowerCase().includes(q) ||
          (r.tenant?.companyName || '').toLowerCase().includes(q) ||
          r.reason.toLowerCase().includes(q))
      : refunds;
    if (!sortState) return list;
    const mult = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortState.field) {
        case 'tenant':
          return getTenantName(a).localeCompare(getTenantName(b), undefined, { sensitivity: 'base' }) * mult;
        case 'refundType':
          return (a.refundType || '').localeCompare(b.refundType || '', undefined, { sensitivity: 'base' }) * mult;
        case 'amount':
          return (Number(a.amount) - Number(b.amount)) * mult;
        case 'reason':
          return (a.reason || '').localeCompare(b.reason || '', undefined, { sensitivity: 'base' }) * mult;
        case 'status':
          return a.status.localeCompare(b.status, undefined, { sensitivity: 'base' }) * mult;
        case 'createdAt':
          return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * mult;
        default:
          return 0;
      }
    });
  }, [refunds, search, sortState]);

  const handleToggleSort = (field: RefundColKey) => {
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
            <RotateCcw size={22} />
          </div>
          <div>
            <h1>Refund Requests</h1>
            <p>
              {meta ? `${search ? filtered.length : meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="ar-refunds.write">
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
          fields={REFUND_FILTER_FIELDS}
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
                    case 'tenant':
                      return (
                        <th key="tenant" style={{ width: 180 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Tenant" order={colOrder} onClick={() => handleToggleSort('tenant')} />
                        </th>
                      );
                    case 'refundType':
                      return (
                        <th key="refundType" style={{ width: 115 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Type" order={colOrder} onClick={() => handleToggleSort('refundType')} />
                        </th>
                      );
                    case 'amount':
                      return (
                        <th key="amount" className="text-right" style={{ width: 130 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Amount" order={colOrder} onClick={() => handleToggleSort('amount')} kind="number" align="right" />
                        </th>
                      );
                    case 'reason':
                      return (
                        <th key="reason" style={{ width: 'auto', minWidth: 200 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Reason" order={colOrder} onClick={() => handleToggleSort('reason')} />
                        </th>
                      );
                    case 'status':
                      return (
                        <th key="status" style={{ width: 105 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Status" order={colOrder} onClick={() => handleToggleSort('status')} />
                        </th>
                      );
                    case 'createdAt':
                      return (
                        <th key="createdAt" style={{ width: 115 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Created" order={colOrder} onClick={() => handleToggleSort('createdAt')} kind="date" />
                        </th>
                      );
                    default:
                      return null;
                  }
                })}
                <th className="text-center" style={{ width: 120 }} />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} rows={6} />
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1}>
                    <div className="ar-empty">{isFetching ? 'Loading…' : 'No refund requests found.'}</div>
                  </td>
                </tr>
              ) : (
                filtered.map(r => (
                  <tr key={r.id}>
                    {visibleCols.map((colKey) => {
                      switch (colKey) {
                        case 'tenant':
                          return <td key="tenant"><span className="cell-primary">{getTenantName(r)}</span></td>;
                        case 'refundType':
                          return (
                            <td key="refundType">
                              <span className={`refund-type refund-type--${r.refundType}`}>{r.refundType}</span>
                            </td>
                          );
                        case 'amount':
                          return (
                            <td key="amount" className="text-right">
                              <span className="cell-amount">{formatCurrency(r.amount, r.currency)}</span>
                            </td>
                          );
                        case 'reason':
                          return (
                            <td key="reason">
                              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {r.reason}
                              </div>
                            </td>
                          );
                        case 'status':
                          return (
                            <td key="status">
                              <span className={`ar-status ar-status--${r.status}`}>{r.status}</span>
                            </td>
                          );
                        case 'createdAt':
                          return (
                            <td key="createdAt">
                              <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                                {format(new Date(r.createdAt), 'MMM d, yyyy')}
                              </div>
                            </td>
                          );
                        default:
                          return null;
                      }
                    })}
                    <td className="text-center">
                      <div style={{ display: 'inline-flex', gap: 4, justifyContent: 'center' }}>
                        <PermissionGuard permission="ar-refunds.write">
                          {r.status === 'pending' && (
                            <>
                              <button className="action-btn" title="Approve" onClick={() => setActionModal({ type: 'approve', refund: r })}>
                                <Check size={14} />
                              </button>
                              <button className="action-btn danger" title="Reject" onClick={() => setActionModal({ type: 'reject', refund: r })}>
                                <XCircle size={14} />
                              </button>
                            </>
                          )}
                          {r.status === 'approved' && (
                            <button className="action-btn" title="Mark Paid" onClick={() => setActionModal({ type: 'mark_paid', refund: r })}>
                              <Banknote size={14} />
                            </button>
                          )}
                        </PermissionGuard>
                        {(r.status === 'rejected' || r.status === 'paid') && (
                          <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                            {r.status === 'paid' ? r.paymentReference || '—' : r.rejectionReason || '—'}
                          </span>
                        )}
                      </div>
                    </td>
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
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} title="Previous page"><ChevronLeft size={15} /></button>
              <span className="page-num-display">
                Page {page} of {Math.max(totalPages, 1)}
              </span>
              <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} title="Next page"><ChevronRight size={15} /></button>
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      {showCreate && <CreateRefundModal onClose={() => setShowCreate(false)} />}
      {actionModal && (
        <RefundActionModal
          type={actionModal.type}
          refund={actionModal.refund}
          onClose={() => setActionModal(null)}
          getTenantName={getTenantName}
        />
      )}
    </div>
  );
}

// ═══════ Refund Action Modal (Approve / Reject / Mark Paid) ═══════

function RefundActionModal({
  type, refund, onClose, getTenantName,
}: {
  type: ActionType; refund: any; onClose: () => void;
  getTenantName: (r: any) => string;
}) {
  const [notes, setNotes] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [approveRefund, { isLoading: approving }] = useApproveRefundMutation();
  const [rejectRefund, { isLoading: rejecting }] = useRejectRefundMutation();
  const [markPaid, { isLoading: marking }] = useMarkRefundPaidMutation();

  const isLoading = approving || rejecting || marking;

  const config = {
    approve: {
      title: 'Approve Refund',
      icon: <Shield size={18} />,
      iconBg: 'rgba(16,185,129,0.12)',
      iconColor: '#34d399',
      confirmLabel: 'Approve Refund',
      confirmClass: 'btn-success',
      description: 'This will approve the refund request. The refund can then be marked as paid.',
      notesLabel: 'Approval Notes (optional)',
      notesPlaceholder: 'Add any notes for this approval…',
    },
    reject: {
      title: 'Reject Refund',
      icon: <AlertTriangle size={18} />,
      iconBg: 'rgba(239,68,68,0.12)',
      iconColor: '#f87171',
      confirmLabel: 'Reject Refund',
      confirmClass: 'btn-danger',
      description: 'This will reject the refund request. Please provide a reason.',
      notesLabel: 'Rejection Reason',
      notesPlaceholder: 'Enter the reason for rejecting this refund…',
    },
    mark_paid: {
      title: 'Mark Refund as Paid',
      icon: <Banknote size={18} />,
      iconBg: 'rgba(99,102,241,0.12)',
      iconColor: '#818cf8',
      confirmLabel: 'Mark as Paid',
      confirmClass: 'btn-primary',
      description: 'Confirm that this refund has been paid out.',
      notesLabel: 'Payment Reference',
      notesPlaceholder: 'e.g. CHK-2025-001, TRF-12345',
    },
  }[type];

  const handleSubmit = async () => {
    setHasAttemptedSubmit(true);
    try {
      if (type === 'approve') {
        await approveRefund(refund.id).unwrap();
        toast.success('Refund approved successfully');
      } else if (type === 'reject') {
        if (!notes.trim()) { toast.error('Please provide a rejection reason'); return; }
        await rejectRefund({ id: refund.id, reason: notes.trim() }).unwrap();
        toast.success('Refund rejected');
      } else {
        if (!paymentRef.trim()) { toast.error('Please provide a payment reference'); return; }
        await markPaid({ id: refund.id, paymentReference: paymentRef.trim() }).unwrap();
        toast.success('Refund marked as paid');
      }
      onClose();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Action failed');
    }
  };

  return (
    <div className="ar-modal-backdrop">
      <div className="ar-modal" style={{ maxWidth: 480 }}>
        <h2>
          <span className="modal-icon" style={{ background: config.iconBg, color: config.iconColor }}>
            {config.icon}
          </span>
          {config.title}
          <button className="btn-icon" onClick={onClose} style={{ marginLeft: 'auto' }}><X size={18} /></button>
        </h2>

        {/* Refund Summary */}
        <div style={{
          background: 'rgba(255,255,255,0.03)', borderRadius: 12,
          border: '1px solid rgba(255,255,255,0.06)', padding: '14px 16px',
          marginBottom: 16, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12,
        }}>
          <div>
            <div style={{ fontSize: 10, textTransform: 'uppercase', color: 'var(--text-tertiary)', fontWeight: 600, letterSpacing: 0.5, marginBottom: 2 }}>Tenant</div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{getTenantName(refund)}</div>
          </div>
          <div>
            <div style={{ fontSize: 10, textTransform: 'uppercase', color: 'var(--text-tertiary)', fontWeight: 600, letterSpacing: 0.5, marginBottom: 2 }}>Amount</div>
            <div style={{ fontSize: 15, fontWeight: 800, color: '#818cf8' }}>{formatCurrency(refund.amount, refund.currency)}</div>
          </div>
          <div>
            <div style={{ fontSize: 10, textTransform: 'uppercase', color: 'var(--text-tertiary)', fontWeight: 600, letterSpacing: 0.5, marginBottom: 2 }}>Type</div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{refund.refundType}</div>
          </div>
          <div>
            <div style={{ fontSize: 10, textTransform: 'uppercase', color: 'var(--text-tertiary)', fontWeight: 600, letterSpacing: 0.5, marginBottom: 2 }}>Reason</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.4 }}>{refund.reason}</div>
          </div>
        </div>

        {/* Description */}
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.5 }}>
          {config.description}
        </p>

        {/* Input fields */}
        <div className="ar-form-grid cols-1">
          {type === 'mark_paid' ? (
            <div className="ar-field">
              <label>{config.notesLabel} <span className="req">*</span></label>
              <input
                type="text"
                placeholder={config.notesPlaceholder}
                value={paymentRef}
                onChange={e => setPaymentRef(e.target.value)}
                className={hasAttemptedSubmit && !paymentRef.trim() ? 'ar-input-error' : ''}
                autoFocus
              />
              {hasAttemptedSubmit && !paymentRef.trim() && (
                <span className="ar-error-text">Payment reference is required</span>
              )}
            </div>
          ) : (
            <div className="ar-field">
              <label>{config.notesLabel}{type === 'reject' && <span className="req"> *</span>}</label>
              <textarea
                placeholder={config.notesPlaceholder}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={3}
                className={type === 'reject' && hasAttemptedSubmit && !notes.trim() ? 'ar-input-error' : ''}
                autoFocus={type === 'reject'}
              />
              {type === 'reject' && hasAttemptedSubmit && !notes.trim() && (
                <span className="ar-error-text">Rejection reason is required</span>
              )}
            </div>
          )}
        </div>

        <div className="ar-modal-actions">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className={`btn ${config.confirmClass}`} onClick={handleSubmit} disabled={isLoading}
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {config.icon} {isLoading ? 'Processing…' : config.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ═══════ Inline Create Refund Modal ═══════

function CreateRefundModal({ onClose }: { onClose: () => void }) {
  const propertyId = useSelectedPropertyFilter();
  const { data: currencyRatesResp } = useGetCurrencyRatesQuery(
    propertyId ? { propertyId } : undefined,
  );
  const currencyRates = currencyRatesResp?.data ?? [];
  const baseCurrency = useMemo(
    () => currencyRates.find((r) => r.isBaseCurrency)?.currency || 'MMK',
    [currencyRates],
  );
  const currencyOptions = useMemo(() => {
    const codes = new Set<string>();
    if (baseCurrency) codes.add(baseCurrency);
    for (const r of currencyRates) {
      if (r.currency) codes.add(r.currency);
    }
    if (codes.size === 0) {
      ['MMK', 'USD', 'SGD'].forEach((c) => codes.add(c));
    }
    return Array.from(codes);
  }, [currencyRates, baseCurrency]);

  const [tenantId, setTenantId] = useState('');
  const [tenantLabel, setTenantLabel] = useState('');
  const [refundType, setRefundType] = useState('overpayment');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<string>('');
  const [reason, setReason] = useState('');
  const [showBankDetails, setShowBankDetails] = useState(false);
  const [bankName, setBankName] = useState('');
  const [bankAccountNo, setBankAccountNo] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const [createRefund, { isLoading }] = useCreateRefundMutation();

  const effectiveCurrency = currency || baseCurrency;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, isLoading]);

  const amtNum = parseFloat(amount);
  const isTenantInvalid = !tenantId;
  const isAmountInvalid = !amount.trim() || isNaN(amtNum) || amtNum <= 0;
  const isReasonInvalid = !reason.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    if (isTenantInvalid || isAmountInvalid || isReasonInvalid) {
      toast.error('Please fill required fields');
      return;
    }
    try {
      await createRefund({
        tenantId,
        refundType,
        amount: amtNum,
        currency: effectiveCurrency,
        reason: reason.trim(),
        bankName: bankName.trim() || undefined,
        bankAccountNo: bankAccountNo.trim() || undefined,
        bankAccountName: bankAccountName.trim() || undefined,
      }).unwrap();
      toast.success('Refund request created');
      onClose();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to create refund request');
    }
  };

  return (
    <div
      className="ud-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="New Refund Request"
      onClick={() => !isLoading && onClose()}
    >
      <div className="ud-modal-box ar-create-refund-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <h2>New Refund Request</h2>
          <button
            type="button"
            className="ud-modal-close"
            onClick={() => !isLoading && onClose()}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="ud-modal-body ar-rf-body">
            <div className="ar-rf-section-title">Refund Details</div>

            <div className="ar-rf-grid">
              <div className="ar-field ar-rf-span-2">
                <label htmlFor="refund-tenant">
                  Tenant <span className="req">*</span>
                </label>
                <TenantComboBox
                  id="refund-tenant"
                  value={tenantId}
                  selectedLabel={tenantLabel}
                  propertyId={propertyId || undefined}
                  invalid={hasAttemptedSubmit && isTenantInvalid}
                  onChange={(id, label) => { setTenantId(id); setTenantLabel(label); }}
                />
                {hasAttemptedSubmit && isTenantInvalid && (
                  <span className="ar-error-text">Tenant is required</span>
                )}
              </div>

              <div className="ar-field">
                <label htmlFor="refund-type">
                  Refund Type <span className="req">*</span>
                </label>
                <select id="refund-type" value={refundType} onChange={(e) => setRefundType(e.target.value)}>
                  <option value="overpayment">Overpayment</option>
                  <option value="deposit">Security Deposit</option>
                  <option value="adjustment">Adjustment</option>
                </select>
              </div>

              <div className="ar-field">
                <label htmlFor="refund-currency">Currency</label>
                <select
                  id="refund-currency"
                  value={effectiveCurrency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  {currencyOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}{c === baseCurrency ? ' (Base)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ar-field ar-rf-span-2">
                <label htmlFor="refund-amount">
                  Refund Amount <span className="req">*</span>
                </label>
                <div className={`ar-rf-amount-wrap${hasAttemptedSubmit && isAmountInvalid ? ' has-error' : ''}`}>
                  <span className="ar-rf-amount-cur">{effectiveCurrency}</span>
                  <input
                    id="refund-amount"
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                {hasAttemptedSubmit && isAmountInvalid && (
                  <span className="ar-error-text">Valid amount is required</span>
                )}
              </div>

              <div className="ar-field ar-rf-span-2">
                <div className="ar-rf-label-row">
                  <label htmlFor="refund-reason">
                    Reason <span className="req">*</span>
                  </label>
                  <span className="ar-rf-char-count">{reason.length}/500</span>
                </div>
                <textarea
                  id="refund-reason"
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Describe the reason for this refund request…"
                  className={hasAttemptedSubmit && isReasonInvalid ? 'ar-input-error' : ''}
                />
                {hasAttemptedSubmit && isReasonInvalid && (
                  <span className="ar-error-text">Reason is required</span>
                )}
              </div>
            </div>

            <div className="ar-rf-bank-box">
              <button
                type="button"
                className="ar-rf-bank-toggle"
                onClick={() => setShowBankDetails((v) => !v)}
                aria-expanded={showBankDetails}
              >
                <span className="ar-rf-bank-toggle-left">
                  <Landmark size={14} />
                  <span>Bank Transfer Details</span>
                  <span className="ar-rf-opt-tag">Optional</span>
                </span>
                {showBankDetails ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>

              {showBankDetails && (
                <div className="ar-rf-bank-body">
                  <div className="ar-rf-grid">
                    <div className="ar-field">
                      <label htmlFor="refund-bank-name">Bank Name</label>
                      <input
                        id="refund-bank-name"
                        type="text"
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        placeholder="e.g. KBZ Bank, CB Bank, AYA Bank"
                      />
                    </div>
                    <div className="ar-field">
                      <label htmlFor="refund-bank-no">Account Number</label>
                      <input
                        id="refund-bank-no"
                        type="text"
                        value={bankAccountNo}
                        onChange={(e) => setBankAccountNo(e.target.value)}
                        placeholder="e.g. 001-123456-7"
                      />
                    </div>
                    <div className="ar-field ar-rf-span-2">
                      <label htmlFor="refund-bank-holder">Account Holder Name</label>
                      <input
                        id="refund-bank-holder"
                        type="text"
                        value={bankAccountName}
                        onChange={(e) => setBankAccountName(e.target.value)}
                        placeholder="Recipient account holder name"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="ud-modal-footer">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={onClose}
              disabled={isLoading}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="pms-act-btn pms-act-btn--primary"
              disabled={isLoading}
            >
              {isLoading ? 'Submitting…' : 'Submit Request'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
