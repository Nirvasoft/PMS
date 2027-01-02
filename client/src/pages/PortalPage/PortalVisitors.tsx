import { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  useGetPortalVisitorsQuery,
  usePreRegisterVisitorMutation,
  useCancelVisitorMutation,
} from '../../store/api/visitorsApi';
import { useGetPortalDashboardQuery } from '../../store/api/portalApi';
import { TableSkeletonRows } from '../../components/common/SkeletonLoaders';
import { SearchInput } from '../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../components/common/AddFilterBar';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import toast from 'react-hot-toast';
import { useConfirm } from '../../components/DialogProvider';
import {
  UserPlus,
  QrCode,
  Copy,
  Share2,
  X,
  ChevronLeft,
  ChevronRight,
  XCircle,
} from 'lucide-react';
import '../admin/BillingPage/BillingPage.css';

const VISITOR_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'pending', label: 'Pending' },
      { value: 'approved', label: 'Approved' },
      { value: 'checked_in', label: 'Checked In' },
      { value: 'checked_out', label: 'Checked Out' },
      { value: 'cancelled', label: 'Cancelled' },
    ],
  },
];

function mapVisitorStatusClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'checked_in':
      return 'paid';
    case 'pending':
      return 'partially_paid';
    case 'cancelled':
    case 'denied':
      return 'overdue';
    default:
      return 'draft';
  }
}

const PAGE_SIZE = 25;

export default function PortalVisitors() {
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [qrModal, setQrModal] = useState<{ visitorName: string; qrToken: string } | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const { data: dashboard } = useGetPortalDashboardQuery();
  const { data: result, isFetching } = useGetPortalVisitorsQuery({
    status: statusFilter || undefined,
    page,
    limit: PAGE_SIZE,
  });
  const [preRegister, { isLoading: isRegistering }] = usePreRegisterVisitorMutation();
  const [cancelVisitor] = useCancelVisitorMutation();
  const confirmDialog = useConfirm();

  const [form, setForm] = useState({
    visitorName: '',
    visitorMobile: '',
    visitorCompany: '',
    visitPurpose: '',
    validFrom: '',
    validTo: '',
    passType: 'single',
    vehiclePlate: '',
  });

  const visitors = useMemo(() => {
    const raw = (result?.data ?? []) as Array<Record<string, any>>;
    const q = search.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((v) => {
      const hay = `${v.visitorName || ''} ${v.visitorCompany || ''} ${v.visitorMobile || ''} ${v.vehiclePlate || ''} ${v.visitPurpose || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [result?.data, search]);

  const meta = result?.meta;
  const totalCount = meta?.total ?? visitors.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const closeForm = () => {
    setShowForm(false);
    setSubmitted(false);
    setForm({
      visitorName: '',
      visitorMobile: '',
      visitorCompany: '',
      visitPurpose: '',
      validFrom: '',
      validTo: '',
      passType: 'single',
      vehiclePlate: '',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!form.visitorName.trim() || !form.validFrom || !form.validTo) return;
    if (!dashboard?.property?.id || !dashboard?.unit?.id) return;
    try {
      await preRegister({
        propertyId: dashboard.property.id,
        hostUnitId: dashboard.unit.id,
        ...form,
        validFrom: new Date(form.validFrom).toISOString(),
        validTo: new Date(form.validTo).toISOString(),
      }).unwrap();
      toast.success('Visitor registered — QR pass created');
      closeForm();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to register visitor');
    }
  };

  const handleCancel = async (id: string) => {
    if (!(await confirmDialog('Cancel this visitor pass?', { danger: true, confirmText: 'Cancel Pass' }))) return;
    try {
      await cancelVisitor(id).unwrap();
      toast.success('Visitor pass cancelled');
    } catch {
      toast.error('Failed to cancel');
    }
  };

  const copyQrLink = (token: string) => {
    navigator.clipboard.writeText(`${window.location.origin}/visitor-pass/${token}`);
    toast.success('QR pass link copied');
  };

  const shareQrPass = async (visitorName: string, token: string) => {
    const url = `${window.location.origin}/visitor-pass/${token}`;
    const text = `Visitor Pass for ${visitorName}${dashboard?.property?.name ? ` at ${dashboard.property.name}` : ''}${dashboard?.unit?.unitNumber ? ` (Unit ${dashboard.unit.unitNumber})` : ''}`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'Visitor QR Pass', text, url });
        return;
      } catch (err: unknown) {
      const _errObj = (err ?? {}) as { name?: string };
        if (_errObj.name === 'AbortError') return;
      }
    }
    copyQrLink(token);
  };

  return (
    <div className="billing-page">
      {/* Header — identical to Main PMS */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <UserPlus size={22} />
          </div>
          <div>
            <h1>Visitors</h1>
            <p>{totalCount} total</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--primary"
            onClick={() => setShowForm(true)}
          >
            New
          </button>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/portal')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Toolbar: Search + Add Filter */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput
            id="portal-visitors-search"
            value={search}
            onChange={setSearch}
          />
          <AddFilterBar
            fields={VISITOR_FILTER_FIELDS}
            values={{ status: statusFilter }}
            onChange={(key, value) => {
              if (key === 'status') {
                setStatusFilter(value);
                setPage(1);
              }
            }}
            onClearAll={() => {
              setStatusFilter('');
              setPage(1);
            }}
          />
        </div>
      </div>

      {/* Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table portal-mobile-cards">
            <thead>
              <tr>
                <th style={{ minWidth: 170 }}>Visitor</th>
                <th style={{ width: 135 }}>Mobile</th>
                <th style={{ width: 155 }}>Valid From</th>
                <th style={{ width: 155 }}>Valid To</th>
                <th style={{ width: 120 }}>Vehicle</th>
                <th className="text-center" style={{ width: 120 }}>Status</th>
                <th className="text-right" style={{ width: 190 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {isFetching && visitors.length === 0 ? (
                <TableSkeletonRows columns={7} />
              ) : visitors.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="billing-empty">No visitors found.</div>
                  </td>
                </tr>
              ) : (
                visitors.map((v) => (
                  <tr key={v.id}>
                    <td className="pmc-primary">
                      <div className="cell-primary">{v.visitorName}</div>
                      {v.visitorCompany && (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{v.visitorCompany}</div>
                      )}
                    </td>
                    <td data-label="Mobile">{v.visitorMobile || <span className="text-muted">—</span>}</td>
                    <td data-label="Valid From">
                      <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                        {v.validFrom ? format(new Date(v.validFrom), 'dd MMM yyyy, HH:mm') : '—'}
                      </div>
                    </td>
                    <td data-label="Valid To">
                      <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                        {v.validTo ? format(new Date(v.validTo), 'dd MMM yyyy, HH:mm') : '—'}
                      </div>
                    </td>
                    <td data-label="Vehicle">{v.vehiclePlate || <span className="text-muted">—</span>}</td>
                    <td className="text-center pmc-status">
                      <span className={`inv-status inv-status--${mapVisitorStatusClass(v.status)}`}>
                        {(v.status || 'pending').replace('_', ' ')}
                      </span>
                    </td>
                    <td className="text-right pmc-actions">
                      {['approved', 'pending'].includes(v.status) ? (
                        <div className="portal-row-actions">
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--outline"
                            style={{ height: 26, padding: '0 8px', fontSize: '0.74rem' }}
                            onClick={() => setQrModal({ visitorName: v.visitorName, qrToken: v.qrToken })}
                            title="Show QR Pass"
                          >
                            <QrCode size={12} /> QR
                          </button>
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--outline"
                            style={{ height: 26, padding: '0 8px', fontSize: '0.74rem' }}
                            onClick={() => copyQrLink(v.qrToken)}
                            title="Copy Pass Link"
                          >
                            <Copy size={12} />
                          </button>
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--danger"
                            style={{ height: 26, padding: '0 8px', fontSize: '0.74rem' }}
                            onClick={() => handleCancel(v.id)}
                            title="Cancel Pass"
                          >
                            <XCircle size={12} />
                          </button>
                        </div>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        {totalCount > PAGE_SIZE && (
          <div className="billing-pagination">
            <div className="pagination-left">
              <span className="page-info">
                {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, totalCount)} of {totalCount}
              </span>
            </div>
            <div className="page-btns">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} title="Previous page">
                <ChevronLeft size={15} />
              </button>
              <span className="page-num-display">
                Page {page} of {totalPages}
              </span>
              <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} title="Next page">
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Pre-Register Visitor Modal */}
      {showForm && createPortal(
        <div className="portal-inv-overlay" onClick={closeForm}>
          <div className="portal-inv-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <UserPlus size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Pre-Register Visitor</h2>
                  </div>
                  <p className="portal-inv-modal-sub">Issue a visitor QR pass for building entry</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={closeForm} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmit} noValidate>
              <div className="portal-inv-modal-body">
                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Visitor Name <span style={{ color: '#ef4444' }}>*</span></label>
                    <input
                      type="text"
                      value={form.visitorName}
                      onChange={(e) => setForm((f) => ({ ...f, visitorName: e.target.value }))}
                      placeholder="Full name"
                      autoFocus
                    />
                    {submitted && !form.visitorName.trim() && (
                      <span style={{ fontSize: '0.74rem', color: '#f87171' }}>Visitor name is required</span>
                    )}
                  </div>
                  <div className="portal-modal-field">
                    <label>Mobile</label>
                    <input
                      type="text"
                      value={form.visitorMobile}
                      onChange={(e) => setForm((f) => ({ ...f, visitorMobile: e.target.value }))}
                      placeholder="Phone number"
                    />
                  </div>
                </div>

                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Company</label>
                    <input
                      type="text"
                      value={form.visitorCompany}
                      onChange={(e) => setForm((f) => ({ ...f, visitorCompany: e.target.value }))}
                      placeholder="Optional"
                    />
                  </div>
                  <div className="portal-modal-field">
                    <label>Purpose</label>
                    <input
                      type="text"
                      value={form.visitPurpose}
                      onChange={(e) => setForm((f) => ({ ...f, visitPurpose: e.target.value }))}
                      placeholder="e.g. Delivery, Guest"
                    />
                  </div>
                </div>

                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Valid From <span style={{ color: '#ef4444' }}>*</span></label>
                    <input
                      type="datetime-local"
                      value={form.validFrom}
                      onChange={(e) => setForm((f) => ({ ...f, validFrom: e.target.value }))}
                    />
                  </div>
                  <div className="portal-modal-field">
                    <label>Valid To <span style={{ color: '#ef4444' }}>*</span></label>
                    <input
                      type="datetime-local"
                      value={form.validTo}
                      onChange={(e) => setForm((f) => ({ ...f, validTo: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Pass Type</label>
                    <select
                      value={form.passType}
                      onChange={(e) => setForm((f) => ({ ...f, passType: e.target.value }))}
                    >
                      <option value="single">Single Visit</option>
                      <option value="recurring">Recurring</option>
                      <option value="multi_day">Multi-Day</option>
                    </select>
                  </div>
                  <div className="portal-modal-field">
                    <label>Vehicle Plate</label>
                    <input
                      type="text"
                      value={form.vehiclePlate}
                      onChange={(e) => setForm((f) => ({ ...f, vehiclePlate: e.target.value }))}
                      placeholder="Optional"
                    />
                  </div>
                </div>
              </div>

              <div className="portal-inv-modal-foot">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeForm}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={isRegistering}>
                  {isRegistering ? 'Registering…' : 'Create QR Pass'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}

      {/* #12 Shareable Visitor Pass QR Card Modal */}
      {qrModal && createPortal(
        <div className="portal-inv-overlay" onClick={() => setQrModal(null)}>
          <div className="portal-inv-modal" style={{ maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <QrCode size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Visitor QR Pass</h2>
                  </div>
                  <p className="portal-inv-modal-sub">{qrModal.visitorName}</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={() => setQrModal(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="portal-inv-modal-body" style={{ alignItems: 'center', textAlign: 'center' }}>
              <div className="portal-qr-pass-card">
                <div className="portal-qr-pass-top">
                  <span className="portal-qr-pass-prop">{dashboard?.property?.name || 'Tenant Portal'}</span>
                  {dashboard?.unit?.unitNumber && (
                    <span className="portal-qr-pass-unit">Unit {dashboard.unit.unitNumber}</span>
                  )}
                </div>
                <div className="portal-qr-pass-code-box">
                  <QrCode size={126} strokeWidth={1.1} style={{ color: '#064e3b' }} />
                </div>
                <div className="portal-qr-pass-name">{qrModal.visitorName}</div>
                <div className="portal-qr-pass-token">{qrModal.qrToken}</div>
              </div>
            </div>
            <div className="portal-inv-modal-foot">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setQrModal(null)}>
                Close
              </button>
              <button type="button" className="pms-act-btn pms-act-btn--accent-soft" onClick={() => copyQrLink(qrModal.qrToken)}>
                <Copy size={13} /> Copy Link
              </button>
              <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => shareQrPass(qrModal.visitorName, qrModal.qrToken)}>
                <Share2 size={13} /> Share Pass
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
