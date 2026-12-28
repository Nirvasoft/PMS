import { useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  X,
  CheckCircle2,
  XCircle,
  Clock,
  Store,
  ArrowRight,
  Image as ImageIcon,
} from 'lucide-react';
import {
  useGetShopProfileRequestsQuery,
  useApproveShopProfileRequestMutation,
  useRejectShopProfileRequestMutation,
} from '../../../store/api/mallApi';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { resolveImageAssetUrl } from '../../../utils/unitPhotoCache';

interface Props {
  propertyId: string;
  onClose: () => void;
}

const COMPARE_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'brandName', label: 'Brand Name' },
  { key: 'tradeCategory', label: 'Category' },
  { key: 'tradeSubcategory', label: 'Sub-Category' },
  { key: 'openingHours', label: 'Opening Hours' },
  { key: 'contactPhone', label: 'Phone' },
  { key: 'viberNumber', label: 'Viber' },
  { key: 'facebookUrl', label: 'Facebook' },
  { key: 'description', label: 'Description' },
];

export default function ShopProfileRequestsModal({ propertyId, onClose }: Props) {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const { data, isLoading } = useGetShopProfileRequestsQuery(
    { propertyId, status: statusFilter },
    { skip: !propertyId },
  );
  const [approveRequest, { isLoading: isApproving }] = useApproveShopProfileRequestMutation();
  const [rejectRequest, { isLoading: isRejecting }] = useRejectShopProfileRequestMutation();

  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const requests: any[] = data?.data ?? [];
  const pendingCount: number = data?.pendingCount ?? 0;

  const handleApprove = async (req: any) => {
    try {
      await approveRequest({ id: req.id }).unwrap();
      toast.success(`Approved & published "${req.brandName || req.unitNumber}" to Shopping Directory.`);
    } catch (err: any) {
      toast.error(err?.data?.message || 'Failed to approve request');
    }
  };

  const handleRejectConfirm = async (req: any) => {
    const reason = rejectReason.trim();
    if (!reason) {
      toast.error('Please enter a rejection reason so the tenant knows what to update.');
      return;
    }
    try {
      await rejectRequest({ id: req.id, reviewNote: reason }).unwrap();
      toast.success('Request declined and tenant notified.');
      setRejectingId(null);
      setRejectReason('');
    } catch (err: any) {
      toast.error(err?.data?.message || 'Failed to decline request');
    }
  };

  return createPortal(
    <div className="mall-modal-overlay" onClick={onClose}>
      <div
        className="shop-edit-modal"
        style={{ maxWidth: 780, width: '95vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mall-modal-header">
          <div>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <Store size={18} /> Tenant Shop Profile Requests
              {pendingCount > 0 && (
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'rgba(245, 158, 11, 0.18)',
                    color: '#f59e0b',
                  }}
                >
                  {pendingCount} Pending
                </span>
              )}
            </h3>
            <span className="shop-edit-unit-label">
              Review shop directory updates submitted by tenants from Tenant Portal
            </span>
          </div>
          <button className="mall-modal-close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Status Tabs */}
        <div
          style={{
            display: 'flex',
            gap: 8,
            padding: '12px 20px',
            borderBottom: '1px solid var(--border-color, var(--border))',
            flexWrap: 'wrap',
          }}
        >
          {(['pending', 'approved', 'rejected', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              className={`btn btn-sm ${statusFilter === tab ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => {
                setStatusFilter(tab);
                setRejectingId(null);
              }}
              style={{ textTransform: 'capitalize' }}
            >
              {tab}
              {tab === 'pending' && pendingCount > 0 ? ` (${pendingCount})` : ''}
            </button>
          ))}
        </div>

        <div className="shop-edit-body" style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {isLoading ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
              Loading requests...
            </div>
          ) : requests.length === 0 ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-secondary)' }}>
              <Store size={36} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div style={{ fontWeight: 600, marginBottom: 4 }}>No {statusFilter === 'all' ? '' : statusFilter} requests</div>
              <div style={{ fontSize: '0.82rem' }}>
                When tenants submit shop profile updates from Tenant Portal, they will appear here for review.
              </div>
            </div>
          ) : (
            requests.map((req) => {
              const cur = req.currentProfile || {};
              const currentPhoto = resolveImageAssetUrl(req.currentPhotoUrl) || req.currentPhotoUrl;
              const hasPhotoChange = Boolean(req.photoDataUrl) || Boolean(req.removePhoto);
              const isPending = req.status === 'pending';

              return (
                <div
                  key={req.id}
                  style={{
                    border: '1px solid var(--border-color, var(--border))',
                    borderRadius: 12,
                    padding: 16,
                    background: 'var(--surface-card, var(--surface))',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                  }}
                >
                  {/* Request Header */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '0.96rem', color: 'var(--text-primary)' }}>
                          Unit {req.unitNumber}
                        </strong>
                        {req.floorLabel && (
                          <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                            · {req.floorLabel}
                          </span>
                        )}
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 999,
                            textTransform: 'capitalize',
                            background:
                              req.status === 'approved'
                                ? 'rgba(16, 185, 129, 0.16)'
                                : req.status === 'rejected'
                                  ? 'rgba(239, 68, 68, 0.16)'
                                  : 'rgba(245, 158, 11, 0.16)',
                            color:
                              req.status === 'approved'
                                ? '#10b981'
                                : req.status === 'rejected'
                                  ? '#ef4444'
                                  : '#f59e0b',
                          }}
                        >
                          {req.status}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 3 }}>
                        Submitted by <strong>{req.tenantName}</strong> ({req.submittedByName}) ·{' '}
                        <Clock size={11} style={{ verticalAlign: 'middle' }} />{' '}
                        {new Date(req.updatedAt).toLocaleString()}
                      </div>
                    </div>
                  </div>

                  {/* Photo Diff (if changed) */}
                  {hasPhotoChange && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: 10,
                        borderRadius: 10,
                        border: '1px solid var(--border-color, var(--border))',
                        background: 'var(--surface)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Current Photo</span>
                        <div
                          style={{
                            width: 72,
                            height: 72,
                            borderRadius: 8,
                            overflow: 'hidden',
                            border: '1px solid var(--border-color, var(--border))',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: 'rgba(128,128,128,0.08)',
                          }}
                        >
                          {currentPhoto ? (
                            <img src={currentPhoto} alt="Current" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <ImageIcon size={20} style={{ opacity: 0.4 }} />
                          )}
                        </div>
                      </div>

                      <ArrowRight size={16} style={{ color: 'var(--text-secondary)' }} />

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
                        <span style={{ fontSize: '0.7rem', color: '#10b981', fontWeight: 600 }}>
                          {req.removePhoto ? 'Remove Photo' : 'Requested Photo'}
                        </span>
                        <div
                          style={{
                            width: 72,
                            height: 72,
                            borderRadius: 8,
                            overflow: 'hidden',
                            border: '1px solid rgba(16, 185, 129, 0.45)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: 'rgba(16,185,129,0.06)',
                          }}
                        >
                          {req.photoDataUrl ? (
                            <img src={req.photoDataUrl} alt="Requested" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          ) : (
                            <span style={{ fontSize: '0.7rem', color: '#ef4444', textAlign: 'center', padding: 4 }}>Removed</span>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Field Diff Table */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '120px 1fr 1fr',
                      gap: '6px 12px',
                      fontSize: '0.8rem',
                      padding: 10,
                      borderRadius: 10,
                      background: 'var(--surface)',
                      border: '1px solid var(--border-color, var(--border))',
                    }}
                  >
                    <div style={{ fontWeight: 700, color: 'var(--text-secondary)', fontSize: '0.72rem' }}>FIELD</div>
                    <div style={{ fontWeight: 700, color: 'var(--text-secondary)', fontSize: '0.72rem' }}>CURRENT</div>
                    <div style={{ fontWeight: 700, color: '#10b981', fontSize: '0.72rem' }}>REQUESTED</div>

                    {COMPARE_FIELDS.map(({ key, label }) => {
                      const oldVal = cur[key] || '';
                      const newVal = req[key] || '';
                      if (!oldVal && !newVal) return null;
                      const changed = String(oldVal).trim() !== String(newVal).trim();
                      return (
                        <div key={key} style={{ display: 'contents' }}>
                          <div style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>{label}</div>
                          <div style={{ color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                            {oldVal || '—'}
                          </div>
                          <div
                            style={{
                              color: changed ? 'var(--text-primary)' : 'var(--text-secondary)',
                              fontWeight: changed ? 600 : 400,
                              wordBreak: 'break-word',
                              background: changed ? 'rgba(16, 185, 129, 0.08)' : 'transparent',
                              padding: changed ? '1px 6px' : 0,
                              borderRadius: 4,
                            }}
                          >
                            {newVal || '—'}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Review note (for reviewed requests) */}
                  {!isPending && req.reviewNote && (
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      <strong>Review Note ({req.reviewedByName || 'Admin'}):</strong> {req.reviewNote}
                    </div>
                  )}

                  {/* Actions for Pending requests */}
                  {isPending && (
                    <PermissionGuard permission="mall-shops.write">
                      {rejectingId === req.id ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <input
                            type="text"
                            placeholder="Enter reason for declining (sent to tenant via notification)..."
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            style={{
                              width: '100%',
                              padding: '8px 12px',
                              borderRadius: 8,
                              border: '1px solid rgba(239, 68, 68, 0.5)',
                              background: 'var(--surface)',
                              color: 'var(--text-primary)',
                              fontSize: '0.84rem',
                              boxSizing: 'border-box',
                            }}
                            autoFocus
                          />
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => {
                                setRejectingId(null);
                                setRejectReason('');
                              }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={isRejecting}
                              onClick={() => handleRejectConfirm(req)}
                            >
                              <XCircle size={14} /> {isRejecting ? 'Declining...' : 'Confirm Decline'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.35)' }}
                            disabled={isApproving || isRejecting}
                            onClick={() => {
                              setRejectingId(req.id);
                              setRejectReason('');
                            }}
                          >
                            <XCircle size={14} /> Decline
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={isApproving || isRejecting}
                            onClick={() => handleApprove(req)}
                          >
                            <CheckCircle2 size={14} /> {isApproving ? 'Publishing...' : 'Approve & Publish'}
                          </button>
                        </div>
                      )}
                    </PermissionGuard>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="mall-modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
