import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { useGetMoveRequestsQuery, useSubmitMoveRequestMutation } from '../../store/api/communityApi';
import { TableSkeletonRows } from '../../components/common/SkeletonLoaders';
import { SearchInput } from '../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../components/common/AddFilterBar';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import toast from 'react-hot-toast';
import { Truck, X } from 'lucide-react';
import '../admin/BillingPage/BillingPage.css';
import { formatLocalIsoDate } from '../../utils/formatDate';

const MOVE_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'requestType',
    label: 'Type',
    options: [
      { value: 'move_in', label: 'Move In' },
      { value: 'move_out', label: 'Move Out' },
    ],
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'pending', label: 'Pending' },
      { value: 'approved', label: 'Approved' },
      { value: 'completed', label: 'Completed' },
      { value: 'rejected', label: 'Rejected' },
    ],
  },
];

function mapMoveStatusClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'completed':
      return 'paid';
    case 'rejected':
      return 'overdue';
    case 'pending':
      return 'partially_paid';
    default:
      return 'draft';
  }
}

export default function PortalMoveRequests() {
  const navigate = useNavigate();
  const [showForm, setShowForm] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [form, setForm] = useState({
    requestType: 'move_in',
    requestedDate: '',
    preferredTime: '',
    depositAmount: '',
    notes: '',
  });

  const { data: requests, isFetching } = useGetMoveRequestsQuery();
  const [submitRequest, { isLoading: isSubmitting }] = useSubmitMoveRequestMutation();

  const filtered = useMemo(() => {
    const raw = (requests ?? []) as Array<Record<string, any>>;
    const q = search.trim().toLowerCase();
    return raw.filter((r) => {
      if (typeFilter && r.requestType !== typeFilter) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.requestType || ''} ${r.notes || ''} ${r.status || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requests, search, typeFilter, statusFilter]);

  const closeForm = () => {
    setShowForm(false);
    setSubmitted(false);
    setForm({ requestType: 'move_in', requestedDate: '', preferredTime: '', depositAmount: '', notes: '' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!form.requestedDate) return;
    try {
      await submitRequest({
        requestType: form.requestType,
        requestedDate: form.requestedDate,
        preferredTime: form.preferredTime || undefined,
        depositAmount: form.depositAmount ? parseFloat(form.depositAmount) : undefined,
        notes: form.notes.trim() || undefined,
      }).unwrap();
      toast.success('Move request submitted');
      closeForm();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to submit');
    }
  };

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Truck size={22} />
          </div>
          <div>
            <h1>Move Requests</h1>
            <p>{filtered.length} total</p>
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

      {/* Toolbar */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput
            id="portal-move-search"
            value={search}
            onChange={setSearch}
          />
          <AddFilterBar
            fields={MOVE_FILTER_FIELDS}
            values={{ requestType: typeFilter, status: statusFilter }}
            onChange={(key, value) => {
              if (key === 'requestType') setTypeFilter(value);
              else if (key === 'status') setStatusFilter(value);
            }}
            onClearAll={() => {
              setTypeFilter('');
              setStatusFilter('');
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
                <th style={{ width: 130 }}>Type</th>
                <th style={{ width: 140 }}>Requested Date</th>
                <th style={{ width: 120 }}>Preferred Time</th>
                <th className="text-right" style={{ width: 130 }}>Deposit</th>
                <th>Notes</th>
                <th className="text-center" style={{ width: 120 }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {isFetching && filtered.length === 0 ? (
                <TableSkeletonRows columns={6} />
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="billing-empty">No move requests found.</div>
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id}>
                    <td className="pmc-primary">
                      <span className="cell-primary">
                        {r.requestType === 'move_in' ? 'Move In' : 'Move Out'}
                      </span>
                    </td>
                    <td data-label="Requested Date">
                      <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                        {r.requestedDate ? format(new Date(r.requestedDate), 'dd MMM yyyy') : '—'}
                      </div>
                    </td>
                    <td data-label="Preferred Time">{r.preferredTime || <span className="text-muted">—</span>}</td>
                    <td className="text-right" data-label="Deposit">
                      {r.depositAmount ? (
                        <span className="cell-amount">
                          {Number(r.depositAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td data-label="Notes">
                      <span className="portal-cell-ellipsis" title={r.notes || ''}>
                        {r.notes || <span className="text-muted">—</span>}
                      </span>
                    </td>
                    <td className="text-center pmc-status">
                      <span className={`inv-status inv-status--${mapMoveStatusClass(r.status)}`}>
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* New Move Request Modal */}
      {showForm && (
        <div className="portal-inv-overlay" onClick={closeForm}>
          <div className="portal-inv-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Truck size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>New Move Request</h2>
                  </div>
                  <p className="portal-inv-modal-sub">Schedule a move-in or move-out date</p>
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
                    <label>Request Type <span style={{ color: '#ef4444' }}>*</span></label>
                    <select
                      value={form.requestType}
                      onChange={(e) => setForm((f) => ({ ...f, requestType: e.target.value }))}
                    >
                      <option value="move_in">Move In</option>
                      <option value="move_out">Move Out</option>
                    </select>
                  </div>
                  <div className="portal-modal-field">
                    <label>Requested Date <span style={{ color: '#ef4444' }}>*</span></label>
                    <input
                      type="date"
                      value={form.requestedDate}
                      min={formatLocalIsoDate()}
                      onChange={(e) => setForm((f) => ({ ...f, requestedDate: e.target.value }))}
                    />
                    {submitted && !form.requestedDate && (
                      <span style={{ fontSize: '0.74rem', color: '#f87171' }}>Date is required</span>
                    )}
                  </div>
                </div>

                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Preferred Time</label>
                    <input
                      type="time"
                      value={form.preferredTime}
                      onChange={(e) => setForm((f) => ({ ...f, preferredTime: e.target.value }))}
                    />
                  </div>
                  <div className="portal-modal-field">
                    <label>Deposit Amount</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.depositAmount}
                      onChange={(e) => setForm((f) => ({ ...f, depositAmount: e.target.value }))}
                      placeholder="0.00"
                    />
                  </div>
                </div>

                <div className="portal-modal-field">
                  <label>Notes</label>
                  <textarea
                    rows={3}
                    value={form.notes}
                    maxLength={1000}
                    onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                    placeholder="e.g., Large furniture, elevator booking needed"
                  />
                </div>
              </div>

              <div className="portal-inv-modal-foot">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeForm}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={isSubmitting}>
                  {isSubmitting ? 'Submitting…' : 'Submit Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
