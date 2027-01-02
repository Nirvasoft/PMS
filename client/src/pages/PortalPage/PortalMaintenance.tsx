import { useState, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  useGetPortalMaintenanceTicketsQuery,
  useSubmitPortalMaintenanceMutation,
  useRatePortalTicketMutation,
} from '../../store/api/portalApi';
import { TableSkeletonRows } from '../../components/common/SkeletonLoaders';
import { SearchInput } from '../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../components/common/AddFilterBar';
import {
  SortHeaderButton,
  cycleSortState,
  getAriaSort,
  type SortState,
} from '../../components/common/SortHeaderButton';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import toast from 'react-hot-toast';
import { Wrench, X, Star } from 'lucide-react';
import { useSelectedPortalUnitId } from '../../utils/portalActiveUnit';
import '../admin/BillingPage/BillingPage.css';

const PRIORITY_LABELS: Record<string, string> = {
  P1: 'Critical',
  P2: 'High',
  P3: 'Medium',
  P4: 'Low',
};

const FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'open', label: 'Open' },
      { value: 'assigned', label: 'Assigned' },
      { value: 'in_progress', label: 'In Progress' },
      { value: 'on_hold', label: 'On Hold' },
      { value: 'resolved', label: 'Resolved' },
      { value: 'closed', label: 'Closed' },
    ],
  },
  {
    key: 'priority',
    label: 'Priority',
    options: [
      { value: 'P1', label: 'Critical (P1)' },
      { value: 'P2', label: 'High (P2)' },
      { value: 'P3', label: 'Medium (P3)' },
      { value: 'P4', label: 'Low (P4)' },
    ],
  },
];

type MaintSortField = 'ticketNumber' | 'title' | 'priority' | 'status' | 'createdAt';

function mapStatusClass(status: string): string {
  switch (status) {
    case 'resolved':
    case 'closed':
      return 'paid';
    case 'cancelled':
      return 'overdue';
    case 'on_hold':
      return 'partially_paid';
    case 'assigned':
    case 'in_progress':
      return 'sent';
    default:
      return 'issued';
  }
}

function mapPriorityClass(priority: string): string {
  switch (priority) {
    case 'P1':
      return 'overdue';
    case 'P2':
      return 'partially_paid';
    case 'P3':
      return 'issued';
    default:
      return 'draft';
  }
}

export default function PortalMaintenance() {
  const location = useLocation();
  const navigate = useNavigate();
  const [showForm, setShowForm] = useState(!!(location.state as any)?.showForm);
  const [selectedTicket, setSelectedTicket] = useState<Record<string, any> | null>(null);
  const [ratingTicket, setRatingTicket] = useState<string | null>(null);
  const [ratingValue, setRatingValue] = useState(0);
  const [ratingComment, setRatingComment] = useState('');

  // Filters & sort
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<MaintSortField> | null>({
    field: 'createdAt',
    order: 'desc',
  });

  // Form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('P3');
  const [locationDetail, setLocationDetail] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const selectedUnitId = useSelectedPortalUnitId();
  const { data: tickets, isFetching } = useGetPortalMaintenanceTicketsQuery(selectedUnitId ? { unitId: selectedUnitId } : undefined);
  const [submitRequest, { isLoading: submitting }] = useSubmitPortalMaintenanceMutation();
  const [rateTicket, { isLoading: rating }] = useRatePortalTicketMutation();

  const handleToggleSort = (field: MaintSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const filteredTickets = useMemo(() => {
    const raw = [...((tickets ?? []) as Array<Record<string, any>>)];
    const q = search.trim().toLowerCase();
    const list = raw.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (q) {
        const hay = `${t.ticketNumber || ''} ${t.title || ''} ${t.description || ''} ${t.status || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!sortState) return list;
    const dir = sortState.order === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      switch (sortState.field) {
        case 'ticketNumber':
          return String(a.ticketNumber || '').localeCompare(String(b.ticketNumber || '')) * dir;
        case 'title':
          return String(a.title || '').localeCompare(String(b.title || '')) * dir;
        case 'priority':
          return String(a.priority || '').localeCompare(String(b.priority || '')) * dir;
        case 'status':
          return String(a.status || '').localeCompare(String(b.status || '')) * dir;
        case 'createdAt':
          return (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()) * dir;
        default:
          return 0;
      }
    });
    return list;
  }, [tickets, search, statusFilter, priorityFilter, sortState]);

  const closeForm = () => {
    setShowForm(false);
    setSubmitted(false);
    setTitle('');
    setDescription('');
    setPriority('P3');
    setLocationDetail('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!title.trim() || !description.trim()) return;
    try {
      await submitRequest({
        title: title.trim(),
        description: description.trim(),
        priority,
        locationDetail: locationDetail.trim() || undefined,
        unitId: selectedUnitId,
      }).unwrap();
      toast.success('Maintenance request submitted');
      closeForm();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to submit request');
    }
  };

  const handleRate = async () => {
    if (!ratingTicket || ratingValue === 0) return;
    try {
      await rateTicket({ id: ratingTicket, rating: ratingValue, comment: ratingComment.trim() || undefined }).unwrap();
      toast.success('Thank you for your feedback');
      setRatingTicket(null);
      setRatingValue(0);
      setRatingComment('');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to submit rating');
    }
  };

  return (
    <div className="billing-page">
      {/* Header — identical to Main PMS */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Wrench size={22} />
          </div>
          <div>
            <h1>Maintenance Requests</h1>
            <p>{filteredTickets.length} total</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--primary"
            onClick={() => setShowForm(true)}
            id="portal-new-request-btn"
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
            id="portal-maint-search"
            value={search}
            onChange={setSearch}
          />
          <AddFilterBar
            fields={FILTER_FIELDS}
            values={{ status: statusFilter, priority: priorityFilter }}
            onChange={(key, value) => {
              if (key === 'status') setStatusFilter(value);
              else if (key === 'priority') setPriorityFilter(value);
            }}
            onClearAll={() => {
              setStatusFilter('');
              setPriorityFilter('');
            }}
          />
        </div>
      </div>

      {/* #9 1-Tap Horizontal Scrollable Status Filter Pills */}
      <div className="portal-status-pills" role="tablist" aria-label="Filter maintenance requests by status">
        {[
          { value: '', label: 'All' },
          { value: 'open', label: 'Open' },
          { value: 'assigned', label: 'Assigned' },
          { value: 'in_progress', label: 'In Progress' },
          { value: 'resolved', label: 'Resolved' },
          { value: 'closed', label: 'Closed' },
        ].map((pill) => (
          <button
            key={pill.value || 'all'}
            type="button"
            role="tab"
            aria-selected={statusFilter === pill.value}
            className={`portal-status-pill${statusFilter === pill.value ? ' active' : ''}`}
            onClick={() => setStatusFilter(pill.value)}
          >
            {pill.label}
          </button>
        ))}
      </div>

      {/* Standard PMS Table */}
      <div className="billing-table-wrap" id="portal-ticket-list">
        <TableScrollWrapper>
          <table className="billing-table portal-mobile-cards">
            <thead>
              <tr>
                <th
                  style={{ width: 155 }}
                  aria-sort={getAriaSort(sortState?.field === 'ticketNumber' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Ticket #"
                    order={sortState?.field === 'ticketNumber' ? sortState.order : null}
                    onClick={() => handleToggleSort('ticketNumber')}
                    kind="text"
                    align="left"
                  />
                </th>
                <th aria-sort={getAriaSort(sortState?.field === 'title' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Title"
                    order={sortState?.field === 'title' ? sortState.order : null}
                    onClick={() => handleToggleSort('title')}
                    kind="text"
                    align="left"
                  />
                </th>
                <th
                  className="text-center"
                  style={{ width: 120 }}
                  aria-sort={getAriaSort(sortState?.field === 'priority' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Priority"
                    order={sortState?.field === 'priority' ? sortState.order : null}
                    onClick={() => handleToggleSort('priority')}
                    kind="text"
                    align="center"
                  />
                </th>
                <th
                  className="text-center"
                  style={{ width: 130 }}
                  aria-sort={getAriaSort(sortState?.field === 'status' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Status"
                    order={sortState?.field === 'status' ? sortState.order : null}
                    onClick={() => handleToggleSort('status')}
                    kind="text"
                    align="center"
                  />
                </th>
                <th
                  style={{ width: 130 }}
                  aria-sort={getAriaSort(sortState?.field === 'createdAt' ? sortState.order : null)}
                >
                  <SortHeaderButton
                    label="Created"
                    order={sortState?.field === 'createdAt' ? sortState.order : null}
                    onClick={() => handleToggleSort('createdAt')}
                    kind="date"
                    align="left"
                  />
                </th>
                <th className="text-right" style={{ width: 130 }}>
                  Rating
                </th>
              </tr>
            </thead>
            <tbody>
              {isFetching && filteredTickets.length === 0 ? (
                <TableSkeletonRows columns={6} />
              ) : filteredTickets.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="billing-empty">No maintenance requests found.</div>
                  </td>
                </tr>
              ) : (
                filteredTickets.map((t) => (
                  <tr
                    key={t.id}
                    data-status={t.status || 'open'}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedTicket(t)}
                  >
                    <td className="pmc-primary">
                      <span
                        className="user-name-link"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTicket(t);
                        }}
                      >
                        {t.ticketNumber}
                      </span>
                    </td>
                    <td data-label="Title">
                      <div className="cell-primary portal-cell-ellipsis" title={t.title}>
                        {t.title}
                      </div>
                    </td>
                    <td className="text-center" data-label="Priority">
                      <span className={`inv-status inv-status--${mapPriorityClass(t.priority)}`}>
                        {PRIORITY_LABELS[t.priority] || t.priority}
                      </span>
                    </td>
                    <td className="text-center pmc-status">
                      <span className={`inv-status inv-status--${mapStatusClass(t.status)}`}>
                        {(t.status || '').replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td data-label="Created">
                      <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                        {t.createdAt ? format(new Date(t.createdAt), 'dd MMM yyyy') : '—'}
                      </div>
                    </td>
                    <td className="text-right" data-label="Rating" onClick={(e) => e.stopPropagation()}>
                      {t.rating ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                          {Array.from({ length: 5 }).map((_, i) => (
                            <Star
                              key={i}
                              size={13}
                              fill={i < t.rating ? 'var(--warning)' : 'none'}
                              color={i < t.rating ? 'var(--warning)' : 'var(--text-muted)'}
                            />
                          ))}
                        </div>
                      ) : ['resolved', 'closed'].includes(t.status) ? (
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--outline"
                          style={{ height: 26, padding: '0 9px', fontSize: '0.74rem' }}
                          onClick={() => setRatingTicket(t.id)}
                        >
                          <Star size={12} /> Rate
                        </button>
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
      </div>

      {/* Submit Maintenance Request Modal */}
      {showForm && (
        <div className="portal-inv-overlay" onClick={closeForm}>
          <div
            className="portal-inv-modal"
            id="portal-maintenance-form"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="portal-maint-create-title"
          >
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Wrench size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2 id="portal-maint-create-title">New Maintenance Request</h2>
                  </div>
                  <p className="portal-inv-modal-sub">Report a repair or service issue in your unit</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={closeForm} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmit} noValidate>
              <div className="portal-inv-modal-body">
                <div className="portal-modal-field">
                  <label>
                    Title <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., AC not cooling in bedroom"
                    className={submitted && !title.trim() ? 'input-error' : ''}
                    autoFocus
                  />
                  {submitted && !title.trim() && (
                    <span style={{ fontSize: '0.74rem', color: '#f87171' }}>Title is required</span>
                  )}
                </div>

                <div className="portal-modal-row">
                  <div className="portal-modal-field">
                    <label>Priority</label>
                    <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                      <option value="P1">Critical (P1)</option>
                      <option value="P2">High (P2)</option>
                      <option value="P3">Medium (P3)</option>
                      <option value="P4">Low (P4)</option>
                    </select>
                  </div>
                  <div className="portal-modal-field">
                    <label>Location</label>
                    <input
                      value={locationDetail}
                      onChange={(e) => setLocationDetail(e.target.value)}
                      placeholder="e.g., Master bedroom"
                    />
                  </div>
                </div>

                <div className="portal-modal-field">
                  <label>
                    Description <span style={{ color: '#ef4444' }}>*</span>
                  </label>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={4}
                    placeholder="Describe the issue in detail…"
                    className={submitted && !description.trim() ? 'input-error' : ''}
                  />
                  {submitted && !description.trim() && (
                    <span style={{ fontSize: '0.74rem', color: '#f87171' }}>Description is required</span>
                  )}
                </div>
              </div>

              <div className="portal-inv-modal-foot">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeForm}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={submitting}>
                  {submitting ? 'Submitting…' : 'Submit Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Ticket Detail Modal */}
      {selectedTicket && (
        <div className="portal-inv-overlay" onClick={() => setSelectedTicket(null)}>
          <div
            className="portal-inv-modal"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Wrench size={18} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="portal-inv-modal-title-row">
                    <h2>{selectedTicket.ticketNumber}</h2>
                    <span className={`inv-status inv-status--${mapStatusClass(selectedTicket.status)}`}>
                      {(selectedTicket.status || '').replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="portal-inv-modal-sub">{selectedTicket.title}</p>
                </div>
              </div>
              <button
                type="button"
                className="portal-inv-modal-close"
                onClick={() => setSelectedTicket(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="portal-inv-modal-body">
              {/* #11 Maintenance Ticket Progress Stepper */}
              {(() => {
                const st = String(selectedTicket.status || 'open').toLowerCase();
                const stepIdx =
                  st === 'resolved' || st === 'closed'
                    ? 3
                    : st === 'in_progress' || st === 'on_hold'
                      ? 2
                      : st === 'assigned'
                        ? 1
                        : 0;
                const steps = ['Submitted', 'Assigned', 'In Progress', 'Resolved'];
                return (
                  <div className="portal-stepper-card">
                    <div className="portal-stepper">
                      {steps.map((label, idx) => (
                        <div
                          key={label}
                          className={`portal-step${idx <= stepIdx ? ' is-done' : ''}${idx === stepIdx ? ' is-current' : ''}`}
                        >
                          <span className="portal-step-dot">{idx + 1}</span>
                          <span className="portal-step-label">{label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="portal-inv-meta-grid">
                <div className="portal-inv-meta-cell">
                  <span className="portal-inv-meta-label">Priority</span>
                  <span className="portal-inv-meta-val">
                    {PRIORITY_LABELS[selectedTicket.priority] || selectedTicket.priority || '—'}
                  </span>
                </div>
                <div className="portal-inv-meta-cell">
                  <span className="portal-inv-meta-label">Created</span>
                  <span className="portal-inv-meta-val">
                    {selectedTicket.createdAt ? format(new Date(selectedTicket.createdAt), 'dd MMM yyyy') : '—'}
                  </span>
                </div>
                <div className="portal-inv-meta-cell">
                  <span className="portal-inv-meta-label">Category</span>
                  <span className="portal-inv-meta-val">{selectedTicket.category?.name || 'General'}</span>
                </div>
              </div>

              {selectedTicket.description && (
                <div className="portal-inv-desc-box">{selectedTicket.description}</div>
              )}

              {selectedTicket.photos?.length > 0 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {selectedTicket.photos.map((p: any) => (
                    <img
                      key={p.id}
                      src={p.url}
                      alt=""
                      style={{
                        width: 76,
                        height: 76,
                        objectFit: 'cover',
                        borderRadius: 8,
                        border: '1px solid var(--border)',
                      }}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="portal-inv-modal-foot">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--outline"
                onClick={() => setSelectedTicket(null)}
              >
                Close
              </button>
              {['resolved', 'closed'].includes(selectedTicket.status) && !selectedTicket.rating && (
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  onClick={() => {
                    const tid = selectedTicket.id;
                    setSelectedTicket(null);
                    setRatingTicket(tid);
                  }}
                >
                  <Star size={13} /> Rate Service
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Rating Modal */}
      {ratingTicket && (
        <div className="portal-inv-overlay" onClick={() => setRatingTicket(null)}>
          <div
            className="portal-inv-modal"
            style={{ maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Star size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Rate Service</h2>
                  </div>
                  <p className="portal-inv-modal-sub">How was your maintenance experience?</p>
                </div>
              </div>
              <button
                type="button"
                className="portal-inv-modal-close"
                onClick={() => setRatingTicket(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="portal-inv-modal-body">
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8, padding: '6px 0' }}>
                {Array.from({ length: 5 }).map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    className="portal-star-btn"
                    onClick={() => setRatingValue(i + 1)}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}
                  >
                    <Star
                      size={30}
                      fill={i < ratingValue ? 'var(--warning)' : 'none'}
                      color={i < ratingValue ? 'var(--warning)' : 'var(--text-muted)'}
                    />
                  </button>
                ))}
              </div>
              <div className="portal-modal-field">
                <label>Comment (optional)</label>
                <textarea
                  value={ratingComment}
                  onChange={(e) => setRatingComment(e.target.value)}
                  rows={3}
                  placeholder="Tell us about your experience…"
                />
              </div>
            </div>

            <div className="portal-inv-modal-foot">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--outline"
                onClick={() => setRatingTicket(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                disabled={rating || ratingValue === 0}
                onClick={handleRate}
              >
                {rating ? 'Submitting…' : 'Submit Rating'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
