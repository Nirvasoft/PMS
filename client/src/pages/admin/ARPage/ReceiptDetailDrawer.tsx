import { useEffect } from 'react';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useGetReceiptQuery, useReverseReceiptMutation } from '../../../store/api/arApi';
import { skipToken } from '@reduxjs/toolkit/query/react';
import { useGetPaymentMethodsQuery } from '../../../store/api/glApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { X } from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';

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
  const paymentMethodLabel = receipt
    ? paymentMethods.find((pm) => pm.code.toLowerCase() === (receipt.paymentMethod || '').toLowerCase())?.name ||
      (receipt.paymentMethod || '').replace(/_/g, ' ')
    : '';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleReverse = async () => {
    const reason = prompt('Enter reason for reversal:');
    if (!reason) return;
    try {
      await reverseReceipt({ id: receiptId, reason }).unwrap();
      toast.success('Receipt reversed');
      onClose();
    } catch (err: any) {
      toast.error(err?.data?.errors?.[0]?.message || 'Failed to reverse');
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
                onClick={handleReverse}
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
    </div>
  );
}
