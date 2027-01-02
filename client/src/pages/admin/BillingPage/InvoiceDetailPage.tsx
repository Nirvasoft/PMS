import { PageSkeleton } from '../../../components/common/SkeletonLoaders';
import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query';
import {
  useGetInvoiceQuery, useVoidInvoiceMutation, useIssueInvoiceMutation,
  useSendInvoiceMutation, useCreateCreditNoteMutation, useGetChargeTypesQuery,
  useGetCurrencyRatesQuery,
  INVOICE_BILL_TYPE_LABELS,
} from '../../../store/api/billingApi';
import { useGetGlAccountsQuery } from '../../../store/api/glApi';
import { Receipt, Ban, CreditCard, Plus, Trash2, X, Banknote, History, ShieldAlert, Timer } from 'lucide-react';
import { InvoiceRecapModal } from './components/InvoiceRecapModal';
import { ChargeTypeBrowser } from '../../../components/common/ChargeTypeBrowser';
import { format, differenceInDays } from 'date-fns';
import toast from 'react-hot-toast';
import { useConfirm, useAlertDialog } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { usePushInvoicesToV6ErpMutation } from '../../../store/api/integrationsApi';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { openInvoicePrintPreview } from './utils/invoicePrintPreview';
import './BillingPage.css';

import { formatCompactAmount } from '../../../utils/formatCurrency';

const formatCurrency = (amount: string | number, _currency = 'USD') =>
  formatCompactAmount(amount);

const formatRate = (rate: string | number) => {
  const n = Number(rate);
  if (isNaN(n)) return String(rate);
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
};

interface CreditLine { chargeTypeId: string; description: string; quantity: number; unitPrice: number; taxRate: number; }

export default function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const selectedPropertyId = useSelectedPropertyId();
  const { data, isLoading, refetch } = useGetInvoiceQuery(id!);
  const [voidInvoice, { isLoading: voiding }] = useVoidInvoiceMutation();
  const [issueInvoice, { isLoading: issuing }] = useIssueInvoiceMutation();
  const [sendInvoice, { isLoading: sending }] = useSendInvoiceMutation();
  const [createCreditNote, { isLoading: creatingCN }] = useCreateCreditNoteMutation();
  const [pushInvoicesToV6Erp, { isLoading: pushingToV6 }] = usePushInvoicesToV6ErpMutation();
  const [v6SentOverride, setV6SentOverride] = useState(false);
  const inv = data?.data;
  const { isV6PushActive: isV6Active, isAccountingIntegrationActive } = useV6IntegrationStatus(inv?.property?.id);
  const confirmDialog = useConfirm();
  const alertDialog = useAlertDialog();
  const effectivePropertyId = inv?.property?.id || selectedPropertyId || undefined;
  const { data: chargeTypesData } = useGetChargeTypesQuery(
    effectivePropertyId ? { propertyId: effectivePropertyId } : undefined,
  );
  const chargeTypes = chargeTypesData?.data || [];

  // Fetch currency rates for this invoice's property so we can convert to tenant currency.
  const { data: currencyRatesData } = useGetCurrencyRatesQuery(
    inv?.property?.id ? { propertyId: inv.property.id } : skipToken,
  );
  const currencyRates = currencyRatesData?.data ?? [];

  // Prefetch GL accounts (same query args as InvoiceRecapModal) so the Recap modal
  // can read them straight from the RTK Query cache and open without a "Loading..." state.
  const recapPropertyId = inv?.property?.id;
  useGetGlAccountsQuery(recapPropertyId ? { propertyId: recapPropertyId } : {}, { skip: !inv || !isAccountingIntegrationActive });
  useGetGlAccountsQuery({}, { skip: !inv || !recapPropertyId || !isAccountingIntegrationActive });

  /**
   * Convert `amount` (expressed in `fromCurrency`) into `toCurrency` using the
   * property's currency-rate table.  If either currency is unknown or the same,
   * the amount is returned as-is.
   *
   * Strategy: treat every rate as "<currency> <operator> rate = base". We first
   * convert fromCurrency → base, then base → toCurrency.
   */
  const convertCurrency = (amount: number, fromCurrency: string, toCurrency: string): number => {
    if (!fromCurrency || !toCurrency || fromCurrency === toCurrency) return amount;
    const fromRow = currencyRates.find(r => r.currency === fromCurrency);
    const toRow   = currencyRates.find(r => r.currency === toCurrency);
    // Convert fromCurrency → base
    let baseAmount = amount;
    if (fromRow && !fromRow.isBaseCurrency) {
      baseAmount = fromRow.operator === 'divide' ? amount / Number(fromRow.rate) : amount * Number(fromRow.rate);
    }
    // Convert base → toCurrency
    if (toRow && !toRow.isBaseCurrency) {
      return toRow.operator === 'divide' ? baseAmount * Number(toRow.rate) : baseAmount / Number(toRow.rate);
    }
    return baseAmount;
  };

  // Credit Note modal state
  const [showCreditModal, setShowCreditModal] = useState(false);
  const [showRecapModal, setShowRecapModal] = useState(false);
  const [creditReason, setCreditReason] = useState('');
  const [creditLines, setCreditLines] = useState<CreditLine[]>([
    { chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0 },
  ]);
  const [hasAttemptedCreditSubmit, setHasAttemptedCreditSubmit] = useState(false);

  const [showVoidModal, setShowVoidModal] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  const handleVoid = () => {
    setVoidReason('');
    setShowVoidModal(true);
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    const reason = voidReason.trim();
    if (!reason) return;
    try {
      await voidInvoice({ id: id!, reason }).unwrap();
      toast.success('Invoice voided');
      setShowVoidModal(false);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to void invoice');
    }
  };

  const handleViewPdf = () => {
    if (!inv) return;
    openInvoicePrintPreview(inv);
  };

  const handleIssue = async () => {
    if (!inv || inv.status !== 'draft') return;
    if (!(await confirmDialog(
      `Issue invoice ${inv.invoiceNumber}?\n\nThis will finalize the invoice, post accounting entries, and notify the tenant.`,
      { title: 'Issue Invoice', confirmText: 'Issue Invoice', variant: 'primary' },
    ))) return;
    try {
      await issueInvoice(inv.id).unwrap();
      toast.success(`Invoice ${inv.invoiceNumber} issued`);
      refetch();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to issue invoice');
    }
  };

  const handleSend = async () => {
    if (!(await confirmDialog('Send this invoice to the tenant via email?'))) return;
    try {
      const result = await sendInvoice(id!).unwrap();
      alertDialog(`Invoice sent to ${result.data.sentTo}`);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || 'Failed to send invoice');
    }
  };

  const handleSendToV6 = async () => {
    if (!inv || inv.status !== 'issued' || v6SentOverride) return;
    if (!(await confirmDialog(`Send invoice ${inv.invoiceNumber} to V6 ERP?\n\nStatus will change to "sent" upon completion.`))) return;
    try {
      const targetPropId = inv.property?.id || (inv as any).propertyId || selectedPropertyId || undefined;
      const result = await pushInvoicesToV6Erp({
        invoiceIds: [inv.id],
        ...(targetPropId ? { propertyId: targetPropId } : {}),
      }).unwrap();
      if (result.data?.sent > 0) {
        setV6SentOverride(true);
        refetch();
        toast.success(`Invoice ${inv.invoiceNumber} sent to V6 ERP!`);
      } else if (result.data?.failed > 0) {
        toast.error(`Failed to send invoice to V6 ERP: ${result.data?.results?.[0]?.error || 'Unknown error'}`);
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || _errObj.data?.message || 'Failed to send to V6 ERP');
    }
  };

  const addCreditLine = () => setCreditLines([...creditLines, { chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0 }]);
  const removeCreditLine = (idx: number) => setCreditLines(creditLines.filter((_, i) => i !== idx));
  const updateCreditLine = (idx: number, field: string, value: unknown) => {
    const updated = [...creditLines];
    (updated[idx] as any)[field] = value;
    if (field === 'chargeTypeId') {
      const ct = chargeTypes.find(c => c.id === value);
      if (ct && !updated[idx].description) updated[idx].description = ct.name;
      if (ct && ct.isTaxable && updated[idx].taxRate === 0) updated[idx].taxRate = Number(ct.taxRate) || 0;
    }
    setCreditLines(updated);
  };

  const handleCreateCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedCreditSubmit(true);
    if (creditLines.some(l => !l.chargeTypeId)) {
      alertDialog('Please select a Charge Type for each credit line item');
      return;
    }
    try {
      await createCreditNote({
        id: id!,
        data: {
          creditReason,
          lines: creditLines.map(l => ({
            chargeTypeId: l.chargeTypeId,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            taxRate: l.taxRate,
          })),
        },
      }).unwrap();
      setShowCreditModal(false);
      setHasAttemptedCreditSubmit(false);
      setCreditReason('');
      setCreditLines([{ chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0 }]);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || 'Failed to create credit note');
    }
  };

  const creditTotal = creditLines.reduce((s, l) => {
    const amt = l.quantity * l.unitPrice;
    return s + amt + amt * l.taxRate;
  }, 0);

  if (isLoading || !inv) {
    return (
      <div className="billing-page">
        <div className="invoice-detail-container">
          <PageSkeleton cards={3} rows={6} columns={5} />
        </div>
      </div>
    );
  }

  const tenantName = inv.tenant.tenantType !== 'individual'
    ? inv.tenant.companyName || ''
    : (inv.tenant.lastName || '').trim();

  const outstanding = Number(inv.totalAmount) - Number(inv.paidAmount);

  // ── Tenant-currency conversion ──────────────────────────────────────────────
  // The invoice is stored in `inv.currency` (property/base currency).
  // The tenant may have a different preferred currency (`inv.tenant.currency`).
  // When they differ we show the tenant-currency amount as the primary value and
  // the invoice-currency amount as a small secondary label (like the payment rows).
  const tenantCurrency = inv.tenant?.currency || inv.currency || 'USD';
  const hasTenantCurrency = tenantCurrency && tenantCurrency !== inv.currency;

  const tenantRateRow = currencyRates.find(r => r.currency === tenantCurrency);
  const baseCurrencyRow = currencyRates.find(r => r.isBaseCurrency);

  // effectiveRate = the current rate for the tenant's currency from Currency Setup.
  // Always look up from the live rate table — inv.currencyRate is the invoice's
  // internal rate (e.g. MMK) and is NOT the tenant's currency rate.
  const effectiveRate = tenantRateRow?.rate != null && Number(tenantRateRow.rate) > 0
    ? Number(tenantRateRow.rate)
    : (baseCurrencyRow?.currency === tenantCurrency
      ? 1
      : (currencyRates.length > 0 ? convertCurrency(1, inv.currency, tenantCurrency) : null));

  /**
   * Returns a JSX element (or plain string) showing `amount` in the tenant's
   * currency.  When the tenant currency equals the invoice currency the result
   * is just the plain formatted string.  Otherwise it adds a small footnote
   * showing the original invoice-currency value.
   */
  const fmtTenant = (amount: number | string, invCurrency = inv.currency): string => {
    const num = Number(amount);
    if (!hasTenantCurrency) return formatCurrency(num, invCurrency);
    const converted = convertCurrency(num, invCurrency, tenantCurrency);
    return formatCurrency(converted, tenantCurrency);
  };

  // Penalty info
  const hasPenalty = Number(inv.penaltyAmount) > 0;
  const daysOverdue = inv.status === 'overdue' || hasPenalty
    ? Math.max(0, differenceInDays(new Date(), new Date(inv.dueDate)) - (inv.gracePeriodDays || 0))
    : 0;


  const effectiveStatus = v6SentOverride && inv.status === 'issued' ? 'sent' : inv.status;
  const isDraft = effectiveStatus === 'draft';
  const canEditDraft = isDraft && inv.invoiceType === 'invoice';
  const canIssue = isDraft && inv.invoiceType === 'invoice';
  const isV6BtnDisabled = pushingToV6 || effectiveStatus !== 'issued';
  const canSend = effectiveStatus === 'issued';
  const canCreditNote = ['issued', 'sent', 'partially_paid', 'paid', 'overdue'].includes(effectiveStatus) && inv.invoiceType === 'invoice';
  const canVoid = ['draft', 'issued', 'sent'].includes(effectiveStatus);
  const showV6Action = isV6Active && !isDraft;
  const billTypeLabel = (inv.billType && INVOICE_BILL_TYPE_LABELS[inv.billType]) || null;
  const isDueWarn = effectiveStatus === 'overdue' || (outstanding > 0 && !['draft', 'void', 'paid'].includes(effectiveStatus) && new Date(inv.dueDate) < new Date());
  const billingPeriodText = inv.periodFrom && inv.periodTo
    ? `${format(new Date(inv.periodFrom), 'MMM d')} – ${format(new Date(inv.periodTo), 'MMM d, yyyy')}`
    : '—';
  const typeAndRefText = [billTypeLabel, inv.secondRef].filter(Boolean).join(' · ') || '—';
  const deptAndCcText = [inv.departmentCenter?.code, inv.costCenter?.code].filter(Boolean).join(' / ') || '—';

  return (
    <div className="billing-page">
      <div className="invoice-detail-container">
      {/* Header — standard PMS Detail Bar matching Leases */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Receipt size={22} />
          </div>
          <div>
            <h1>Invoice Detail</h1>
          </div>
        </div>

        <div className="pms-action-bar">
          <button
            type="button"
            className={`pms-act-btn ${!canIssue && !canSend ? 'pms-act-btn--primary' : 'pms-act-btn--accent-soft'}`}
            onClick={handleViewPdf}
          >
            Preview
          </button>
          {isAccountingIntegrationActive && (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--accent-soft"
              onClick={() => setShowRecapModal(true)}
            >
              Recap
            </button>
          )}
          <PermissionGuard permission="billing-invoices.write">
            {canEditDraft && (
              <button
                type="button"
                className="pms-act-btn pms-act-btn--accent-soft"
                onClick={() => navigate(`/admin/billing/invoices/${inv.id}/edit`)}
              >
                Edit Draft
              </button>
            )}
            {canIssue && (
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={handleIssue}
                disabled={issuing}
              >
                {issuing ? 'Issuing…' : 'Issue Invoice'}
              </button>
            )}
            {canSend && (
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={handleSend}
                disabled={sending}
              >
                {sending ? 'Sending…' : 'Send'}
              </button>
            )}
            {showV6Action && (
              <button
                type="button"
                className="pms-act-btn pms-act-btn--accent-soft"
                disabled={isV6BtnDisabled}
                title={effectiveStatus !== 'issued' ? `Already ${effectiveStatus}` : 'Send this invoice to V6 ERP'}
                onClick={handleSendToV6}
              >
                {pushingToV6 ? 'Sending…' : 'Send to V6 ERP'}
              </button>
            )}
            {canCreditNote && (
              <button
                type="button"
                className="pms-act-btn pms-act-btn--accent-soft"
                onClick={() => setShowCreditModal(true)}
              >
                Credit Note
              </button>
            )}
            {canVoid && (
              <button
                type="button"
                className="pms-act-btn pms-act-btn--danger"
                disabled={voiding}
                onClick={handleVoid}
              >
                {voiding ? 'Voiding…' : 'Void'}
              </button>
            )}
          </PermissionGuard>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/admin/billing/invoices')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Unified Full-Height Standard Frame: Hero + Metadata + Line Items + Payments */}
      <section className="ud-body inv-detail-frame">
        <div className="inv-unified-header">
          <div className="inv-hero-row">
            <span className="inv-hero-num">{inv.invoiceNumber}</span>
            <span className={`inv-status inv-status--${effectiveStatus}`}>{effectiveStatus.replace('_', ' ')}</span>
            {inv.invoiceType !== 'invoice' && (
              <span className={`inv-type inv-type--${inv.invoiceType}`}>{inv.invoiceType.replace('_', ' ')}</span>
            )}
          </div>

          {/* Clean 4-Column Single Metadata Card */}
          <div className="invoice-meta-card">
        <div className="imc-cell">
          <div className="imc-label">Tenant</div>
          <div className="imc-value">{tenantName || '—'}</div>
        </div>
        <div className="imc-cell">
          <div className="imc-label">Unit</div>
          <div className="imc-value">{inv.unit?.unitNumber || '—'}</div>
        </div>
        <div className="imc-cell">
          <div className="imc-label">Invoice Date</div>
          <div className="imc-value">{format(new Date(inv.invoiceDate), 'MMM d, yyyy')}</div>
        </div>
        <div className="imc-cell">
          <div className="imc-label">Due Date</div>
          <div className={`imc-value${isDueWarn ? ' imc-value--warn' : ''}`}>
            {format(new Date(inv.dueDate), 'MMM d, yyyy')}
          </div>
        </div>

        {isAccountingIntegrationActive ? (
          <>
            <div className="imc-cell">
              <div className="imc-label">Invoice Type &amp; Ref.</div>
              <div className="imc-value">{typeAndRefText}</div>
            </div>
            <div className="imc-cell">
              <div className="imc-label">Billing Period</div>
              <div className="imc-value">{billingPeriodText}</div>
            </div>
            <div className="imc-cell">
              <div className="imc-label">Dept / Cost Center</div>
              <div className="imc-value">{deptAndCcText}</div>
            </div>
          </>
        ) : (
          <>
            <div className="imc-cell">
              <div className="imc-label">Invoice Type</div>
              <div className="imc-value">{billTypeLabel || '—'}</div>
            </div>
            <div className="imc-cell">
              <div className="imc-label">Second Ref.</div>
              <div className="imc-value">{inv.secondRef || '—'}</div>
            </div>
            <div className="imc-cell">
              <div className="imc-label">Billing Period</div>
              <div className="imc-value">{billingPeriodText}</div>
            </div>
          </>
        )}

        <div className="imc-cell">
          <div className="imc-label">Currency</div>
          <div className="imc-value imc-currency">
            <span>{tenantCurrency}</span>
            {effectiveRate != null && (
              <span className="imc-rate">(Rate: {formatRate(effectiveRate)})</span>
            )}
          </div>
        </div>
      </div>
        </div>

        <div className="inv-unified-body">

      {/* Penalty Info */}
      {(hasPenalty || inv.status === 'overdue') && (
        <div className="card" style={{ marginBottom: 20, padding: 20, borderColor: 'rgba(239,68,68,0.2)', background: 'rgba(239,68,68,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <div style={{ width: 36, height: 36, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(239,68,68,0.12)' }}>
              <ShieldAlert size={18} style={{ color: '#f87171' }} />
            </div>
            <div>
              <h3 style={{ fontSize: 14, fontWeight: 700, color: '#f87171', margin: 0 }}>
                {hasPenalty ? 'Late Payment Penalty Applied' : 'Invoice Overdue'}
              </h3>
              <p style={{ fontSize: 11, color: 'var(--text-tertiary)', margin: '2px 0 0' }}>
                {hasPenalty ? 'A penalty has been automatically applied to this invoice.' : 'This invoice has passed its due date.'}
              </p>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 16 }}>
            {hasPenalty && (
              <div style={{ background: 'rgba(239,68,68,0.06)', borderRadius: 10, padding: '12px 14px' }}>
                <div style={{ fontSize: 10, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>Penalty Amount</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: '#ef4444' }}>{fmtTenant(inv.penaltyAmount)}</div>
              </div>
            )}
            {daysOverdue > 0 && (
              <div style={{ background: 'rgba(245,158,11,0.06)', borderRadius: 10, padding: '12px 14px' }}>
                <div style={{ fontSize: 10, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>Days Overdue</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: '#f59e0b', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Timer size={16} /> {daysOverdue}
                </div>
                {/* Overdue progress bar */}
                <div style={{ marginTop: 6, height: 4, borderRadius: 2, background: 'rgba(245,158,11,0.15)', overflow: 'hidden' }}>
                  <div style={{ height: '100%', borderRadius: 2, background: daysOverdue > 30 ? '#ef4444' : daysOverdue > 14 ? '#f59e0b' : '#fbbf24', width: `${Math.min(100, (daysOverdue / 60) * 100)}%`, transition: 'width 0.3s' }} />
                </div>
              </div>
            )}
            {inv.gracePeriodDays > 0 && (
              <div style={{ background: 'rgba(59,130,246,0.06)', borderRadius: 10, padding: '12px 14px' }}>
                <div style={{ fontSize: 10, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>Grace Period</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: '#3b82f6' }}>{inv.gracePeriodDays} <span style={{ fontSize: 12, fontWeight: 400 }}>days</span></div>
              </div>
            )}
            {inv.penaltyAppliedAt && (
              <div style={{ background: 'rgba(139,92,246,0.06)', borderRadius: 10, padding: '12px 14px' }}>
                <div style={{ fontSize: 10, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 4 }}>Applied At</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#8b5cf6' }}>
                  {format(new Date(inv.penaltyAppliedAt), 'MMM d, yyyy')}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                  {format(new Date(inv.penaltyAppliedAt), 'HH:mm')}
                </div>
              </div>
            )}
          </div>

          {/* Penalty Breakdown */}
          {hasPenalty && (
            <div style={{ marginTop: 14, padding: '10px 14px', background: 'rgba(239,68,68,0.03)', borderRadius: 8, border: '1px dashed rgba(239,68,68,0.15)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-secondary)' }}>
                <span>Original Total</span>
                <span>{fmtTenant(Number(inv.totalAmount) - Number(inv.penaltyAmount))}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#ef4444', fontWeight: 600, marginTop: 4 }}>
                <span>+ Late Penalty</span>
                <span>{fmtTenant(inv.penaltyAmount)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 700, marginTop: 6, paddingTop: 6, borderTop: '1px solid rgba(239,68,68,0.1)' }}>
                <span>Revised Total</span>
                <span>{fmtTenant(inv.totalAmount)}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Line Items */}
      <div className="invoice-detail-card">
        <div className="invoice-table-wrap">
          {(() => {
            const hasMaintFee = inv.lines.some((line) => Number(line.maintenanceFee || 0) > 0);
            return (
          <table className="line-items-table">
            <thead>
              <tr>
                <th className="col-no">No.</th>
                <th>Description</th>
                <th>Charge Type</th>
                <th className="text-right">Qty</th>
                <th className="text-right">Unit Price</th>
                {hasMaintFee && <th className="text-right">Maint. Fee</th>}
                <th className="text-right">Tax</th>
                <th className="text-right col-line-total">Total</th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((line, index) => (
                <tr key={line.id}>
                  <td className="col-no tabular-nums">{index + 1}</td>
                  <td style={{ fontWeight: 500 }}>{line.description}</td>
                  <td style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>{line.chargeType.name}</td>
                  <td className="text-right tabular-nums">{Number(line.quantity)}</td>
                  <td className="text-right tabular-nums">{fmtTenant(line.unitPrice)}</td>
                  {hasMaintFee && (
                    <td className="text-right tabular-nums">
                      {Number(line.maintenanceFee || 0) > 0 ? fmtTenant(line.maintenanceFee!) : '—'}
                    </td>
                  )}
                  <td className="text-right tabular-nums" style={{ color: 'var(--text-tertiary)' }}>
                    {Number(line.taxRate) > 0 ? `${(Number(line.taxRate) * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className="text-right tabular-nums col-line-total">{fmtTenant(line.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
            );
          })()}
        </div>

        {/* Integrated Totals Footer */}
        <div className="invoice-card-totals-footer">
          <div className="invoice-card-notes">
            {inv.notes && (
              <>
                <div className="icn-label">Notes</div>
                <p className="icn-text">{inv.notes}</p>
              </>
            )}
          </div>
          <div className="invoice-totals-panel">
            <div className="invoice-total-row">
              <span className="label">Subtotal</span>
              <span className="amount">{fmtTenant(inv.subtotal)}</span>
            </div>
            {Number(inv.taxAmount) > 0 && (
              <div className="invoice-total-row">
                <span className="label">Tax</span>
                <span className="amount">{fmtTenant(inv.taxAmount)}</span>
              </div>
            )}
            {Number(inv.penaltyAmount) > 0 && (
              <div className="invoice-total-row" style={{ color: '#ef4444' }}>
                <span className="label">Late Payment Penalty</span>
                <span className="amount" style={{ color: '#ef4444' }}>{fmtTenant(inv.penaltyAmount)}</span>
              </div>
            )}
            <div className="invoice-total-row total-main">
              <span className="label">Total Amount</span>
              <span className="amount">{fmtTenant(inv.totalAmount)}</span>
            </div>
            <div className={`invoice-total-row${Number(inv.paidAmount) > 0 ? ' is-paid' : ''}`}>
              <span className="label">Paid</span>
              <span className="amount">{fmtTenant(inv.paidAmount)}</span>
            </div>
            <div className={`invoice-total-row total-outstanding ${outstanding > 0 ? 'is-due' : 'is-settled'}`}>
              <span className="label">Outstanding</span>
              <span className="amount">
                {fmtTenant(outstanding)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Payment History */}
      {inv.receiptAllocations && inv.receiptAllocations.length > 0 && (
        <div className="invoice-detail-card" style={{ marginTop: 20 }}>
          <div className="invoice-detail-card-header">
            <span className="idc-title-with-icon">
              <span className="idc-icon-badge">
                <History size={14} style={{ color: '#10b981' }} />
              </span>
              Payment History
            </span>
            <span className="idc-meta">
              {inv.receiptAllocations.length} payment{inv.receiptAllocations.length !== 1 ? 's' : ''}
            </span>
          </div>
          <div className="invoice-table-wrap">
            <table className="line-items-table">
              <thead>
                <tr>
                  <th>Receipt No.</th>
                  <th>Date</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th className="text-right">Amount Applied ({tenantCurrency})</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {inv.receiptAllocations.map(alloc => (
                  <tr key={alloc.id}>
                    <td style={{ fontWeight: 600 }} className="tabular-nums">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Banknote size={14} style={{ color: '#10b981' }} />
                        {alloc.receipt.receiptNumber}
                      </div>
                    </td>
                    <td>{format(new Date(alloc.receipt.receiptDate), 'MMM d, yyyy')}</td>
                    <td>
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', gap: 4,
                        padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 600,
                        background: 'rgba(59,130,246,0.08)', color: '#3b82f6', textTransform: 'capitalize',
                      }}>
                        {alloc.receipt.paymentMethod.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>{alloc.receipt.paymentReference || '—'}</td>
                    <td className="text-right tabular-nums" style={{ fontWeight: 600, fontSize: 14 }}>
                      {hasTenantCurrency
                        ? formatCurrency(convertCurrency(Number(alloc.amount), inv.currency, tenantCurrency), tenantCurrency)
                        : formatCurrency(alloc.receipt.amount, alloc.receipt.currency || inv.currency)
                      }
                    </td>
                    <td>
                      <span className={`inv-status inv-status--${alloc.receipt.status === 'applied' ? 'paid' : alloc.receipt.status}`}
                        style={{ fontSize: 10 }}>
                        {alloc.receipt.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4} style={{ textAlign: 'right', fontWeight: 600, fontSize: 14, color: 'var(--text-secondary)' }}>Total Payments</td>
                  <td className="text-right tabular-nums" style={{ fontWeight: 700, fontSize: 14 }}>
                    {(() => {
                      const total = inv.receiptAllocations.reduce((s: number, a: any) => s + Number(a.amount), 0);
                      return fmtTenant(total);
                    })()}
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* No Payment History info (compact strip) */}
      {(!inv.receiptAllocations || inv.receiptAllocations.length === 0) && Number(inv.paidAmount) === 0 && !['draft', 'void'].includes(inv.status) && (
        <div className="invoice-empty-payments">
          <div className="iep-left">
            <Banknote size={15} />
            <span>No payments recorded for this invoice yet.</span>
          </div>
        </div>
      )}

      {/* Credit Notes */}
      {inv.creditNotes && inv.creditNotes.length > 0 && (
        <div className="invoice-detail-card" style={{ marginTop: 20 }}>
          <div className="invoice-detail-card-header">
            <span className="idc-title-with-icon">
              <CreditCard size={15} /> Credit Notes
            </span>
            <span className="idc-meta">{inv.creditNotes.length}</span>
          </div>
          <div className="invoice-cn-list">
            {inv.creditNotes.map(cn => (
              <div
                key={cn.id}
                className="invoice-cn-row"
                onClick={() => navigate(`/admin/billing/invoices/${cn.id}`)}
              >
                <span className="tabular-nums">{cn.invoiceNumber}</span>
                <span className="tabular-nums" style={{ color: '#10b981', fontWeight: 600 }}>-{fmtTenant(cn.totalAmount)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Void Info */}
      {inv.status === 'void' && inv.voidReason && (
        <div className="card" style={{ marginTop: 20, padding: 16, borderColor: 'rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.05)', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(239,68,68,0.12)', color: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <Ban size={16} />
          </div>
          <div>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: '#ef4444', margin: '0 0 4px', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Invoice Voided</h3>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0, whiteSpace: 'pre-wrap' }}>{inv.voidReason}</p>
          </div>
        </div>
      )}
        </div>
      </section>
      </div>

      {/* ═══ Credit Note Modal ═══ */}
      {isAccountingIntegrationActive && (
        <InvoiceRecapModal
          open={showRecapModal}
          onClose={() => setShowRecapModal(false)}
          propertyId={inv.property?.id}
          invoiceNumber={inv.invoiceNumber}
          currency={inv.currency}
          currencyRate={inv.currencyRate ?? effectiveRate}
          tenantGlAccountCode={inv.tenant?.glAccountCode}
          departmentCenter={inv.departmentCenter}
          costCenter={inv.costCenter}
          totalAmount={Number(inv.totalAmount) || 0}
          taxAmount={Number(inv.taxAmount) || 0}
          lines={inv.lines.flatMap((line) => {
            const fullCt = chargeTypes.find((c) => c.id === line.chargeType?.id);
            const meterMaintCt = chargeTypes.find(
              (c) => (c.code || '').trim().toUpperCase() === 'METER_MAINTENANCE',
            );
            const lineAmount = Number(line.amount) || 0;
            const maintFee = Math.min(lineAmount, Math.max(0, Number(line.maintenanceFee || 0)));
            const usageAmt = Math.round((lineAmount - maintFee) * 100) / 100;
            const isMaintOnly = (line.chargeType?.code || '').trim().toUpperCase() === 'METER_MAINTENANCE';
            const entries = [];
            if (usageAmt > 0 || maintFee === 0) {
              entries.push({
                description: line.description,
                amount: maintFee > 0 ? usageAmt : lineAmount,
                lineTotal: maintFee > 0 ? usageAmt : (Number(line.lineTotal) || lineAmount),
                glAccountCode: line.chargeType?.glAccountCode ?? fullCt?.glAccountCode ?? null,
                chargeTypeName: line.chargeType?.name ?? fullCt?.name ?? null,
                departmentCenter: line.chargeType?.departmentCenter ?? fullCt?.departmentCenter ?? inv.departmentCenter,
                costCenter: line.chargeType?.costCenter ?? fullCt?.costCenter ?? inv.costCenter,
              });
            }
            if (maintFee > 0) {
              entries.push({
                description: isMaintOnly ? line.description : `${meterMaintCt?.name || 'Meter Maintenance Fee'} (${line.description})`,
                amount: maintFee,
                lineTotal: maintFee,
                glAccountCode:
                  (isMaintOnly ? line.chargeType?.glAccountCode : meterMaintCt?.glAccountCode) ??
                  line.chargeType?.glAccountCode ??
                  fullCt?.glAccountCode ??
                  null,
                chargeTypeName: (isMaintOnly ? line.chargeType?.name : meterMaintCt?.name) ?? 'Meter Maintenance Fee',
                departmentCenter:
                  (isMaintOnly ? line.chargeType?.departmentCenter : meterMaintCt?.departmentCenter) ??
                  line.chargeType?.departmentCenter ??
                  fullCt?.departmentCenter ??
                  inv.departmentCenter,
                costCenter:
                  (isMaintOnly ? line.chargeType?.costCenter : meterMaintCt?.costCenter) ??
                  line.chargeType?.costCenter ??
                  fullCt?.costCenter ??
                  inv.costCenter,
              });
            }
            return entries;
          })}
        />
      )}
      {/* ═══ Void Modal ═══ */}
      {showVoidModal && (
        <div className="ud-modal-overlay" onClick={() => !voiding && setShowVoidModal(false)}>
          <div className="ud-modal-box" style={{ maxWidth: 480 }} onClick={e => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2 style={{ color: '#ef4444' }}>Void Invoice</h2>
                <p>Permanently void {inv.invoiceNumber}</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setShowVoidModal(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <form onSubmit={handleConfirmVoid}>
              <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ padding: 12, background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 10, fontSize: 12, color: '#ef4444', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>You are about to void <strong>{inv.invoiceNumber}</strong> (Total: {fmtTenant(inv.totalAmount)}). This action cannot be undone.</span>
                </div>
                <div className="ud-ov-field">
                  <label>Void Reason <span className="req">*</span></label>
                  <textarea className="ud-ov-input" required autoFocus rows={3} placeholder="Reason for voiding this invoice..."
                    value={voidReason} onChange={e => setVoidReason(e.target.value)} />
                </div>
              </div>
              <div className="ud-modal-footer">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowVoidModal(false)} disabled={voiding}>Cancel</button>
                <button type="submit" className="pms-act-btn pms-act-btn--danger" disabled={voiding || !voidReason.trim()}>
                  {voiding ? 'Voiding…' : 'Confirm Void'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showCreditModal && (
        <div className="ud-modal-overlay" onClick={() => setShowCreditModal(false)}>
          <div className="ud-modal-box billing-modal-lg" onClick={e => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>Create Credit Note</h2>
                <p>Issue credit note against {inv.invoiceNumber} — Total: {fmtTenant(inv.totalAmount)}</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setShowCreditModal(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <form onSubmit={handleCreateCreditNote}>
              <div className="ud-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
                <div className="ud-ov-field" style={{ marginBottom: 16 }}>
                  <label>Credit Reason <span className="req">*</span></label>
                  <textarea className="ud-ov-input" required rows={2} placeholder="Reason for issuing this credit note…"
                    value={creditReason} onChange={e => setCreditReason(e.target.value)} />
                </div>

                {/* Credit Lines */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                    Credit Line Items
                  </span>
                  <button type="button" className="add-line-btn" onClick={addCreditLine}>
                    <Plus size={13} /> Add Line
                  </button>
                </div>

                <table className="inv-lines-table">
                  <thead>
                    <tr>
                      <th style={{ width: '22%' }}>Charge Type</th>
                      <th style={{ width: '30%' }}>Description</th>
                      <th style={{ width: '10%', textAlign: 'right' }}>Qty</th>
                      <th style={{ width: '15%', textAlign: 'right' }}>Unit Price</th>
                      <th style={{ width: '10%', textAlign: 'right' }}>Tax %</th>
                      <th style={{ width: '8%' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {creditLines.map((line, idx) => (
                      <tr key={idx}>
                        <td>
                          <ChargeTypeBrowser
                            variant="line"
                            chargeTypes={chargeTypes.filter(ct => ct.isActive !== false)}
                            value={line.chargeTypeId}
                            onChange={(ctId) => updateCreditLine(idx, 'chargeTypeId', ctId)}
                            error={hasAttemptedCreditSubmit && !line.chargeTypeId}
                            placeholder="Select…"
                          />
                        </td>
                        <td>
                          <input className="line-input" required placeholder="Description" value={line.description}
                            onChange={e => updateCreditLine(idx, 'description', e.target.value)} />
                        </td>
                        <td>
                          <input type="number" className="line-input" min={0} step={1} value={line.quantity}
                            onChange={e => updateCreditLine(idx, 'quantity', Number(e.target.value))} />
                        </td>
                        <td>
                          <input type="number" className="line-input" min={0} step={0.01} value={line.unitPrice}
                            onChange={e => updateCreditLine(idx, 'unitPrice', Number(e.target.value))} />
                        </td>
                        <td>
                          <input type="number" className="line-input" min={0} max={100} step={0.1}
                            value={Math.round(line.taxRate * 10000) / 100}
                            onChange={e => updateCreditLine(idx, 'taxRate', Number(e.target.value) / 100)} />
                        </td>
                        <td>
                          {creditLines.length > 1 && (
                            <button type="button" className="line-remove-btn" onClick={() => removeCreditLine(idx)}>
                              <Trash2 size={13} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div style={{ marginTop: 16, textAlign: 'right', fontSize: 16, fontWeight: 700, color: '#34d399' }}>
                  Credit Total: {fmtTenant(creditTotal)}
                </div>
              </div>
              <div className="ud-modal-footer">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowCreditModal(false)}>Cancel</button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={creatingCN}>
                  {creatingCN ? 'Creating…' : 'Issue Credit Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
