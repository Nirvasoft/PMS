import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import '../MaintenancePage/MaintenancePage.css';
import { useState, useEffect } from 'react';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import {
  useGetPurchaseRequisitionsQuery, useSubmitPurchaseRequisitionMutation,
  useApprovePurchaseRequisitionMutation, useRejectPurchaseRequisitionMutation,
} from '../../../store/api/inventoryApi';
import {
  ClipboardList, Inbox, Send, CheckCircle2, XCircle,
  ShoppingCart, Clock, Eye, ChevronLeft, ChevronRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { formatCompactAmount } from '../../../utils/formatCurrency';

const PR_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'draft', label: 'Draft' },
      { value: 'submitted', label: 'Submitted' },
      { value: 'approved', label: 'Approved' },
      { value: 'rejected', label: 'Rejected' },
      { value: 'ordered', label: 'Ordered' },
    ],
  },
];

const STATUS_STYLE: Record<string, string> = {
  draft: 'open',
  submitted: 'in_progress',
  approved: 'completed',
  rejected: 'cancelled',
  ordered: 'completed',
};

const STATUS_ICON: Record<string, typeof Clock> = {
  draft: Clock,
  submitted: Send,
  approved: CheckCircle2,
  rejected: XCircle,
  ordered: ShoppingCart,
};

export default function PurchaseRequisitionsPage() {
  const [filters, setFilters] = useState({ status: '', page: 1, limit: 25 });
  const [detailPr, setDetailPr] = useState<any>(null);

  const filterProperty = useSelectedPropertyFilter();
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const properties = scopeData?.data || [];
  const activeProperty = properties.find((p: any) => p.id === filterProperty);
  const currency = activeProperty?.currency || 'MMK';

  useEffect(() => {
    setFilters(f => ({ ...f, page: 1 }));
  }, [filterProperty]);

  const { data: prData, isLoading } = useGetPurchaseRequisitionsQuery({
    propertyId: filterProperty || undefined,
    status: filters.status || undefined,
    page: filters.page,
    limit: filters.limit,
  });
  const [submitPr, { isLoading: submitting }] = useSubmitPurchaseRequisitionMutation();
  const [approvePr, { isLoading: approving }] = useApprovePurchaseRequisitionMutation();
  const [rejectPr, { isLoading: rejecting }] = useRejectPurchaseRequisitionMutation();

  const prs = prData?.data || [];
  const meta = prData?.meta;

  const handleSubmit = async (id: string) => {
    try {
      await submitPr(id).unwrap();
      toast.success('PR submitted for approval');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || _errObj.data?.message || 'Failed to submit');
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await approvePr(id).unwrap();
      toast.success('PR approved');
      setDetailPr(null);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || _errObj.data?.message || 'Failed to approve');
    }
  };

  const handleReject = async (id: string) => {
    try {
      await rejectPr(id).unwrap();
      toast.success('PR rejected');
      setDetailPr(null);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || _errObj.data?.message || 'Failed to reject');
    }
  };

  const formatCurrency = (val: any) => {
    if (!val) return '—';
    return `${currency} ${formatCompactAmount(val, { minDecimals: 2, maxDecimals: 2 })}`;
  };

  // Count by status
  const draftCount = prs.filter((p: any) => p.status === 'draft').length;
  const submittedCount = prs.filter((p: any) => p.status === 'submitted').length;

  return (
    <div className="maint-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg"><ClipboardList size={22} /></div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0 }}>Purchase Requisitions</h1>
              {activeProperty ? (
                <span className="maint-status completed" style={{ fontSize: '0.8rem', padding: '3px 10px', borderRadius: 8 }}>
                  🏢 {activeProperty.name}
                </span>
              ) : (
                <span className="maint-status open" style={{ fontSize: '0.8rem', padding: '3px 10px', borderRadius: 8, background: 'rgba(100,116,139,0.15)', color: 'var(--text-secondary)' }}>
                  🌐 All Properties
                </span>
              )}
            </div>
            <p>{meta?.total ?? prs.length} total</p>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="maint-stats-row">
        <div className="maint-stat-card blue">
          <div className="msc-icon"><ClipboardList size={18} /></div>
          <span className="msc-value">{meta?.total || prs.length}</span>
          <span className="msc-label">Total PRs</span>
        </div>
        <div className="maint-stat-card amber">
          <div className="msc-icon"><Clock size={18} /></div>
          <span className="msc-value">{draftCount}</span>
          <span className="msc-label">Draft</span>
        </div>
        <div className="maint-stat-card purple">
          <div className="msc-icon"><Send size={18} /></div>
          <span className="msc-value">{submittedCount}</span>
          <span className="msc-label">Pending Approval</span>
        </div>
      </div>

      {/* Filters */}
      <div className="maint-toolbar">
        <div className="filter-group">
          <AddFilterBar
            fields={PR_FILTER_FIELDS}
            values={{ status: filters.status }}
            onChange={(key, value) => {
              if (key === 'status') setFilters(f => ({ ...f, status: value, page: 1 }));
            }}
            onClearAll={() => setFilters(f => ({ ...f, status: '', page: 1 }))}
          />
        </div>
      </div>

      {/* Table */}
      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : prs.length === 0 ? (
        <div className="maint-empty">
          <Inbox size={40} />
          <p>No purchase requisitions found</p>
          <p style={{ fontSize: '12px', color: 'var(--text-tertiary)' }}>
            PRs are auto-generated when stock falls below reorder point
          </p>
        </div>
      ) : (
        <div className="maint-table-wrap">
          <TableScrollWrapper>
            <table className="maint-table">
              <thead>
                <tr>
                  <th>PR Number</th>
                  <th>Property</th>
                  <th>Items</th>
                  <th>Total Amount</th>
                  <th>Status</th>
                  <th>Requested By</th>
                  <th>Date</th>
                  <th style={{ width: 140, textAlign: 'center' }}></th>
                </tr>
              </thead>
              <tbody>
                {prs.map((pr: any) => {
                  const items = Array.isArray(pr.items) ? pr.items : [];
                  const StatusIcon = STATUS_ICON[pr.status] || Clock;
                  return (
                    <tr key={pr.id}>
                      <td>
                        <span className="cell-mono" style={{ fontWeight: 600, color: 'var(--primary)', cursor: 'pointer' }}
                          onClick={() => setDetailPr(pr)}>
                          {pr.prNumber}
                        </span>
                      </td>
                      <td><span className="cell-secondary">{pr.property?.name || '—'}</span></td>
                      <td>
                        <div className="pr-items-preview">
                          {items.slice(0, 2).map((item: any, i: number) => (
                            <span key={i} className="pr-item-tag">
                              {item.itemName || item.name}
                              <span className="pr-item-qty">×{item.qty}</span>
                            </span>
                          ))}
                          {items.length > 2 && (
                            <span className="pr-item-more">+{items.length - 2}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className="cell-mono" style={{ fontWeight: 600 }}>
                          {formatCurrency(pr.totalAmount)}
                        </span>
                      </td>
                      <td>
                        <span className={`maint-status ${STATUS_STYLE[pr.status] || 'open'}`}>
                          <StatusIcon size={12} />
                          {pr.status}
                        </span>
                      </td>
                      <td>
                        <span className="cell-secondary">
                          {pr.requestedBy?.profile
                            ? `${pr.requestedBy.profile.firstName} ${pr.requestedBy.profile.lastName}`
                            : pr.requestedBy?.email === 'system' ? '⚙️ Auto-generated' : '—'}
                        </span>
                      </td>
                      <td>
                        <span className="cell-secondary">
                          {new Date(pr.createdAt).toLocaleDateString()}
                        </span>
                      </td>
                      <td>
                        <div className="sla-row-actions">
                          <button className="btn btn-ghost btn-sm" title="View Details"
                            onClick={() => setDetailPr(pr)}>
                            <Eye size={14} />
                          </button>
                          <PermissionGuard permission="inventory-purchase-req.write">
                            {pr.status === 'draft' && (
                              <button className="btn btn-ghost btn-sm" title="Submit for Approval"
                                style={{ color: '#6366f1' }} disabled={submitting}
                                onClick={() => handleSubmit(pr.id)}>
                                <Send size={14} />
                              </button>
                            )}
                            {pr.status === 'submitted' && (
                              <>
                                <button className="btn btn-ghost btn-sm" title="Approve"
                                  style={{ color: '#22c55e' }} disabled={approving}
                                  onClick={() => handleApprove(pr.id)}>
                                  <CheckCircle2 size={14} />
                                </button>
                                <button className="btn btn-ghost btn-sm btn-danger-ghost" title="Reject"
                                  disabled={rejecting}
                                  onClick={() => handleReject(pr.id)}>
                                  <XCircle size={14} />
                                </button>
                              </>
                            )}
                          </PermissionGuard>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScrollWrapper>

          {meta && meta.total > 25 && (
            <div className="maint-pagination">
              <div className="pagination-left">
                <span className="page-info">{(filters.page - 1) * 25 + 1}–{Math.min(filters.page * 25, meta.total)} of {meta.total}</span>
              </div>
              <div className="maint-pagination-right">
                <button
                  className="maint-page-btn"
                  disabled={filters.page <= 1}
                  onClick={() => setFilters(f => ({ ...f, page: f.page - 1 }))}
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="maint-page-info">
                  Page {meta.page} of {meta.totalPages || 1}
                </span>
                <button
                  className="maint-page-btn"
                  disabled={filters.page >= (meta.totalPages || 1)}
                  onClick={() => setFilters(f => ({ ...f, page: f.page + 1 }))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PR Detail Modal */}
      {detailPr && (
        <div className="maint-modal-backdrop">
          <div className="maint-modal" style={{ maxWidth: '580px' }} onClick={(e) => e.stopPropagation()}>
            <div className="maint-modal-header">
              <h2>
                <span className="modal-icon"><ClipboardList size={18} /></span>
                {detailPr.prNumber}
              </h2>
              <button className="btn btn-ghost btn-sm" onClick={() => setDetailPr(null)}>
                <XCircle size={20} />
              </button>
            </div>
            <div className="maint-modal-body" style={{ padding: '0 24px 16px' }}>
              {/* Status + Meta */}
              <div className="pr-detail-meta">
                <div className="pr-meta-row">
                  <span className="pr-meta-label">Status</span>
                  <span className={`maint-status ${STATUS_STYLE[detailPr.status]}`}>
                    {detailPr.status}
                  </span>
                </div>
                <div className="pr-meta-row">
                  <span className="pr-meta-label">Property</span>
                  <span>{detailPr.property?.name || '—'}</span>
                </div>
                <div className="pr-meta-row">
                  <span className="pr-meta-label">Requested By</span>
                  <span>
                    {detailPr.requestedBy?.profile
                      ? `${detailPr.requestedBy.profile.firstName} ${detailPr.requestedBy.profile.lastName}`
                      : '⚙️ Auto-generated'}
                  </span>
                </div>
                {detailPr.approvedBy?.profile && (
                  <div className="pr-meta-row">
                    <span className="pr-meta-label">{detailPr.status === 'rejected' ? 'Rejected By' : 'Approved By'}</span>
                    <span>{detailPr.approvedBy.profile.firstName} {detailPr.approvedBy.profile.lastName}</span>
                  </div>
                )}
                <div className="pr-meta-row">
                  <span className="pr-meta-label">Date</span>
                  <span>{new Date(detailPr.createdAt).toLocaleString()}</span>
                </div>
                <div className="pr-meta-row">
                  <span className="pr-meta-label">Total Amount</span>
                  <span style={{ fontWeight: 700, fontSize: '15px' }}>
                    {formatCurrency(detailPr.totalAmount)}
                  </span>
                </div>
              </div>

              {/* Items Table */}
              <div style={{ marginTop: '16px' }}>
                <h4 style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>
                  Line Items ({(Array.isArray(detailPr.items) ? detailPr.items : []).length})
                </h4>
                <div className="pr-items-table">
                  <div className="pr-items-header">
                    <span>Item</span>
                    <span>Qty</span>
                    <span>Unit Cost</span>
                    <span>Total</span>
                  </div>
                  {(Array.isArray(detailPr.items) ? detailPr.items : []).map((item: any, idx: number) => (
                    <div key={idx} className="pr-items-row">
                      <span className="pr-item-name">{item.itemName || item.name || '—'}</span>
                      <span className="pr-item-qty-cell">{item.qty}</span>
                      <span className="pr-item-cost">{formatCurrency(item.unitCost)}</span>
                      <span className="pr-item-total">{formatCurrency((item.qty || 0) * (item.unitCost || 0))}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Notes */}
              {detailPr.notes && (
                <div className="pr-notes">
                  <strong>Notes:</strong> {detailPr.notes}
                </div>
              )}
            </div>

            {/* Footer Actions */}
            {(detailPr.status === 'draft' || detailPr.status === 'submitted') && (
              <PermissionGuard permission="inventory-purchase-req.write">
                <div className="maint-modal-footer">
                  {detailPr.status === 'draft' && (
                    <button className="btn btn-primary" disabled={submitting} onClick={() => {
                      handleSubmit(detailPr.id);
                      setDetailPr(null);
                    }}>Submit for Approval</button>
                  )}
                  {detailPr.status === 'submitted' && (
                    <>
                      <button className="btn btn-ghost" disabled={rejecting}
                        style={{ color: '#ef4444', borderColor: '#ef4444' }}
                        onClick={() => handleReject(detailPr.id)}>
                        <XCircle size={16} /> Reject
                      </button>
                      <button className="btn btn-primary" disabled={approving}
                        style={{ background: '#22c55e', borderColor: '#22c55e' }}
                        onClick={() => handleApprove(detailPr.id)}>
                        <CheckCircle2 size={16} /> Approve
                      </button>
                    </>
                  )}
                </div>
              </PermissionGuard>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
