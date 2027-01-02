import { useState } from 'react';
import { format } from 'date-fns';
import {
  CheckCircle2,
  XCircle,
  X,
  Receipt,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetAdminPaymentProofsQuery,
  useReviewAdminPaymentProofMutation,
  type PortalPaymentProof,
} from '../../../store/api/portalApi';

const STATUS_TABS: Array<{ value: string; label: string }> = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: '', label: 'All' },
];

export default function AdminPaymentSlipsModal({ onClose }: { onClose: () => void }) {
  const [statusFilter, setStatusFilter] = useState('pending');
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [previewSlip, setPreviewSlip] = useState<PortalPaymentProof | null>(null);

  const { data: proofs = [], isFetching } = useGetAdminPaymentProofsQuery({
    status: statusFilter || undefined,
  });
  const [reviewProof, { isLoading: reviewing }] = useReviewAdminPaymentProofMutation();

  const handleApprove = async (proof: PortalPaymentProof) => {
    try {
      await reviewProof({ id: proof.id, action: 'approve' }).unwrap();
      toast.success(`Approved slip for ${proof.invoiceNumber || 'invoice'} — tenant notified`);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to approve payment slip');
    }
  };

  const handleReject = async (proof: PortalPaymentProof) => {
    try {
      await reviewProof({
        id: proof.id,
        action: 'reject',
        reviewNote: rejectNote.trim() || undefined,
      }).unwrap();
      toast.success(`Rejected slip for ${proof.invoiceNumber || 'invoice'} — tenant notified`);
      setRejectingId(null);
      setRejectNote('');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to reject payment slip');
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        background: 'rgba(4, 10, 8, 0.65)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Tenant Payment Slips"
    >
      <div
        style={{
          width: '100%',
          maxWidth: 880,
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 14,
          background: 'var(--surface-elevated, #101d18)',
          border: '1px solid rgba(143, 181, 162, 0.28)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.45)',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            borderBottom: '1px solid rgba(143, 181, 162, 0.18)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Receipt size={18} style={{ color: 'var(--accent, #10b981)' }} />
            <div>
              <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>Tenant Payment Slips</h2>
              <p style={{ margin: 0, fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                Verify KBZPay, WavePay, and bank transfer receipts uploaded from Tenant Portal
              </p>
            </div>
          </div>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={onClose}
            aria-label="Close"
            style={{ minWidth: 32, padding: '0 8px' }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Status Filter Tabs */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '10px 18px',
            borderBottom: '1px solid rgba(143, 181, 162, 0.14)',
            background: 'rgba(0, 0, 0, 0.12)',
          }}
        >
          {STATUS_TABS.map((t) => (
            <button
              key={t.value || 'all'}
              type="button"
              className={`pms-act-btn ${statusFilter === t.value ? 'pms-act-btn--primary' : 'pms-act-btn--accent-soft'}`}
              onClick={() => setStatusFilter(t.value)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
          {isFetching && proofs.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)' }}>
              <Loader2 size={20} className="spin" />
            </div>
          ) : proofs.length === 0 ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.86rem' }}>
              No {statusFilter || ''} payment slips found.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {proofs.map((proof) => (
                <div
                  key={proof.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '88px minmax(0, 1fr) auto',
                    gap: 14,
                    alignItems: 'center',
                    padding: 12,
                    borderRadius: 12,
                    border: '1px solid rgba(143, 181, 162, 0.2)',
                    background: 'rgba(255, 255, 255, 0.025)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setPreviewSlip(proof)}
                    style={{
                      width: 88,
                      height: 88,
                      borderRadius: 8,
                      overflow: 'hidden',
                      border: '1px solid rgba(143, 181, 162, 0.24)',
                      padding: 0,
                      background: '#000',
                      cursor: 'pointer',
                    }}
                    title="Click to enlarge receipt"
                  >
                    <img
                      src={proof.slipUrl}
                      alt="Payment slip"
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  </button>

                  <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '0.9rem' }}>{proof.invoiceNumber || 'Invoice'}</strong>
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
                      <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                        {proof.paymentMethod.replace('_', ' ')}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                      <strong>{proof.tenantName || 'Tenant'}</strong> ·{' '}
                      <span style={{ color: 'var(--accent, #10b981)', fontWeight: 700 }}>
                        {proof.currency || 'MMK'} {Number(proof.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                      {proof.referenceNo ? `Ref: ${proof.referenceNo} · ` : ''}
                      Submitted {proof.createdAt ? format(new Date(proof.createdAt), 'dd MMM yyyy, HH:mm') : '—'}
                    </div>
                    {proof.notes && (
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                        Note: {proof.notes}
                      </div>
                    )}
                    {proof.reviewNote && (
                      <div style={{ fontSize: '0.76rem', color: '#f87171' }}>
                        Review note: {proof.reviewNote}
                      </div>
                    )}

                    {rejectingId === proof.id && (
                      <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                        <input
                          type="text"
                          value={rejectNote}
                          onChange={(e) => setRejectNote(e.target.value)}
                          placeholder="Reason for rejection (optional)"
                          style={{
                            flex: 1,
                            minWidth: 180,
                            padding: '6px 10px',
                            borderRadius: 7,
                            border: '1px solid rgba(143, 181, 162, 0.3)',
                            background: 'var(--surface, #0d1915)',
                            color: 'var(--text-primary)',
                            fontSize: '0.8rem',
                          }}
                        />
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--danger"
                          disabled={reviewing}
                          onClick={() => handleReject(proof)}
                        >
                          Confirm Reject
                        </button>
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--outline"
                          onClick={() => {
                            setRejectingId(null);
                            setRejectNote('');
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
                    <a
                      href={proof.slipUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="pms-act-btn pms-act-btn--outline"
                      style={{ textDecoration: 'none' }}
                    >
                      <ExternalLink size={12} /> Open
                    </a>
                    {proof.status === 'pending' && rejectingId !== proof.id && (
                      <>
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--primary"
                          disabled={reviewing}
                          onClick={() => handleApprove(proof)}
                        >
                          <CheckCircle2 size={13} /> Approve
                        </button>
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--danger"
                          disabled={reviewing}
                          onClick={() => {
                            setRejectingId(proof.id);
                            setRejectNote('');
                          }}
                        >
                          <XCircle size={13} /> Reject
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Full-size Image Preview Lightbox */}
      {previewSlip && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(0, 0, 0, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={(e) => {
            e.stopPropagation();
            setPreviewSlip(null);
          }}
        >
          <img
            src={previewSlip.slipUrl}
            alt="Full receipt"
            style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: 10, boxShadow: '0 20px 60px rgba(0,0,0,0.6)' }}
          />
        </div>
      )}
    </div>
  );
}
