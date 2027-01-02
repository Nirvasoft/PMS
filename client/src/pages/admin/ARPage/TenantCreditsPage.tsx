import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetCreditsQuery,
  useCreateCreditMutation, useApplyCreditMutation,
} from '../../../store/api/arApi';
import type { TenantCreditWithTenant } from '../../../store/api/arApi';
import { useGetTenantsQuery } from '../../../store/api/tenantsApi';
import { useGetInvoicesQuery } from '../../../store/api/billingApi';
import {
  Plus,
  Coins, ChevronLeft, ChevronRight, X,
  ArrowRightCircle, Wallet,
  CreditCard, Gift,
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
import { TenantBrowser, tenantToBrowserItem } from '../../../components/common/TenantBrowser';
import '../BillingPage/BillingPage.css';
import './ARPage.css';

const formatCurrency = (amount: string | number, _currency?: string) =>
  (Number(amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type CreditColKey = 'tenant' | 'sourceType' | 'description' | 'amount' | 'usedAmount' | 'balance' | 'createdAt';
const CREDIT_COLUMNS: TableColumnDef[] = [
  { key: 'tenant', label: 'Tenant', required: true },
  { key: 'sourceType', label: 'Type' },
  { key: 'description', label: 'Description' },
  { key: 'amount', label: 'Issued' },
  { key: 'usedAmount', label: 'Used' },
  { key: 'balance', label: 'Balance' },
  { key: 'createdAt', label: 'Date' },
];

const SOURCE_TYPE_MAP: Record<string, { label: string; color: string; bg: string; icon: typeof CreditCard }> = {
  overpayment: { label: 'Overpayment', color: '#2563eb', bg: 'rgba(37,99,235,0.1)', icon: Wallet },
  credit_note: { label: 'Credit Note', color: '#8b5cf6', bg: 'rgba(139,92,246,0.1)', icon: CreditCard },
  adjustment:  { label: 'Adjustment',  color: '#f59e0b', bg: 'rgba(245,158,11,0.1)', icon: Gift },
};

const CREDIT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'sourceType',
    label: 'Type',
    options: [
      { value: 'overpayment', label: 'Overpayment' },
      { value: 'credit_note', label: 'Credit Note' },
      { value: 'adjustment', label: 'Adjustment' },
    ],
  },
];

export default function TenantCreditsPage() {
  const navigate = useNavigate();
  const tableSettings = useTableSettings('ar.credits', CREDIT_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as CreditColKey[];
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [sourceFilter, setSourceFilter] = useState('');
  const [search, setSearch] = useState('');
  const [sortState, setSortState] = useState<SortState<CreditColKey> | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [hasAttemptedCreate, setHasAttemptedCreate] = useState(false);
  const [applyModal, setApplyModal] = useState<TenantCreditWithTenant | null>(null);
  const [hasAttemptedApply, setHasAttemptedApply] = useState(false);

  const { data: creditsData, isLoading, isFetching } = useGetCreditsQuery({
    sourceType: sourceFilter || undefined, page, limit: pageSize,
  });
  const { data: tenantsRes } = useGetTenantsQuery({ page: 1, limit: 5000 });
  const [createCredit, { isLoading: creating }] = useCreateCreditMutation();
  const [applyCredit, { isLoading: applying }] = useApplyCreditMutation();

  const credits = creditsData?.data || [];
  const meta = creditsData?.meta;
  const tenants = tenantsRes?.data || [];

  const filtered = search
    ? credits.filter(c =>
        getTenantName(c).toLowerCase().includes(search.toLowerCase()) ||
        (c.description || '').toLowerCase().includes(search.toLowerCase()))
    : credits;

  // Create form
  const [form, setForm] = useState({
    tenantId: '', amount: '', currency: 'USD',
    sourceType: 'adjustment' as string, description: '',
  });

  // Apply form
  const [applyInvoiceId, setApplyInvoiceId] = useState('');
  const [applyAmount, setApplyAmount] = useState('');

  // Get invoices for the apply modal tenant
  const { data: tenantInvoicesRes } = useGetInvoicesQuery(
    { tenantId: applyModal?.tenant?.id, status: undefined, page: 1, limit: 100 },
    { skip: !applyModal },
  );
  const outstandingInvoices = useMemo(() =>
    (tenantInvoicesRes?.data || []).filter(inv =>
      !['void', 'paid'].includes(inv.status) && Number(inv.totalAmount) - Number(inv.paidAmount) > 0
    ),
    [tenantInvoicesRes],
  );

  const openCreateModal = () => {
    setHasAttemptedCreate(false);
    setForm({ tenantId: '', amount: '', currency: 'USD', sourceType: 'adjustment', description: '' });
    setShowCreate(true);
  };

  const isCreateTenantInvalid = !form.tenantId;
  const createAmtNum = parseFloat(form.amount);
  const isCreateAmountInvalid = !form.amount.trim() || isNaN(createAmtNum) || createAmtNum <= 0;

  const handleCreate = async () => {
    setHasAttemptedCreate(true);
    if (isCreateTenantInvalid || isCreateAmountInvalid) {
      return toast.error('Tenant and amount are required');
    }
    try {
      await createCredit({
        tenantId: form.tenantId,
        amount: createAmtNum,
        currency: form.currency,
        sourceType: form.sourceType,
        description: form.description || undefined,
      }).unwrap();
      toast.success('Credit created');
      setShowCreate(false);
      setHasAttemptedCreate(false);
      setForm({ tenantId: '', amount: '', currency: 'USD', sourceType: 'adjustment', description: '' });
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } }; toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to create credit'); }
  };

  const isApplyInvoiceInvalid = !applyInvoiceId;
  const applyAmtNum = parseFloat(applyAmount);
  const isApplyAmountInvalid = !applyAmount.trim() || isNaN(applyAmtNum) || applyAmtNum <= 0 || (applyModal ? applyAmtNum > applyModal.balance : false);

  const handleApply = async () => {
    setHasAttemptedApply(true);
    if (!applyModal || isApplyInvoiceInvalid || isApplyAmountInvalid) return;
    try {
      const result = await applyCredit({
        creditId: applyModal.id,
        invoiceId: applyInvoiceId,
        amount: applyAmtNum,
      }).unwrap();
      toast.success(`Applied ${formatCurrency(result.data.appliedAmount, applyModal.currency)} to invoice`);
      setApplyModal(null);
      setHasAttemptedApply(false);
      setApplyInvoiceId('');
      setApplyAmount('');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } }; toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to apply credit'); }
  };

  const totalCount = meta ? meta.total : filtered.length;
  const totalPages = meta?.totalPages || 1;

  return (
    <div className="ar-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Coins size={22} />
          </div>
          <div>
            <h1>Tenant Credits</h1>
            <p>
              {meta ? `${search ? filtered.length : meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="ar-credits.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={openCreateModal}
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
          fields={CREDIT_FILTER_FIELDS}
          values={{ sourceType: sourceFilter }}
          onChange={(key, value) => {
            if (key === 'sourceType') { setSourceFilter(value); setPage(1); }
          }}
          onClearAll={() => {
            setSourceFilter('');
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
                        <th key="tenant" style={{ width: 200 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Tenant" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'tenant'))} />
                        </th>
                      );
                    case 'sourceType':
                      return (
                        <th key="sourceType" style={{ width: 130 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Type" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'sourceType'))} />
                        </th>
                      );
                    case 'description':
                      return (
                        <th key="description" style={{ width: 'auto', minWidth: 200 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Description" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'description'))} />
                        </th>
                      );
                    case 'amount':
                      return (
                        <th key="amount" className="text-right" style={{ width: 125 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Issued" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'amount'))} kind="number" align="right" />
                        </th>
                      );
                    case 'usedAmount':
                      return (
                        <th key="usedAmount" className="text-right" style={{ width: 125 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Used" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'usedAmount'))} kind="number" align="right" />
                        </th>
                      );
                    case 'balance':
                      return (
                        <th key="balance" className="text-right" style={{ width: 125 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Balance" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'balance'))} kind="number" align="right" />
                        </th>
                      );
                    case 'createdAt':
                      return (
                        <th key="createdAt" style={{ width: 125 }} aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Date" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'createdAt'))} kind="date" />
                        </th>
                      );
                    default:
                      return null;
                  }
                })}
                <th className="text-center" style={{ width: 64 }} />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} rows={6} />
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1}>
                    <div className="ar-empty">
                      {isFetching ? 'Loading credits…' : 'No credits found.'}
                    </div>
                  </td>
                </tr>
              ) : [...filtered].sort((a, b) => {
                if (!sortState) return 0;
                const mult = sortState.order === 'asc' ? 1 : -1;
                switch (sortState.field) {
                  case 'tenant':
                    return getTenantName(a).localeCompare(getTenantName(b), undefined, { sensitivity: 'base' }) * mult;
                  case 'sourceType':
                    return (a.sourceType || '').localeCompare(b.sourceType || '', undefined, { sensitivity: 'base' }) * mult;
                  case 'description':
                    return (a.description || '').localeCompare(b.description || '', undefined, { sensitivity: 'base' }) * mult;
                  case 'amount':
                    return (Number(a.amount) - Number(b.amount)) * mult;
                  case 'usedAmount':
                    return (Number(a.usedAmount) - Number(b.usedAmount)) * mult;
                  case 'balance':
                    return (Number(a.balance) - Number(b.balance)) * mult;
                  case 'createdAt':
                    return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * mult;
                  default:
                    return 0;
                }
              }).map(credit => {
                const src = SOURCE_TYPE_MAP[credit.sourceType] || SOURCE_TYPE_MAP.adjustment;
                const IconComp = src.icon;
                const hasBalance = credit.balance > 0;

                return (
                  <tr key={credit.id}>
                    {visibleCols.map((colKey) => {
                      switch (colKey) {
                        case 'tenant':
                          return (
                            <td key="tenant">
                              <div className="cell-primary">{getTenantName(credit)}</div>
                            </td>
                          );
                        case 'sourceType':
                          return (
                            <td key="sourceType">
                              <span style={{
                                display: 'inline-flex', alignItems: 'center', gap: 5,
                                padding: '3px 10px', borderRadius: 8, fontSize: 11, fontWeight: 600,
                                background: src.bg, color: src.color,
                              }}>
                                <IconComp size={12} /> {src.label}
                              </span>
                            </td>
                          );
                        case 'description':
                          return (
                            <td key="description" style={{ color: 'var(--text-secondary)', fontSize: 13, maxWidth: 250, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {credit.description || '—'}
                            </td>
                          );
                        case 'amount':
                          return (
                            <td key="amount" className="text-right">
                              <span className="cell-amount">{formatCurrency(credit.amount, credit.currency)}</span>
                            </td>
                          );
                        case 'usedAmount':
                          return (
                            <td key="usedAmount" className="text-right">
                              <span className="cell-amount" style={{ color: Number(credit.usedAmount) > 0 ? '#f59e0b' : 'var(--text-tertiary)' }}>
                                {formatCurrency(credit.usedAmount, credit.currency)}
                              </span>
                            </td>
                          );
                        case 'balance':
                          return (
                            <td key="balance" className="text-right">
                              <span className="cell-amount" style={{ color: hasBalance ? '#10b981' : 'var(--text-tertiary)', fontWeight: 700 }}>
                                {formatCurrency(credit.balance, credit.currency)}
                              </span>
                            </td>
                          );
                        case 'createdAt':
                          return (
                            <td key="createdAt">
                              <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{format(new Date(credit.createdAt), 'MMM d, yyyy')}</div>
                            </td>
                          );
                        default:
                          return null;
                      }
                    })}
                    <td className="text-center">
                      {hasBalance && (
                        <PermissionGuard permission="ar-credits.write">
                          <button
                            className="action-btn"
                            onClick={() => {
                              setHasAttemptedApply(false);
                              setApplyInvoiceId('');
                              setApplyModal(credit);
                              setApplyAmount(String(credit.balance));
                            }}
                            title="Apply credit to invoice"
                            style={{ color: '#3b82f6' }}
                          >
                            <ArrowRightCircle size={15} />
                          </button>
                        </PermissionGuard>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScrollWrapper>

        {totalCount > 25 && (
          <div className="billing-pagination">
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

      {/* ═══ Create Credit Modal ═══ */}
      {showCreate && (
        <div className="modal-overlay">
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2><Plus size={18} /> Issue Credit</h2>
              <button className="modal-close" onClick={() => setShowCreate(false)}><X size={18} /></button>
            </div>
            <div className="modal-body">
              <div className="inv-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <div className="inv-field" style={{ gridColumn: 'span 2' }}>
                  <label>Tenant <span className="req">*</span></label>
                  <TenantBrowser
                    value={form.tenantId}
                    items={tenants.map((t) => tenantToBrowserItem(t))}
                    onChange={(id) => setForm(f => ({ ...f, tenantId: id }))}
                    error={hasAttemptedCreate && isCreateTenantInvalid}
                    placeholder="Select tenant…"
                  />
                  {hasAttemptedCreate && isCreateTenantInvalid && (
                    <span className="inv-error-text">Tenant is required</span>
                  )}
                </div>
                <div className="inv-field">
                  <label>Amount <span className="req">*</span></label>
                  <input
                    type="number"
                    min={0.01}
                    step={0.01}
                    value={form.amount}
                    onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
                    placeholder="0.00"
                    className={hasAttemptedCreate && isCreateAmountInvalid ? 'inv-input-error' : ''}
                  />
                  {hasAttemptedCreate && isCreateAmountInvalid && (
                    <span className="inv-error-text">Valid amount is required</span>
                  )}
                </div>
                <div className="inv-field">
                  <label>Currency</label>
                  <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
                    <option value="USD">USD</option><option value="SGD">SGD</option>
                    <option value="MMK">MMK</option><option value="EUR">EUR</option>
                  </select>
                </div>
                <div className="inv-field" style={{ gridColumn: 'span 2' }}>
                  <label>Source Type <span className="req">*</span></label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {Object.entries(SOURCE_TYPE_MAP).map(([key, val]) => {
                      const Icon = val.icon;
                      return (
                        <button key={key} type="button" onClick={() => setForm(f => ({ ...f, sourceType: key }))}
                          style={{
                            flex: 1, padding: '10px 12px', borderRadius: 10, border: '2px solid',
                            borderColor: form.sourceType === key ? val.color : 'var(--border-subtle)',
                            background: form.sourceType === key ? val.bg : 'transparent',
                            color: form.sourceType === key ? val.color : 'var(--text-secondary)',
                            cursor: 'pointer', fontSize: 12, fontWeight: 600,
                            display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'center',
                            transition: 'all 0.15s',
                          }}>
                          <Icon size={14} /> {val.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="inv-field" style={{ gridColumn: 'span 2' }}>
                  <label>Description</label>
                  <textarea rows={2} placeholder="e.g. Overpayment from January rent"
                    value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleCreate} disabled={creating}
                style={{ background: 'linear-gradient(135deg, #8b5cf6, #6366f1)' }}>
                {creating ? 'Creating…' : 'Issue Credit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══ Apply Credit Modal ═══ */}
      {applyModal && (
        <div className="modal-overlay">
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2><ArrowRightCircle size={18} /> Apply Credit to Invoice</h2>
              <button className="modal-close" onClick={() => setApplyModal(null)}><X size={18} /></button>
            </div>
            <div className="modal-body">
              {/* Credit info */}
              <div style={{ marginBottom: 16, padding: 14, background: 'rgba(139,92,246,0.06)', border: '1px solid rgba(139,92,246,0.15)', borderRadius: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Tenant</span>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{getTenantName(applyModal)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Available Balance</span>
                  <span style={{ fontSize: 15, fontWeight: 700, color: '#10b981' }}>
                    {formatCurrency(applyModal.balance, applyModal.currency)}
                  </span>
                </div>
              </div>

              <div className="inv-field" style={{ marginBottom: 16 }}>
                <label>Select Invoice <span className="req">*</span></label>
                <select
                  value={applyInvoiceId}
                  onChange={e => {
                    setApplyInvoiceId(e.target.value);
                    const inv = outstandingInvoices.find(i => i.id === e.target.value);
                    if (inv) {
                      const outstanding = Number(inv.totalAmount) - Number(inv.paidAmount);
                      setApplyAmount(String(Math.min(applyModal.balance, outstanding)));
                    }
                  }}
                  className={hasAttemptedApply && isApplyInvoiceInvalid ? 'inv-input-error' : ''}
                >
                  <option value="">Select an outstanding invoice…</option>
                  {outstandingInvoices.map(inv => {
                    const outstanding = Number(inv.totalAmount) - Number(inv.paidAmount);
                    return (
                      <option key={inv.id} value={inv.id}>
                        {inv.invoiceNumber} — Outstanding: {formatCurrency(outstanding, inv.currency)}
                      </option>
                    );
                  })}
                </select>
                {hasAttemptedApply && isApplyInvoiceInvalid && (
                  <span className="inv-error-text">Invoice is required</span>
                )}
                {outstandingInvoices.length === 0 && (
                  <p style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4 }}>
                    No outstanding invoices found for this tenant.
                  </p>
                )}
              </div>

              <div className="inv-field">
                <label>Amount to Apply <span className="req">*</span></label>
                <input
                  type="number"
                  min={0.01}
                  step={0.01}
                  max={applyModal.balance}
                  value={applyAmount}
                  onChange={e => setApplyAmount(e.target.value)}
                  placeholder="0.00"
                  className={hasAttemptedApply && isApplyAmountInvalid ? 'inv-input-error' : ''}
                />
                {hasAttemptedApply && isApplyAmountInvalid && (
                  <span className="inv-error-text">Valid amount (up to available balance) is required</span>
                )}
                <p style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 4 }}>
                  Max: {formatCurrency(applyModal.balance, applyModal.currency)}
                </p>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setApplyModal(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleApply}
                disabled={applying}
                style={{ background: 'linear-gradient(135deg, #3b82f6, #06b6d4)' }}>
                {applying ? 'Applying…' : 'Apply Credit'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function getTenantName(item: TenantCreditWithTenant) {
  if (!item.tenant) return '—';
  if (item.tenant.tenantType && item.tenant.tenantType !== 'individual') {
    return item.tenant.companyName || '—';
  }
  return item.tenant.lastName || item.tenant.firstName || '—';
}
