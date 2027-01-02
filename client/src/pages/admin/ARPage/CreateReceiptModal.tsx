import { useState, useMemo, useRef, useEffect } from 'react';
import { skipToken } from '@reduxjs/toolkit/query/react';
import { useCreateReceiptMutation } from '../../../store/api/arApi';
import { useGetInvoicesQuery, useGetCurrencyRatesQuery, useGetChargeTypesQuery } from '../../../store/api/billingApi';
import { useGetPaymentMethodsQuery } from '../../../store/api/glApi';
import { useGetTenantsQuery } from '../../../store/api/tenantsApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import { X, AlertTriangle, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { ChargeTypeBrowser } from '../../../components/common/ChargeTypeBrowser';
import { TenantBrowser, tenantToBrowserItem } from '../../../components/common/TenantBrowser';
import { formatLocalIsoDate } from '../../../utils/formatDate';

const formatCurrency = (amount: number, _currency?: string) =>
  (Number(amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface Props { onClose: () => void; }

interface LineItem {
  chargeTypeId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  glAccountCode?: string;
}

const emptyLine = (): LineItem => ({ chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0, glAccountCode: '' });

export default function CreateReceiptModal({ onClose }: Props) {
  // Active property — tenants and payment methods are scoped to this property.
  const activePropertyId = useSelectedPropertyId();
  const { isAccountingIntegrationActive } = useV6IntegrationStatus(activePropertyId || undefined);
  const { data: paymentMethods = [] } = useGetPaymentMethodsQuery(
    activePropertyId ? { isActive: true, propertyId: activePropertyId } : skipToken,
  );
  const activePaymentMethods = useMemo(
    () => paymentMethods.filter((pm) => pm.isActive),
    [paymentMethods]
  );

  const [isCash, setIsCash] = useState(false);
  const [tenantId, setTenantId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [amount, setAmount] = useState('');
  const [receiptDate, setReceiptDate] = useState(formatLocalIsoDate());
  const [currency, setCurrency] = useState('');
  const [notes, setNotes] = useState('');
  const [allocations, setAllocations] = useState<Record<string, number>>({});
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  // Cash receipt line items — Charges picked directly (no Invoice).
  const [lines, setLines] = useState<LineItem[]>([emptyLine()]);

  const { data: chargeTypesData } = useGetChargeTypesQuery(
    activePropertyId ? { propertyId: activePropertyId } : undefined,
  );
  const chargeTypes = useMemo(
    () => (chargeTypesData?.data || []).filter((ct) => ct.isActive !== false),
    [chargeTypesData],
  );

  useEffect(() => {
    if (activePaymentMethods.length > 0 && (!paymentMethod || !activePaymentMethods.some((pm) => pm.code === paymentMethod))) {
      const preferred =
        activePaymentMethods.find((pm) => pm.code.toUpperCase() === 'BANK_TRANSFER')?.code ||
        activePaymentMethods[0].code;
      setPaymentMethod(preferred);
    } else if (activePaymentMethods.length === 0 && paymentMethod) {
      setPaymentMethod('');
    }
  }, [activePaymentMethods, paymentMethod]);

  const { data: tenantsData } = useGetTenantsQuery({
    page: 1,
    limit: 5000,
    propertyId: activePropertyId || undefined,
    kycStatus: 'verified',
  });
  const tenants = tenantsData?.data || [];

  // Derive currency from the selected tenant's record.
  const tenantCurrency = tenants.find(t => t.id === tenantId)?.currency || '';

  // Fetch currency rates scoped to the active property.
  const { data: currencyRatesData } = useGetCurrencyRatesQuery(
    activePropertyId ? { propertyId: activePropertyId } : undefined,
  );
  const currencyOptions = useMemo(() => {
    const rates = currencyRatesData?.data || [];
    return [...new Set(rates.map(r => r.currency))].sort();
  }, [currencyRatesData]);
  const baseCurrency = useMemo(() => {
    const rates = currencyRatesData?.data || [];
    return rates.find(r => r.isBaseCurrency)?.currency || rates[0]?.currency || '';
  }, [currencyRatesData]);

  const { data: invoicesData } = useGetInvoicesQuery(
    { tenantId: tenantId || undefined, propertyId: activePropertyId || undefined, page: 1, limit: 50 },
    { skip: !tenantId || isCash },
  );
  const outstandingInvoices = useMemo(() => {
    return (invoicesData?.data || []).filter(inv =>
      ['issued', 'sent', 'partially_paid', 'overdue'].includes(inv.status) && inv.outstandingAmount > 0
    );
  }, [invoicesData]);

  const [createReceipt, { isLoading }] = useCreateReceiptMutation();

  // Auto-bind currency from the selected tenant's currency field (or property base currency for Cash).
  // Allow manual override — re-sync only when the tenant changes.
  const manualCurrency = useRef(false);
  useEffect(() => { manualCurrency.current = false; }, [tenantId]);
  useEffect(() => {
    if (tenantCurrency && !manualCurrency.current) {
      setCurrency(tenantCurrency);
    } else if (isCash && !currency && baseCurrency && !manualCurrency.current) {
      setCurrency(baseCurrency);
    }
  }, [tenantCurrency, isCash, currency, baseCurrency]);

  // Reset tenant selection whenever the active property changes.
  useEffect(() => {
    setTenantId('');
    setAllocations({});
    setLines([emptyLine()]);
  }, [activePropertyId]);


  const totalAllocated = Object.values(allocations).reduce((s, v) => s + (v || 0), 0);
  const lineSubtotal = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  const lineTax = lines.reduce((s, l) => s + l.quantity * l.unitPrice * l.taxRate, 0);
  const lineTotal = Math.round((lineSubtotal + lineTax) * 100) / 100;
  // For Cash the amount is the sum of the line items.
  const amountNum = isCash ? lineTotal : (parseFloat(amount) || 0);
  const overpayment = amountNum - totalAllocated;

  const addLine = () => setLines(prev => [...prev, emptyLine()]);
  const removeLine = (idx: number) => setLines(prev => prev.filter((_, i) => i !== idx));
  const updateLine = (idx: number, field: keyof LineItem, value: string | number) => {
    setLines(prev => prev.map((l, i) => {
      if (i !== idx) return l;
      const next: LineItem = { ...l, [field]: value };
      if (field === 'chargeTypeId') {
        const ct = chargeTypes.find(c => c.id === value);
        if (ct) {
          const prevCt = chargeTypes.find(c => c.id === l.chargeTypeId);
          if (!l.description.trim() || (prevCt && l.description === prevCt.name)) {
            next.description = ct.name;
          }
          next.taxRate = ct.isTaxable ? (Number(ct.taxRate) || 0) : 0;
          next.glAccountCode = ct.glAccountCode || '';
        } else {
          next.taxRate = 0;
          next.glAccountCode = '';
        }
      }
      return next;
    }));
  };
  const invalidLines = isCash && lines.some(l => !l.chargeTypeId || !l.description.trim() || !(l.quantity > 0) || !(l.unitPrice > 0));

  const handleAllocChange = (invoiceId: string, val: string) => {
    const n = parseFloat(val) || 0;
    setAllocations(prev => ({ ...prev, [invoiceId]: n }));
  };

  const isTenantMissing = hasAttemptedSubmit && !isCash && !tenantId;
  const isPaymentMethodMissing = hasAttemptedSubmit && !paymentMethod;
  const isReceiptDateMissing = hasAttemptedSubmit && !receiptDate;
  const isAmountMissing = hasAttemptedSubmit && !isCash && (!amount.trim() || amountNum <= 0);

  const handleSubmit = async () => {
    setHasAttemptedSubmit(true);
    if ((!isCash && !tenantId) || !paymentMethod || !receiptDate || (!isCash && !amount.trim()) || amountNum <= 0) {
      toast.error('Please fill in all required fields');
      return;
    }
    if (invalidLines) {
      toast.error('Each line item needs a charge, description, quantity and unit price greater than 0');
      return;
    }
    if (isAccountingIntegrationActive) {
      const selectedPm = activePaymentMethods.find((pm) => pm.code === paymentMethod);
      if (!selectedPm?.glAccountCode?.trim() || !selectedPm?.departmentCenterId || !selectedPm?.costCenterId) {
        toast.error('Selected payment method must have GL Account, Department, and Cost Center configured');
        return;
      }
      if (isCash) {
        const missingAcctCt = lines
          .map((l) => chargeTypes.find((ct) => ct.id === l.chargeTypeId))
          .find((ct) => !ct?.glAccountCode?.trim() || !ct?.departmentCenterId || !ct?.costCenterId);
        if (missingAcctCt) {
          toast.error(`Charge "${missingAcctCt.name}" must have GL Account, Department, and Cost Center configured`);
          return;
        }
      }
    }
    if (totalAllocated > amountNum + 0.01) {
      toast.error('Allocations exceed receipt amount');
      return;
    }

    try {
      const allocArr = isCash
        ? []
        : Object.entries(allocations)
            .filter(([, v]) => v > 0)
            .map(([invoiceId, amt]) => ({ invoiceId, amount: amt }));

      await createReceipt({
        tenantId: isCash ? undefined : tenantId,
        isCash,
        propertyId: activePropertyId || undefined,
        receiptDate,
        paymentMethod,
        paymentReference: paymentReference || undefined,
        amount: amountNum,
        currency: currency || baseCurrency || undefined,
        notes: notes || undefined,
        allocations: allocArr,
        lines: isCash
          ? lines.map(l => ({
              chargeTypeId: l.chargeTypeId,
              description: l.description.trim(),
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              taxRate: l.taxRate,
              ...(l.glAccountCode ? { glAccountCode: l.glAccountCode } : {}),
            }))
          : [],
      }).unwrap();

      toast.success('Payment recorded successfully');
      onClose();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to record payment');
    }
  };

  const tenantBrowserItems = useMemo(
    () => tenants.map((t) => tenantToBrowserItem(t)),
    [tenants],
  );
  const linesFooterRef = useRef<HTMLDivElement | null>(null);

  const handleAddLine = () => {
    addLine();
    requestAnimationFrame(() => {
      linesFooterRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="ud-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cr-modal-title"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="ud-modal-box cr-modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2 id="cr-modal-title">New Receipt</h2>
            <p>Record a tenant payment or direct cash receipt.</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body cr-modal-body">
          <div className="cr-form-grid">
            {/* Row 1: Tenant (span 2) + Receipt Date */}
            <div className={`cr-field cr-span-2 ${isTenantMissing ? 'ar-field-error' : ''}`}>
              <div className="cr-label-row">
                <label>
                  Tenant {!isCash && <span className="req">*</span>}
                </label>
                <label htmlFor="receipt-cash-checkbox" className="cr-cash-toggle">
                  <input
                    id="receipt-cash-checkbox"
                    type="checkbox"
                    checked={isCash}
                    onChange={e => {
                      const checked = e.target.checked;
                      setIsCash(checked);
                      if (checked) {
                        setTenantId('');
                        setAllocations({});
                        setLines([emptyLine()]);
                      }
                    }}
                  />
                  <span>Cash Receipt</span>
                </label>
              </div>
              <TenantBrowser
                id="receipt-tenant"
                value={tenantId}
                disabled={isCash}
                error={isTenantMissing}
                placeholder={isCash ? 'Disabled for Cash receipt' : 'Select tenant…'}
                emptyMessage="No KYC-verified tenants found"
                items={tenantBrowserItems}
                onChange={(val) => { setTenantId(val); setAllocations({}); }}
              />
              {isTenantMissing && <span className="ar-error-text">Tenant is required</span>}
              {!isCash && tenants.length === 0 && (
                <div className="cr-warn-hint">
                  <AlertTriangle size={13} />
                  No KYC-verified tenants found for this property.
                </div>
              )}
            </div>

            <div className="cr-field">
              <label>Receipt Date <span className="req">*</span></label>
              <input
                type="date"
                className={isReceiptDateMissing ? 'ar-input-error' : ''}
                value={receiptDate}
                onChange={e => setReceiptDate(e.target.value)}
              />
              {isReceiptDateMissing && <span className="ar-error-text">Receipt date is required</span>}
            </div>

            {/* Row 2: Payment Method | Amount | Currency */}
            <div className="cr-field">
              <label>Payment Method <span className="req">*</span></label>
              <select
                className={isPaymentMethodMissing ? 'ar-input-error' : ''}
                value={paymentMethod}
                onChange={e => setPaymentMethod(e.target.value)}
              >
                {activePaymentMethods.length === 0 ? (
                  <option value="">No active payment methods</option>
                ) : (
                  activePaymentMethods.map((pm) => (
                    <option key={pm.id} value={pm.code}>
                      {pm.name}
                    </option>
                  ))
                )}
              </select>
              {isPaymentMethodMissing && <span className="ar-error-text">Payment method is required</span>}
            </div>

            <div className="cr-field">
              <label>Amount <span className="req">*</span></label>
              <input
                type={isCash ? 'text' : 'number'}
                step="0.01"
                min="0"
                placeholder="0.00"
                className={`cr-num-input${isAmountMissing ? ' ar-input-error' : ''}`}
                readOnly={isCash}
                title={isCash ? 'Calculated from the line items' : undefined}
                style={isCash ? { opacity: 0.78, cursor: 'not-allowed' } : undefined}
                value={isCash ? formatCurrency(lineTotal) : amount}
                onChange={e => { if (!isCash) setAmount(e.target.value); }}
              />
              {isAmountMissing && <span className="ar-error-text">Valid amount is required</span>}
            </div>

            <div className="cr-field">
              <label>Currency</label>
              <select value={currency} onChange={e => { manualCurrency.current = true; setCurrency(e.target.value); }}>
                {!currency && <option value="">Select currency…</option>}
                {currencyOptions.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            {/* Row 3: Payment Reference | Notes (span 2) */}
            <div className="cr-field">
              <label>Payment Reference</label>
              <input
                type="text"
                placeholder="e.g. TT-20250208-001"
                value={paymentReference}
                onChange={e => setPaymentReference(e.target.value)}
              />
            </div>

            <div className="cr-field cr-span-2">
              <label>Notes</label>
              <input
                type="text"
                placeholder="Optional notes"
                value={notes}
                onChange={e => setNotes(e.target.value)}
              />
            </div>
          </div>

          {/* Cash Line Items — Standard Invoice Line Items Card */}
          {isCash && (
            <div className="cr-lines-card">
              <div className="cr-lines-card-head">
                <span className="cr-lines-title">Line Items</span>
                <span className="cr-lines-count">{lines.length}</span>
              </div>
              <div className="cr-table-scroll">
                <table className="alloc-table cash-lines-table">
                  <thead>
                    <tr>
                      <th style={{ width: '44px', textAlign: 'center' }}>No.</th>
                      <th style={{ width: '24%' }}>Charge <span className="req">*</span></th>
                      <th style={{ width: '24%' }}>Description <span className="req">*</span></th>
                      <th style={{ width: '8%', textAlign: 'right' }}>Qty</th>
                      <th style={{ width: '14%', textAlign: 'right' }}>Unit Price <span className="req">*</span></th>
                      <th style={{ width: '8%', textAlign: 'right' }}>Tax %</th>
                      <th style={{ width: '14%', textAlign: 'right' }}>Total</th>
                      <th style={{ width: '36px' }} />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, idx) => {
                      const rowTotal = line.quantity * line.unitPrice * (1 + line.taxRate);
                      return (
                        <tr key={idx}>
                          <td className="cr-no-cell">{idx + 1}</td>
                          <td>
                            <ChargeTypeBrowser
                              variant="line"
                              chargeTypes={chargeTypes.filter(ct => ct.isActive !== false)}
                              value={line.chargeTypeId}
                              onChange={(id) => updateLine(idx, 'chargeTypeId', id)}
                              error={hasAttemptedSubmit && !line.chargeTypeId}
                              placeholder="Select…"
                            />
                          </td>
                          <td>
                            <input
                              className={`line-input ${hasAttemptedSubmit && !line.description.trim() ? 'ar-input-error' : ''}`}
                              placeholder="Description"
                              value={line.description}
                              onChange={e => updateLine(idx, 'description', e.target.value)}
                            />
                          </td>
                          <td>
                            <input
                              type="number" min={0.01} step={0.01}
                              className="line-input num"
                              value={line.quantity || ''}
                              onChange={e => updateLine(idx, 'quantity', parseFloat(e.target.value) || 0)}
                            />
                          </td>
                          <td>
                            <input
                              type="number" min={0} step={0.01} placeholder="0.00"
                              className={`line-input num ${hasAttemptedSubmit && !(line.unitPrice > 0) ? 'ar-input-error' : ''}`}
                              value={line.unitPrice || ''}
                              onChange={e => updateLine(idx, 'unitPrice', parseFloat(e.target.value) || 0)}
                            />
                          </td>
                          <td>
                            <input
                              type="number" min={0} max={100} step={0.01} placeholder="0"
                              className="line-input num"
                              value={line.taxRate ? Math.round(line.taxRate * 10000) / 100 : ''}
                              onChange={e => updateLine(idx, 'taxRate', (parseFloat(e.target.value) || 0) / 100)}
                            />
                          </td>
                          <td className="cr-num-cell">
                            {formatCurrency(rowTotal)}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              className="btn-icon cr-del-line-btn"
                              onClick={() => removeLine(idx)}
                              disabled={lines.length <= 1}
                              title="Remove line"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {hasAttemptedSubmit && invalidLines && (
                <div style={{ padding: '6px 14px' }}>
                  <span className="ar-error-text">
                    Each line needs a charge, description, and a unit price greater than 0
                  </span>
                </div>
              )}

              <div className="cr-lines-footer" ref={linesFooterRef}>
                <div className="cr-add-line-wrap">
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline cr-add-line-btn"
                    onClick={handleAddLine}
                  >
                    <Plus size={13} /> Add Line
                  </button>
                </div>
                <div className="cr-totals">
                  <div className="cr-total-row">
                    <span>Subtotal</span>
                    <span>{formatCurrency(lineSubtotal)}</span>
                  </div>
                  <div className="cr-total-row">
                    <span>Tax</span>
                    <span>{formatCurrency(lineTax)}</span>
                  </div>
                  <div className="cr-total-row is-grand">
                    <span>Total</span>
                    <span>{formatCurrency(lineTotal)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Invoice Allocations */}
          {!isCash && tenantId && (
            <div className="cr-lines-card">
              <div className="cr-lines-card-head">
                <span className="cr-lines-title">Allocate to Invoices</span>
                <span className="cr-lines-count">{outstandingInvoices.length} outstanding</span>
              </div>
              {outstandingInvoices.length === 0 ? (
                <div className="cr-empty-hint" style={{ padding: '18px 16px' }}>
                  No outstanding invoices for this tenant.
                </div>
              ) : (
                <div className="cr-table-scroll">
                  <table className="alloc-table">
                    <thead>
                      <tr>
                        <th style={{ width: '44px', textAlign: 'center' }}>No.</th>
                        <th>Invoice #</th>
                        <th style={{ textAlign: 'right' }}>Total</th>
                        <th style={{ textAlign: 'right' }}>Outstanding</th>
                        <th style={{ textAlign: 'right', width: '130px' }}>Allocate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {outstandingInvoices.map((inv, idx) => (
                        <tr key={inv.id}>
                          <td className="cr-no-cell">{idx + 1}</td>
                          <td><span className="cell-primary">{inv.invoiceNumber}</span></td>
                          <td className="cr-num-cell">{formatCurrency(Number(inv.totalAmount))}</td>
                          <td className="cr-num-cell">
                            {formatCurrency(inv.outstandingAmount)}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <input
                              className="alloc-input"
                              type="number" step="0.01" min="0"
                              max={inv.outstandingAmount}
                              placeholder="0.00"
                              value={allocations[inv.id] || ''}
                              onChange={e => handleAllocChange(inv.id, e.target.value)}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {amountNum > 0 && (
                <div className="cr-alloc-footer">
                  <span>
                    Allocated: <strong>{formatCurrency(totalAllocated)}</strong>
                  </span>
                  <span>
                    Unallocated:{' '}
                    <strong style={{ color: overpayment > 0 ? 'var(--warning)' : 'var(--text-primary)' }}>
                      {formatCurrency(Math.max(0, overpayment))}
                    </strong>
                  </span>
                </div>
              )}

              {overpayment > 0.01 && totalAllocated > 0 && (
                <div style={{ padding: '0 14px 12px' }}>
                  <div className="overpayment-notice" style={{ marginTop: 0 }}>
                    <AlertTriangle size={15} />
                    {formatCurrency(overpayment)} will be recorded as tenant credit (overpayment).
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit} disabled={isLoading}>
            {isLoading ? 'Recording…' : 'Record Receipt'}
          </button>
        </div>
      </div>
    </div>
  );
}
