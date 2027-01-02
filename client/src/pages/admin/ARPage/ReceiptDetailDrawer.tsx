import { useEffect, useState } from 'react';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useGetReceiptQuery, useReverseReceiptMutation } from '../../../store/api/arApi';
import { skipToken } from '@reduxjs/toolkit/query/react';
import { useGetPaymentMethodsQuery } from '../../../store/api/glApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { AlertTriangle, RotateCcw, X } from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';

const REVERSAL_REASON_PRESETS = [
  'Duplicate Payment',
  'Wrong Amount',
  'Wrong Tenant / Unit',
  'Returned / Bounced Cheque',
  'Wrong Payment Method',
];

const formatCurrency = (amount: string | number, _currency?: string) =>
  (Number(amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface Props { receiptId: string; onClose: () => void; }

export default function ReceiptDetailDrawer({ receiptId, onClose }: Props) {
  const selectedPropertyId = useSelectedPropertyId();
  const { data, isLoading } = useGetReceiptQuery(receiptId);
  const receipt = data?.data;
  const { data: paymentMethods = [] } = useGetPaymentMethodsQuery(
    (receipt?.property?.id || selectedPropertyId) ? { propertyId: receipt?.property?.id || selectedPropertyId } : skipToken,
  );
  const [reverseReceipt, { isLoading: reversing }] = useReverseReceiptMutation();
  const [showReverseModal, setShowReverseModal] = useState(false);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseError, setReverseError] = useState('');
  const paymentMethodLabel = receipt
    ? paymentMethods.find((pm) => pm.code.toLowerCase() === (receipt.paymentMethod || '').toLowerCase())?.name ||
      (receipt.paymentMethod || '').replace(/_/g, ' ')
    : '';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showReverseModal) {
          if (!reversing) setShowReverseModal(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, showReverseModal, reversing]);

  const openReverseModal = () => {
    setReverseReason('');
    setReverseError('');
    setShowReverseModal(true);
  };

  const handleConfirmReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reverseReason.trim();
    if (!trimmed) {
      setReverseError('Please enter or select a reason for reversal.');
      return;
    }
    try {
      await reverseReceipt({ id: receiptId, reason: trimmed }).unwrap();
      toast.success('Receipt reversed');
      setShowReverseModal(false);
      onClose();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to reverse receipt');
    }
  };

  const getTenantName = (r: any) => {
    if (!r?.tenant) return '—';
    if (r.tenant.tenantType && r.tenant.tenantType !== 'individual') {
      return r.tenant.companyName || '—';
    }
    return r.tenant.lastName || r.tenant.firstName || '—';
  };

  return (
    <div className="ud-modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="ud-modal-box ar-detail-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h2>{receipt ? receipt.receiptNumber : 'Receipt Detail'}</h2>
            {receipt && <span className={`ar-status ar-status--${receipt.status}`}>{receipt.status}</span>}
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body ar-detail-modal-body">
          {isLoading || !receipt ? (
            <TableSkeleton columns={4} rows={4} />
          ) : (
            <>
              <div className="ar-detail-meta-flat">
                <div className="ar-dm-item ar-dm-span-2">
                  <div className="ar-dm-label">Tenant</div>
                  <div className="ar-dm-value">{getTenantName(receipt)}</div>
                </div>
                <div className="ar-dm-item">
                  <div className="ar-dm-label">Amount</div>
                  <div className="ar-dm-value ar-dm-amount">
                    {formatCurrency(receipt.amount, receipt.currency)}
                  </div>
                </div>
                <div className="ar-dm-item">
                  <div className="ar-dm-label">Receipt Date</div>
                  <div className="ar-dm-value">{format(new Date(receipt.receiptDate), 'MMM d, yyyy')}</div>
                </div>
                <div className="ar-dm-item">
                  <div className="ar-dm-label">Payment Method</div>
                  <div className="ar-dm-value" style={{ textTransform: 'capitalize' }}>
                    {paymentMethodLabel}
                  </div>
                </div>
                <div className="ar-dm-item">
                  <div className="ar-dm-label">Reference</div>
                  <div className="ar-dm-value">{receipt.paymentReference || '—'}</div>
                </div>
              </div>

              {receipt.notes && (
                <div className="ar-detail-section">
                  <div className="ar-dm-label">Notes</div>
                  <p className="ar-detail-notes-text">{receipt.notes}</p>
                </div>
              )}

              {/* Allocations */}
              <div className="ar-detail-section">
                <h3 className="ar-detail-section-title">
                  Invoice Allocations ({receipt.allocations?.length || 0})
                </h3>
                {receipt.allocations && receipt.allocations.length > 0 ? (
                  <table className="alloc-table">
                    <thead>
                      <tr>
                        <th>Invoice #</th>
                        <th style={{ textAlign: 'right' }}>Invoice Total</th>
                        <th style={{ textAlign: 'right' }}>Allocated</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receipt.allocations.map((a: any) => (
                        <tr key={a.id}>
                          <td><span className="cell-primary">{a.invoice?.invoiceNumber}</span></td>
                          <td style={{ textAlign: 'right' }}>
                            <span className="cell-amount">{formatCurrency(a.invoice?.totalAmount || 0, receipt.currency)}</span>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <span className="cell-amount paid">{formatCurrency(a.amount, receipt.currency)}</span>
                          </td>
                          <td>
                            <span className={`inv-status inv-status--${a.invoice?.status}`}>{a.invoice?.status}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p style={{ fontSize: 13, color: 'var(--text-tertiary)', margin: 0 }}>
                    No invoice allocations — unallocated payment or credit.
                  </p>
                )}
              </div>
            </>
          )}
        </div>

        <div className="ud-modal-footer">
          {receipt && receipt.status === 'confirmed' && (
            <PermissionGuard permission="ar-receipts.write">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--danger"
                onClick={openReverseModal}
                disabled={reversing}
              >
                {reversing ? 'Reversing…' : 'Reverse Receipt'}
              </button>
            </PermissionGuard>
          )}
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {showReverseModal && receipt && (
        <div
          className="ud-modal-overlay ar-reverse-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Reverse Receipt Confirmation"
          onClick={(e) => {
            e.stopPropagation();
            if (!reversing) setShowReverseModal(false);
          }}
        >
          <div className="ud-modal-box ar-reverse-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div className="ar-reverse-title-wrap">
                <span className="ar-reverse-icon">
                  <RotateCcw size={16} />
                </span>
                <h2>Reverse Receipt</h2>
              </div>
              <button
                type="button"
                className="ud-modal-close"
                onClick={() => !reversing && setShowReverseModal(false)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleConfirmReverse}>
              <div className="ud-modal-body ar-reverse-body">
                <div className="ar-reverse-warning">
                  <AlertTriangle size={16} className="ar-reverse-warn-ico" />
                  <div>
                    <strong>This action cannot be undone.</strong> Reversing this receipt will mark it as reversed
                    {receipt.allocations && receipt.allocations.length > 0
                      ? ` and unallocate ${receipt.allocations.length} linked invoice${receipt.allocations.length > 1 ? 's' : ''}, reopening their balances.`
                      : '.'}
                  </div>
                </div>

                <div className="ar-reverse-summary">
                  <div className="ar-rs-item">
                    <span className="ar-rs-label">Receipt #</span>
                    <span className="ar-rs-value">{receipt.receiptNumber}</span>
                  </div>
                  <div className="ar-rs-item">
                    <span className="ar-rs-label">Amount</span>
                    <span className="ar-rs-value ar-rs-amount">
                      {formatCurrency(receipt.amount, receipt.currency)} {receipt.currency || ''}
                    </span>
                  </div>
                  <div className="ar-rs-item">
                    <span className="ar-rs-label">Allocations</span>
                    <span className="ar-rs-value">
                      {receipt.allocations?.length || 0} invoice{(receipt.allocations?.length || 0) === 1 ? '' : 's'}
                    </span>
                  </div>
                </div>

                <div className="ar-reverse-field">
                  <label className="ar-reverse-label">Quick Reason</label>
                  <div className="ar-reverse-chips">
                    {REVERSAL_REASON_PRESETS.map((preset) => {
                      const active = reverseReason.trim() === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          className={`ar-reverse-chip${active ? ' active' : ''}`}
                          onClick={() => {
                            setReverseReason(preset);
                            setReverseError('');
                          }}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="ar-reverse-field">
                  <div className="ar-reverse-label-row">
                    <label htmlFor="ar-reverse-reason-input" className="ar-reverse-label">
                      Reason for Reversal <span className="ar-reverse-req">*</span>
                    </label>
                    <span className="ar-reverse-count">{reverseReason.length}/500</span>
                  </div>
                  <textarea
                    id="ar-reverse-reason-input"
                    className={`ar-reverse-textarea${reverseError ? ' has-error' : ''}`}
                    rows={3}
                    maxLength={500}
                    autoFocus
                    placeholder="Enter detailed reason for reversing this receipt…"
                    value={reverseReason}
                    onChange={(e) => {
                      setReverseReason(e.target.value);
                      if (reverseError) setReverseError('');
                    }}
                  />
                  {reverseError && <div className="ar-reverse-error">{reverseError}</div>}
                </div>
              </div>

              <div className="ud-modal-footer">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--outline"
                  onClick={() => setShowReverseModal(false)}
                  disabled={reversing}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="pms-act-btn pms-act-btn--danger"
                  disabled={reversing || !reverseReason.trim()}
                >
                  {reversing ? 'Reversing…' : 'Confirm Reverse'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
