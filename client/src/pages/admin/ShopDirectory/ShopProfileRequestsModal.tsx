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
  RefreshCw,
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

function extractErrorMessage(err: any, fallback: string): string {
  return (
    err?.data?.errors?.[0]?.message ||
    err?.data?.message ||
    err?.message ||
    fallback
  );
}

export default function ShopProfileRequestsModal({ propertyId, onClose }: Props) {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const { data, isLoading, isFetching, refetch } = useGetShopProfileRequestsQuery(
    { propertyId, status: statusFilter },
    { skip: !propertyId, refetchOnMountOrArgChange: true },
  );
  const [approveRequest, { isLoading: isApproving }] = useApproveShopProfileRequestMutation();
  const [rejectRequest, { isLoading: isRejecting }] = useRejectShopProfileRequestMutation();

  const [activeId, setActiveId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const requests: any[] = data?.data ?? [];
  const pendingCount: number = data?.pendingCount ?? 0;
  const approvedCount: number = data?.approvedCount ?? 0;
  const rejectedCount: number = data?.rejectedCount ?? 0;

  const handleApprove = async (req: any) => {
    setActiveId(req.id);
    try {
      await approveRequest({ id: req.id }).unwrap();
      toast.success(`Approved & published "${req.brandName || req.unitNumber}" to Shopping Directory.`);
    } catch (err: unknown) {
      toast.error(extractErrorMessage(err, 'Failed to approve request'));
    } finally {
      setActiveId(null);
    }
  };

  const handleRejectConfirm = async (req: any) => {
    const reason = rejectReason.trim();
    if (!reason) {
      toast.error('Please enter a rejection reason so the tenant knows what to update.');
      return;
    }
    setActiveId(req.id);
    try {
      await rejectRequest({ id: req.id, reviewNote: reason }).unwrap();
      toast.success('Request declined and tenant notified.');
      setRejectingId(null);
      setRejectReason('');
    } catch (err: unknown) {
      toast.error(extractErrorMessage(err, 'Failed to decline request'));
    } finally {
      setActiveId(null);
    }
  };

  const tabCounts: Record<string, number | null> = {
    pending: pendingCount,
    approved: approvedCount,
    rejected: rejectedCount,
    all: pendingCount + approvedCount + rejectedCount,
  };

  return createPortal(
    <div className="mall-modal-overlay" onClick={onClose}>
      <div
        className="shop-edit-modal"
        style={{
          maxWidth: 780,
          width: '95vw',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--surface)',
          border: '1px solid var(--border)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Fixed Header */}
        <div
          className="mall-modal-header"
          style={{ position: 'static', flexShrink: 0, background: 'var(--surface)' }}
        >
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void refetch()}
              disabled={isFetching}
              title="Refresh requests"
              style={{ padding: '6px 8px' }}
            >
              <RefreshCw size={14} className={isFetching ? 'spin' : ''} />
            </button>
            <button type="button" className="mall-modal-close" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Fixed Status Tabs */}
        <div
          style={{
            display: 'flex',
            gap: 8,
            padding: '10px 24px',
            borderBottom: '1px solid var(--border)',
            background: 'var(--surface)',
            flexWrap: 'wrap',
            flexShrink: 0,
          }}
        >
          {(['pending', 'approved', 'rejected', 'all'] as const).map((tab) => {
            const cnt = tabCounts[tab];
            const active = statusFilter === tab;
            return (
              <button
                key={tab}
                type="button"
                className={`btn btn-sm ${active ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => {
                  setStatusFilter(tab);
                  setRejectingId(null);
                  setRejectReason('');
                }}
                style={{ textTransform: 'capitalize' }}
              >
                {tab}
                {typeof cnt === 'number' && cnt > 0 ? ` (${cnt})` : ''}
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div
          className="shop-edit-body"
          style={{
            overflowY: 'auto',
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
            padding: '16px 24px',
          }}
        >
          {isLoading ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-secondary)' }}>
              Loading requests...
            </div>
          ) : requests.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-secondary)' }}>
              <Store size={36} style={{ opacity: 0.4, marginBottom: 8 }} />
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                No {statusFilter === 'all' ? '' : statusFilter} requests
              </div>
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
              const isRowBusy = activeId === req.id && (isApproving || isRejecting);
              const showSeparateSubmitter =
                req.submittedByName &&
                req.tenantName &&
                req.submittedByName.toLowerCase() !== req.tenantName.toLowerCase();

              return (
                <div
                  key={req.id}
                  style={{
                    border: '1px solid var(--border)',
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
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                            · {req.floorLabel}
                          </span>
                        )}
                        <span
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            padding: '2px 9px',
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
                      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                        Submitted by <strong>{req.tenantName}</strong>
                        {showSeparateSubmitter ? ` (${req.submittedByName})` : ''} ·{' '}
                        <Clock size={11} style={{ verticalAlign: 'middle' }} />{' '}
                        {new Date(req.updatedAt).toLocaleString()}
                      </div>
                    </div>
                  </div>

                  {/* Photo Diff (for pending photo changes) */}
                  {isPending && hasPhotoChange && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 14,
                        padding: 12,
                        borderRadius: 10,
                        border: '1px solid var(--border)',
                        background: 'var(--surface)',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>Current Photo</span>
                        <div
                          style={{
                            width: 112,
                            height: 64,
                            borderRadius: 8,
                            overflow: 'hidden',
                            border: '1px solid var(--border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: 'var(--bg-body, #0b1612)',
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
                            width: 112,
                            height: 64,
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

                  {/* Field Comparison (Pending) OR Submitted Summary (Approved/Rejected) */}
                  {isPending ? (
                    <div
                      style={{
                        borderRadius: 10,
                        background: 'var(--surface)',
                        border: '1px solid var(--border)',
                        overflow: 'hidden',
                      }}
                    >
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                        <thead>
                          <tr>
                            <th style={{ textAlign: 'left', padding: '7px 10px', width: 120 }}>Field</th>
                            <th style={{ textAlign: 'left', padding: '7px 10px' }}>Current</th>
                            <th style={{ textAlign: 'left', padding: '7px 10px' }}>Requested</th>
                          </tr>
                        </thead>
                        <tbody>
                          {COMPARE_FIELDS.map(({ key, label }) => {
                            const oldVal = cur[key] || '';
                            const newVal = req[key] || '';
                            if (!oldVal && !newVal) return null;
                            const changed = String(oldVal).trim() !== String(newVal).trim();
                            return (
                              <tr key={key} style={{ borderTop: '1px solid var(--border)' }}>
                                <td style={{ padding: '7px 10px', color: 'var(--text-secondary)', fontWeight: 600 }}>
                                  {label}
                                </td>
                                <td style={{ padding: '7px 10px', color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                                  {oldVal || '—'}
                                </td>
                                <td
                                  style={{
                                    padding: '7px 10px',
                                    color: changed ? 'var(--text-primary)' : 'var(--text-secondary)',
                                    fontWeight: changed ? 600 : 400,
                                    wordBreak: 'break-word',
                                    background: changed ? 'rgba(16, 185, 129, 0.08)' : 'transparent',
                                  }}
                                >
                                  {newVal || '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
                        gap: '8px 14px',
                        fontSize: '0.8rem',
                        padding: 12,
                        borderRadius: 10,
                        background: 'var(--surface)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {COMPARE_FIELDS.map(({ key, label }) => {
                        const val = req[key];
                        if (!val) return null;
                        return (
                          <div key={key} style={key === 'description' ? { gridColumn: '1 / -1' } : undefined}>
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
                              {label}
                            </div>
                            <div style={{ color: 'var(--text-primary)', wordBreak: 'break-word', marginTop: 2 }}>
                              {val}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Review Metadata for Approved/Rejected */}
                  {!isPending && (req.reviewedAt || req.reviewNote) && (
                    <div
                      style={{
                        fontSize: '0.78rem',
                        color: 'var(--text-secondary)',
                        padding: '8px 10px',
                        borderRadius: 8,
                        background:
                          req.status === 'rejected'
                            ? 'rgba(239, 68, 68, 0.08)'
                            : 'rgba(16, 185, 129, 0.08)',
                        border: `1px solid ${
                          req.status === 'rejected'
                            ? 'rgba(239, 68, 68, 0.28)'
                            : 'rgba(16, 185, 129, 0.28)'
                        }`,
                      }}
                    >
                      <strong>
                        {req.status === 'approved' ? 'Approved' : 'Declined'}
                        {req.reviewedByName ? ` by ${req.reviewedByName}` : ''}
                      </strong>
                      {req.reviewedAt ? ` · ${new Date(req.reviewedAt).toLocaleString()}` : ''}
                      {req.reviewNote ? ` — ${req.reviewNote}` : ''}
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
                              padding: '9px 12px',
                              borderRadius: 8,
                              border: '1px solid rgba(239, 68, 68, 0.5)',
                              background: 'var(--bg-body, var(--surface))',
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
                              disabled={isRowBusy}
                              onClick={() => {
                                setRejectingId(null);
                                setRejectReason('');
                              }}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={isRowBusy}
                              onClick={() => handleRejectConfirm(req)}
                              style={{
                                background: '#ef4444',
                                color: '#ffffff',
                                border: '1px solid #dc2626',
                              }}
                            >
                              <XCircle size={14} /> {isRowBusy ? 'Declining...' : 'Confirm Decline'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.4)' }}
                            disabled={isRowBusy}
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
                            disabled={isRowBusy}
                            onClick={() => handleApprove(req)}
                          >
                            <CheckCircle2 size={14} /> {isRowBusy ? 'Publishing...' : 'Approve & Publish'}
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

        {/* Fixed Footer */}
        <div
          className="mall-modal-footer"
          style={{ position: 'static', flexShrink: 0, background: 'var(--surface)' }}
        >
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
