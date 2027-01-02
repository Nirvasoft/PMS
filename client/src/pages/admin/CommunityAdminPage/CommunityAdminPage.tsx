import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import {
  useGetAdminAnnouncementsQuery,
  useCreateAnnouncementMutation,
  useUpdateAnnouncementMutation,
  useDeleteAnnouncementMutation,
  useGetAdminPollsQuery,
  useCreatePollMutation,
  useClosePollMutation,
  useDeletePollMutation,
  useGetAdminComplaintsQuery,
  useRespondToComplaintMutation,
  useGetAdminMoveRequestsQuery,
  useApproveMoveRequestMutation,
  useRejectMoveRequestMutation,
} from '../../../store/api/communityApi';
import { useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  Megaphone,
  BarChart3,
  MessageSquareWarning,
  Truck,
  Plus,
  X,
  Pin,
  Send,
  CheckCircle2,
  Clock,
  AlertCircle,
  MessageSquare,
  Loader2,
  Star,
  ChevronLeft,
  ChevronRight,
  Trash2,
  XCircle,
  Ban,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import {
  SortHeaderButton,
  cycleSortState,
  getAriaSort,
  type SortState,
} from '../../../components/common/SortHeaderButton';
import {
  useTableSettings,
  TableSettingsButton,
  type TableColumnDef,
  type UseTableSettingsResult,
} from '../../../components/common/TableSettings';
import { useConfirm } from '../../../components/DialogProvider';
import '../LeasesPage/LeaseListPage.css';

type Tab = 'announcements' | 'polls' | 'complaints' | 'moves';

const ANNOUNCEMENT_COLUMNS: TableColumnDef[] = [
  { key: 'title', label: 'Title', required: true },
  { key: 'category', label: 'Category' },
  { key: 'priority', label: 'Priority' },
  { key: 'status', label: 'Status' },
  { key: 'views', label: 'Views' },
  { key: 'reads', label: 'Reads' },
  { key: 'publishedAt', label: 'Published' },
];

const POLL_COLUMNS: TableColumnDef[] = [
  { key: 'title', label: 'Title', required: true },
  { key: 'pollType', label: 'Type' },
  { key: 'options', label: 'Options' },
  { key: 'votes', label: 'Votes' },
  { key: 'startAt', label: 'Start' },
  { key: 'endAt', label: 'End' },
  { key: 'status', label: 'Status' },
];

const COMPLAINT_COLUMNS: TableColumnDef[] = [
  { key: 'title', label: 'Title', required: true },
  { key: 'category', label: 'Category' },
  { key: 'submittedBy', label: 'Submitted By' },
  { key: 'unit', label: 'Unit' },
  { key: 'status', label: 'Status' },
  { key: 'rating', label: 'Rating' },
  { key: 'createdAt', label: 'Date' },
];

const MOVE_COLUMNS: TableColumnDef[] = [
  { key: 'requestType', label: 'Type', required: true },
  { key: 'resident', label: 'Resident' },
  { key: 'unit', label: 'Unit' },
  { key: 'requestedDate', label: 'Requested Date' },
  { key: 'preferredTime', label: 'Preferred Time' },
  { key: 'depositAmount', label: 'Deposit' },
  { key: 'status', label: 'Status' },
];

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatResidentName(resident?: { firstName?: string | null; lastName?: string | null } | null): string {
  if (!resident) return '—';
  const f = (resident.firstName || '').trim();
  const l = (resident.lastName || '').trim();
  if (/^\d+$/.test(f) && l) return l;
  return `${f} ${l}`.trim() || '—';
}

function compareValues(a: string | number, b: string | number, order: 'asc' | 'desc'): number {
  const dir = order === 'asc' ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') {
    return (a - b) * dir;
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }) * dir;
}

function scrollToFirstInvalidField(formEl: HTMLFormElement | null) {
  if (!formEl) return;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const firstErr = formEl.querySelector<HTMLElement>('.input-error');
      if (!firstErr) return;
      const fieldWrap = firstErr.closest<HTMLElement>('.ud-ov-field') || firstErr;
      fieldWrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
      firstErr.focus({ preventScroll: true });
    });
  });
}

function CommunityPagination({
  meta,
  page,
  onPageChange,
}: {
  meta?: { total: number; page: number; limit: number; totalPages?: number };
  page: number;
  onPageChange: (next: number) => void;
}) {
  if (!meta || meta.total <= 25) return null;
  const pageSize = meta.limit || 25;
  const totalPages = Math.max(1, meta.totalPages ?? Math.ceil(meta.total / pageSize));
  return (
    <div className="lease-pagination billing-pagination">
      <div className="pagination-left">
        <span className="page-info">
          {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, meta.total)} of {meta.total}
        </span>
      </div>
      <div className="page-btns">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          title="Previous page"
        >
          <ChevronLeft size={15} />
        </button>
        <span className="page-num-display">
          Page {page} of {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          title="Next page"
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}

export default function CommunityAdminPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('announcements');
  const [headerTotal, setHeaderTotal] = useState<number | null>(null);
  const [createTrigger, setCreateTrigger] = useState(0);

  const annTableSettings = useTableSettings('community.announcements', ANNOUNCEMENT_COLUMNS);
  const pollTableSettings = useTableSettings('community.polls', POLL_COLUMNS);
  const complaintTableSettings = useTableSettings('community.complaints', COMPLAINT_COLUMNS);
  const moveTableSettings = useTableSettings('community.moves', MOVE_COLUMNS);

  const activeTableSettings =
    tab === 'announcements'
      ? annTableSettings
      : tab === 'polls'
        ? pollTableSettings
        : tab === 'complaints'
          ? complaintTableSettings
          : moveTableSettings;

  const canCreateOnTab = tab === 'announcements' || tab === 'polls';

  return (
    <div className="lease-list-page">
      {/* Header — matches Standard Leases Page */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Megaphone size={22} />
          </div>
          <div>
            <h1>Community Management</h1>
            <p>
              {headerTotal !== null ? (
                `${headerTotal} total`
              ) : (
                <span
                  className="pms-skeleton-line"
                  style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                />
              )}
            </p>
          </div>
        </div>
        <div className="lease-header-actions pms-action-bar">
          {canCreateOnTab && (
            <PermissionGuard permission="community-admin.write">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => setCreateTrigger((n) => n + 1)}
                id={tab === 'announcements' ? 'create-announcement-btn' : 'create-poll-btn'}
              >
                New
              </button>
            </PermissionGuard>
          )}
          <TableSettingsButton settings={activeTableSettings} />
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Tabs — Standard Lease/User Management Style */}
      <div className="tabs" id="community-admin-tabs">
        <button
          type="button"
          className={`tab ${tab === 'announcements' ? 'active' : ''}`}
          onClick={() => { setHeaderTotal(null); setTab('announcements'); }}
        >
          Announcements
        </button>
        <button
          type="button"
          className={`tab ${tab === 'polls' ? 'active' : ''}`}
          onClick={() => { setHeaderTotal(null); setTab('polls'); }}
        >
          Polls
        </button>
        <button
          type="button"
          className={`tab ${tab === 'complaints' ? 'active' : ''}`}
          onClick={() => { setHeaderTotal(null); setTab('complaints'); }}
        >
          Complaints
        </button>
        <button
          type="button"
          className={`tab ${tab === 'moves' ? 'active' : ''}`}
          onClick={() => { setHeaderTotal(null); setTab('moves'); }}
        >
          Move Requests
        </button>
      </div>

      {tab === 'announcements' && (
        <AnnouncementsTab
          createTrigger={createTrigger}
          onTotalChange={setHeaderTotal}
          tableSettings={annTableSettings}
        />
      )}
      {tab === 'polls' && (
        <PollsTab
          createTrigger={createTrigger}
          onTotalChange={setHeaderTotal}
          tableSettings={pollTableSettings}
        />
      )}
      {tab === 'complaints' && (
        <ComplaintsTab onTotalChange={setHeaderTotal} tableSettings={complaintTableSettings} />
      )}
      {tab === 'moves' && (
        <MoveRequestsTab onTotalChange={setHeaderTotal} tableSettings={moveTableSettings} />
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════
   ANNOUNCEMENTS TAB
   ═══════════════════════════════════════════ */

const CATEGORIES = ['general', 'maintenance', 'event', 'emergency', 'policy'];
const PRIORITIES = ['normal', 'important', 'urgent'];

const ANNOUNCEMENT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'draft', label: 'Draft' },
      { value: 'published', label: 'Published' },
      { value: 'expired', label: 'Expired' },
      { value: 'archived', label: 'Archived' },
    ],
  },
];

type AnnSortField = 'title' | 'category' | 'priority' | 'status' | 'views' | 'reads' | 'publishedAt';

function AnnouncementsTab({
  createTrigger,
  onTotalChange,
  tableSettings,
}: {
  createTrigger: number;
  onTotalChange: (n: number | null) => void;
  tableSettings: UseTableSettingsResult;
}) {
  const confirm = useConfirm();
  const canWrite = usePermission('community-admin.write');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<AnnSortField> | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const activeProperty = useSelectedPropertyFilter();
  useEffect(() => {
    setPage(1);
  }, [activeProperty, search, statusFilter]);

  const { data, isLoading } = useGetAdminAnnouncementsQuery({
    propertyId: activeProperty || undefined,
    status: statusFilter || undefined,
    search: search.trim() || undefined,
    page,
    limit: 25,
  });
  const [createAnnouncement, { isLoading: creating }] = useCreateAnnouncementMutation();
  const [updateAnnouncement, { isLoading: updating }] = useUpdateAnnouncementMutation();
  const [deleteAnnouncement] = useDeleteAnnouncementMutation();
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const resolvedPropertyId = activeProperty || scopeData?.data?.[0]?.id || '';

  const [form, setForm] = useState({
    title: '',
    content: '',
    category: 'general',
    priority: 'normal',
    targetAudience: 'all',
    isPinned: false,
    sendPush: true,
    sendEmail: false,
  });

  const lastTriggerRef = useRef(createTrigger);
  useEffect(() => {
    if (createTrigger !== lastTriggerRef.current) {
      lastTriggerRef.current = createTrigger;
      setEditingId(null);
      setForm({
        title: '',
        content: '',
        category: 'general',
        priority: 'normal',
        targetAudience: 'all',
        isPinned: false,
        sendPush: true,
        sendEmail: false,
      });
      setSubmitted(false);
      setShowForm(true);
    }
  }, [createTrigger]);

  const rawItems = data?.data || [];
  const meta = data?.meta;

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? rawItems.filter(
          (a: any) =>
            String(a.title || '').toLowerCase().includes(q) ||
            String(a.category || '').toLowerCase().includes(q) ||
            String(a.content || '').toLowerCase().includes(q),
        )
      : [...rawItems];

    if (!sortState) return filtered;
    const { field, order } = sortState;
    return filtered.sort((a: any, b: any) => {
      switch (field) {
        case 'title':
          return compareValues(a.title || '', b.title || '', order);
        case 'category':
          return compareValues(a.category || '', b.category || '', order);
        case 'priority':
          return compareValues(a.priority || '', b.priority || '', order);
        case 'status':
          return compareValues(a.status || '', b.status || '', order);
        case 'views':
          return compareValues(Number(a.viewCount || 0), Number(b.viewCount || 0), order);
        case 'reads':
          return compareValues(Number(a._count?.reads || 0), Number(b._count?.reads || 0), order);
        case 'publishedAt':
          return compareValues(
            a.publishedAt ? new Date(a.publishedAt).getTime() : 0,
            b.publishedAt ? new Date(b.publishedAt).getTime() : 0,
            order,
          );
        default:
          return 0;
      }
    });
  }, [rawItems, search, sortState]);

  useEffect(() => {
    if (isLoading) {
      onTotalChange(null);
    } else {
      onTotalChange(meta?.total ?? rawItems.length);
    }
  }, [isLoading, meta?.total, rawItems.length, onTotalChange]);

  const handleToggleSort = (field: AnnSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    setSubmitted(true);
    if (!form.title.trim() || !form.content.trim()) {
      scrollToFirstInvalidField(formEl);
      return;
    }
    if (!editingId && !resolvedPropertyId) {
      toast.error('Please select a property from the sidebar first');
      return;
    }
    try {
      if (editingId) {
        await updateAnnouncement({
          id: editingId,
          title: form.title.trim(),
          content: form.content.trim(),
          category: form.category,
          priority: form.priority,
          isPinned: form.isPinned,
        }).unwrap();
        toast.success('Announcement updated');
      } else {
        await createAnnouncement({
          ...form,
          propertyId: resolvedPropertyId,
          title: form.title.trim(),
          content: form.content.trim(),
        }).unwrap();
        toast.success(form.sendPush ? 'Announcement published & push notification sent' : 'Announcement published');
      }
      setShowForm(false);
      setEditingId(null);
      setSubmitted(false);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to save announcement');
    }
  };

  const handleEdit = (a: any) => {
    if (!canWrite) return;
    setEditingId(a.id);
    setForm({
      title: a.title || '',
      content: a.content || '',
      category: a.category || 'general',
      priority: a.priority || 'normal',
      targetAudience: a.targetAudience || 'all',
      isPinned: Boolean(a.isPinned),
      sendPush: false,
      sendEmail: false,
    });
    setSubmitted(false);
    setShowForm(true);
  };

  const handleTogglePin = async (a: any) => {
    try {
      await updateAnnouncement({ id: a.id, isPinned: !a.isPinned }).unwrap();
      toast.success(a.isPinned ? 'Unpinned' : 'Pinned to top');
    } catch {
      toast.error('Failed to update pin status');
    }
  };

  const handleDelete = async (a: any) => {
    const ok = await confirm({
      title: 'Delete Announcement',
      message: `Delete "${a.title}"? Tenants will no longer see this announcement.`,
      confirmText: 'Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await deleteAnnouncement(a.id).unwrap();
      toast.success('Announcement deleted');
    } catch {
      toast.error('Failed to delete announcement');
    }
  };

  const visibleCols = tableSettings.visibleKeys;

  return (
    <>
      <div className="lease-filters">
        <SearchInput value={search} onChange={setSearch} />
        <AddFilterBar
          fields={ANNOUNCEMENT_FILTER_FIELDS}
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

      <div className="lease-table-wrap">
        <TableScrollWrapper>
          <table className="lease-table billing-table" id="admin-announcements-table">
            <thead>
              <tr>
                {visibleCols.map((col) => {
                  const field = col as AnnSortField;
                  const metaMap: Record<AnnSortField, { label: string; kind?: 'text' | 'number' }> = {
                    title: { label: 'Title' },
                    category: { label: 'Category' },
                    priority: { label: 'Priority' },
                    status: { label: 'Status' },
                    views: { label: 'Views', kind: 'number' },
                    reads: { label: 'Reads', kind: 'number' },
                    publishedAt: { label: 'Published', kind: 'number' },
                  };
                  const def = metaMap[field];
                  return (
                    <th
                      key={col}
                      aria-sort={getAriaSort(sortState?.field === field ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label={def.label}
                        order={sortState?.field === field ? sortState.order : null}
                        onClick={() => handleToggleSort(field)}
                        kind={def.kind}
                      />
                    </th>
                  );
                })}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} rows={6} />
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1}>
                    <div className="table-empty">
                      <Megaphone size={36} />
                      <p>No announcements found</p>
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((a: any) => (
                  <tr key={a.id}>
                    {visibleCols.map((col) => {
                      if (col === 'title') {
                        return (
                          <td key={col}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              {a.isPinned && <Pin size={12} className="text-warning" />}
                              {canWrite ? (
                                <button
                                  type="button"
                                  className="user-name-link"
                                  onClick={() => handleEdit(a)}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    padding: 0,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                    font: 'inherit',
                                  }}
                                >
                                  {a.title}
                                </button>
                              ) : (
                                <span>{a.title}</span>
                              )}
                            </div>
                          </td>
                        );
                      }
                      if (col === 'category') {
                        return (
                          <td key={col}>
                            <span className={`badge badge-${a.category}`}>{a.category}</span>
                          </td>
                        );
                      }
                      if (col === 'priority') {
                        return (
                          <td key={col}>
                            <span
                              className={`badge badge-${a.priority === 'urgent' ? 'danger' : a.priority === 'important' ? 'warning' : 'default'}`}
                            >
                              {a.priority}
                            </span>
                          </td>
                        );
                      }
                      if (col === 'status') {
                        return (
                          <td key={col}>
                            <span className={`status-badge status-${a.status}`}>{a.status}</span>
                          </td>
                        );
                      }
                      if (col === 'views') {
                        return <td key={col}>{Number(a.viewCount || 0).toLocaleString()}</td>;
                      }
                      if (col === 'reads') {
                        return <td key={col}>{Number(a._count?.reads || 0).toLocaleString()}</td>;
                      }
                      return (
                        <td key={col}>
                          {a.publishedAt ? new Date(a.publishedAt).toLocaleDateString() : '—'}
                        </td>
                      );
                    })}
                    <td>
                      <PermissionGuard permission="community-admin.write">
                        <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="btn-icon"
                            title={a.isPinned ? 'Unpin' : 'Pin to top'}
                            onClick={() => handleTogglePin(a)}
                          >
                            <Pin size={14} className={a.isPinned ? 'text-warning' : ''} />
                          </button>
                          <button
                            type="button"
                            className="btn-icon"
                            title="Delete"
                            style={{ color: 'var(--text-muted)' }}
                            onMouseEnter={(e) => {
                              (e.currentTarget as HTMLButtonElement).style.color = '#f87171';
                              (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)';
                            }}
                            onMouseLeave={(e) => {
                              (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)';
                              (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                            }}
                            onClick={() => handleDelete(a)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </PermissionGuard>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        <CommunityPagination meta={meta} page={page} onPageChange={setPage} />
      </div>

      {/* Create / Edit Announcement Modal — Standard V7 ud-modal */}
      {showForm &&
        createPortal(
          <div
            className="ud-modal-overlay"
            onClick={() => { setShowForm(false); setEditingId(null); setSubmitted(false); }}
          >
            <div
              className="ud-modal-box"
              style={{ maxWidth: 580 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="ann-modal-title"
            >
              <div className="ud-modal-head">
                <div>
                  <h2 id="ann-modal-title">{editingId ? 'Edit Announcement' : 'Create Announcement'}</h2>
                  <p>
                    {editingId
                      ? 'Update announcement details visible to tenants'
                      : 'Publish an announcement to Tenant Portal'}
                  </p>
                </div>
                <button
                  type="button"
                  className="ud-modal-close"
                  aria-label="Close"
                  onClick={() => { setShowForm(false); setEditingId(null); setSubmitted(false); }}
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleSave} className="ud-modal-form" noValidate>
                <div className="ud-modal-body">
                  <div className="ud-ov-field">
                    <label>Title *</label>
                    <input
                      className={`ud-ov-input${submitted && !form.title.trim() ? ' input-error' : ''}`}
                      value={form.title}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                      placeholder="Announcement title"
                      autoFocus
                    />
                    {submitted && !form.title.trim() && (
                      <span className="field-error-text">Title is required</span>
                    )}
                  </div>

                  <div className="ud-ov-row">
                    <div className="ud-ov-field">
                      <label>Category</label>
                      <select
                        className="ud-ov-input"
                        value={form.category}
                        onChange={(e) => setForm({ ...form, category: e.target.value })}
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
                        ))}
                      </select>
                    </div>
                    <div className="ud-ov-field">
                      <label>Priority</label>
                      <select
                        className="ud-ov-input"
                        value={form.priority}
                        onChange={(e) => setForm({ ...form, priority: e.target.value })}
                      >
                        {PRIORITIES.map((p) => (
                          <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="ud-ov-field">
                    <label>Content *</label>
                    <textarea
                      className={`ud-ov-input${submitted && !form.content.trim() ? ' input-error' : ''}`}
                      value={form.content}
                      onChange={(e) => setForm({ ...form, content: e.target.value })}
                      rows={4}
                      placeholder="Write your announcement message..."
                      style={{ height: 'auto', minHeight: 96, resize: 'vertical' }}
                    />
                    {submitted && !form.content.trim() && (
                      <span className="field-error-text">Content is required</span>
                    )}
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, paddingTop: 2 }}>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: '0.84rem', color: 'var(--text-primary)' }}>
                      <input
                        type="checkbox"
                        style={{ accentColor: 'var(--accent, #10b981)' }}
                        checked={form.isPinned}
                        onChange={(e) => setForm({ ...form, isPinned: e.target.checked })}
                      />
                      Pin to top
                    </label>
                    {!editingId && (
                      <>
                        <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: '0.84rem', color: 'var(--text-primary)' }}>
                          <input
                            type="checkbox"
                            style={{ accentColor: 'var(--accent, #10b981)' }}
                            checked={form.sendPush}
                            onChange={(e) => setForm({ ...form, sendPush: e.target.checked })}
                          />
                          Send phone push
                        </label>
                        <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer', fontSize: '0.84rem', color: 'var(--text-primary)' }}>
                          <input
                            type="checkbox"
                            style={{ accentColor: 'var(--accent, #10b981)' }}
                            checked={form.sendEmail}
                            onChange={(e) => setForm({ ...form, sendEmail: e.target.checked })}
                          />
                          Send email
                        </label>
                      </>
                    )}
                  </div>
                </div>

                <div className="ud-modal-footer">
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline"
                    disabled={creating || updating}
                    onClick={() => { setShowForm(false); setEditingId(null); setSubmitted(false); }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="pms-act-btn pms-act-btn--primary"
                    disabled={creating || updating}
                  >
                    {creating || updating ? (
                      <><Loader2 size={14} className="spin" /> Saving…</>
                    ) : editingId ? (
                      'Save'
                    ) : (
                      <><Send size={14} /> Publish</>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/* ═══════════════════════════════════════════
   POLLS TAB
   ═══════════════════════════════════════════ */

type PollSortField = 'title' | 'pollType' | 'options' | 'votes' | 'startAt' | 'endAt' | 'status';

function PollsTab({
  createTrigger,
  onTotalChange,
  tableSettings,
}: {
  createTrigger: number;
  onTotalChange: (n: number | null) => void;
  tableSettings: UseTableSettingsResult;
}) {
  const confirm = useConfirm();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sortState, setSortState] = useState<SortState<PollSortField> | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const pollModalBodyRef = useRef<HTMLDivElement | null>(null);
  const optionInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusOptionIdRef = useRef<string | null>(null);

  const activeProperty = useSelectedPropertyFilter();
  useEffect(() => {
    setPage(1);
  }, [activeProperty, search]);

  const { data, isLoading } = useGetAdminPollsQuery({
    propertyId: activeProperty || undefined,
    search: search.trim() || undefined,
    page,
    limit: 25,
  });
  const [createPoll, { isLoading: creating }] = useCreatePollMutation();
  const [closePoll] = useClosePollMutation();
  const [deletePoll] = useDeletePollMutation();
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const resolvedPropertyId = activeProperty || scopeData?.data?.[0]?.id || '';

  const [form, setForm] = useState({
    title: '',
    description: '',
    pollType: 'single',
    startAt: '',
    endAt: '',
    isAnonymous: true,
    options: [
      { id: 'opt-1', text: '' },
      { id: 'opt-2', text: '' },
    ],
  });

  const lastTriggerRef = useRef(createTrigger);
  useEffect(() => {
    if (createTrigger !== lastTriggerRef.current) {
      lastTriggerRef.current = createTrigger;
      const now = new Date();
      const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      setForm({
        title: '',
        description: '',
        pollType: 'single',
        startAt: toLocalDateTimeInput(now),
        endAt: toLocalDateTimeInput(nextWeek),
        isAnonymous: true,
        options: [
          { id: 'opt-1', text: '' },
          { id: 'opt-2', text: '' },
        ],
      });
      setSubmitted(false);
      setShowForm(true);
    }
  }, [createTrigger]);

  const addOption = () => {
    const nextNum =
      form.options.reduce((max, o) => {
        const n = parseInt(o.id.replace('opt-', ''), 10);
        return Number.isFinite(n) && n > max ? n : max;
      }, 0) + 1;
    const newId = `opt-${nextNum}`;
    pendingFocusOptionIdRef.current = newId;
    setForm((prev) => ({ ...prev, options: [...prev.options, { id: newId, text: '' }] }));
  };

  useEffect(() => {
    const targetId = pendingFocusOptionIdRef.current;
    if (!targetId) return;
    pendingFocusOptionIdRef.current = null;
    requestAnimationFrame(() => {
      const bodyEl = pollModalBodyRef.current;
      if (bodyEl) {
        bodyEl.scrollTo({ top: bodyEl.scrollHeight, behavior: 'smooth' });
      }
      const inputEl = optionInputRefs.current[targetId];
      if (inputEl) {
        inputEl.focus({ preventScroll: true });
      }
    });
  }, [form.options.length]);

  const endBeforeStart =
    Boolean(form.startAt && form.endAt) &&
    new Date(form.endAt).getTime() <= new Date(form.startAt).getTime();

  const rawItems = data?.data || [];
  const meta = data?.meta;

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? rawItems.filter(
          (p: any) =>
            String(p.title || '').toLowerCase().includes(q) ||
            String(p.description || '').toLowerCase().includes(q),
        )
      : [...rawItems];

    if (!sortState) return filtered;
    const { field, order } = sortState;
    const nowMs = Date.now();
    const pollStatusLabel = (p: any) => {
      if (p.status === 'closed' || nowMs > new Date(p.endAt).getTime()) return 'Ended';
      if (nowMs >= new Date(p.startAt).getTime()) return 'Active';
      return 'Upcoming';
    };
    return filtered.sort((a: any, b: any) => {
      switch (field) {
        case 'title':
          return compareValues(a.title || '', b.title || '', order);
        case 'pollType':
          return compareValues(a.pollType || '', b.pollType || '', order);
        case 'options':
          return compareValues(
            Array.isArray(a.options) ? a.options.length : 0,
            Array.isArray(b.options) ? b.options.length : 0,
            order,
          );
        case 'votes':
          return compareValues(Number(a._count?.votes || 0), Number(b._count?.votes || 0), order);
        case 'startAt':
          return compareValues(new Date(a.startAt).getTime(), new Date(b.startAt).getTime(), order);
        case 'endAt':
          return compareValues(new Date(a.endAt).getTime(), new Date(b.endAt).getTime(), order);
        case 'status':
          return compareValues(pollStatusLabel(a), pollStatusLabel(b), order);
        default:
          return 0;
      }
    });
  }, [rawItems, search, sortState]);

  useEffect(() => {
    if (isLoading) {
      onTotalChange(null);
    } else {
      onTotalChange(meta?.total ?? rawItems.length);
    }
  }, [isLoading, meta?.total, rawItems.length, onTotalChange]);

  const handleToggleSort = (field: PollSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    setSubmitted(true);
    const validOptions = form.options
      .filter((o) => o.text.trim())
      .map((o) => ({ id: o.id, text: o.text.trim() }));
    if (
      !form.title.trim() ||
      !form.startAt ||
      !form.endAt ||
      endBeforeStart ||
      validOptions.length < 2
    ) {
      scrollToFirstInvalidField(formEl);
      return;
    }
    if (!resolvedPropertyId) {
      toast.error('Please select a property from the sidebar first');
      return;
    }
    try {
      await createPoll({
        ...form,
        propertyId: resolvedPropertyId,
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        startAt: new Date(form.startAt).toISOString(),
        endAt: new Date(form.endAt).toISOString(),
        options: validOptions,
      }).unwrap();
      toast.success('Poll created & tenants notified');
      setShowForm(false);
      setSubmitted(false);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to create poll');
    }
  };

  const handleClosePoll = async (p: any) => {
    const ok = await confirm({
      title: 'Close Poll',
      message: `Close "${p.title}" now? Tenants will no longer be able to submit new votes.`,
      confirmText: 'Close Poll',
    });
    if (!ok) return;
    try {
      await closePoll(p.id).unwrap();
      toast.success('Poll closed');
    } catch {
      toast.error('Failed to close poll');
    }
  };

  const handleDeletePoll = async (p: any) => {
    const ok = await confirm({
      title: 'Delete Poll',
      message: `Delete "${p.title}" and all its votes permanently?`,
      confirmText: 'Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await deletePoll(p.id).unwrap();
      toast.success('Poll deleted');
    } catch {
      toast.error('Failed to delete poll');
    }
  };

  const visibleCols = tableSettings.visibleKeys;

  return (
    <>
      <div className="lease-filters">
        <SearchInput value={search} onChange={setSearch} />
      </div>

      <div className="lease-table-wrap">
        <TableScrollWrapper>
          <table className="lease-table billing-table" id="admin-polls-table">
            <thead>
              <tr>
                {visibleCols.map((col) => {
                  const field = col as PollSortField;
                  const metaMap: Record<PollSortField, { label: string; kind?: 'text' | 'number' }> = {
                    title: { label: 'Title' },
                    pollType: { label: 'Type' },
                    options: { label: 'Options', kind: 'number' },
                    votes: { label: 'Votes', kind: 'number' },
                    startAt: { label: 'Start', kind: 'number' },
                    endAt: { label: 'End', kind: 'number' },
                    status: { label: 'Status' },
                  };
                  const def = metaMap[field];
                  return (
                    <th
                      key={col}
                      aria-sort={getAriaSort(sortState?.field === field ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label={def.label}
                        order={sortState?.field === field ? sortState.order : null}
                        onClick={() => handleToggleSort(field)}
                        kind={def.kind}
                      />
                    </th>
                  );
                })}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} rows={6} />
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1}>
                    <div className="table-empty">
                      <BarChart3 size={36} />
                      <p>No polls found</p>
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((p: any) => {
                  const now = new Date();
                  const isEnded = p.status === 'closed' || now > new Date(p.endAt);
                  const isActive = p.status !== 'closed' && now >= new Date(p.startAt) && !isEnded;
                  return (
                    <tr key={p.id}>
                      {visibleCols.map((col) => {
                        if (col === 'title') return <td key={col}>{p.title}</td>;
                        if (col === 'pollType') {
                          return <td key={col} style={{ textTransform: 'capitalize' }}>{p.pollType}</td>;
                        }
                        if (col === 'options') {
                          return <td key={col}>{Array.isArray(p.options) ? p.options.length : 0}</td>;
                        }
                        if (col === 'votes') {
                          return <td key={col}>{Number(p._count?.votes || 0).toLocaleString()}</td>;
                        }
                        if (col === 'startAt') {
                          return <td key={col}>{new Date(p.startAt).toLocaleDateString()}</td>;
                        }
                        if (col === 'endAt') {
                          return <td key={col}>{new Date(p.endAt).toLocaleDateString()}</td>;
                        }
                        return (
                          <td key={col}>
                            {isEnded ? (
                              <span className="status-badge status-closed">Ended</span>
                            ) : isActive ? (
                              <span className="status-badge status-active">Active</span>
                            ) : (
                              <span className="status-badge status-pending">Upcoming</span>
                            )}
                          </td>
                        );
                      })}
                      <td>
                        <PermissionGuard permission="community-admin.write">
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                            {!isEnded && (
                              <button
                                type="button"
                                className="btn-icon"
                                title="Close poll now"
                                onClick={() => handleClosePoll(p)}
                              >
                                <Ban size={14} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-icon"
                              title="Delete"
                              style={{ color: 'var(--text-muted)' }}
                              onMouseEnter={(e) => {
                                (e.currentTarget as HTMLButtonElement).style.color = '#f87171';
                                (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)';
                              }}
                              onMouseLeave={(e) => {
                                (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)';
                                (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                              }}
                              onClick={() => handleDeletePoll(p)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </PermissionGuard>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        <CommunityPagination meta={meta} page={page} onPageChange={setPage} />
      </div>

      {/* Create Poll Modal — Standard V7 ud-modal */}
      {showForm &&
        createPortal(
          <div className="ud-modal-overlay" onClick={() => { setShowForm(false); setSubmitted(false); }}>
            <div
              className="ud-modal-box"
              style={{ maxWidth: 580 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="poll-modal-title"
            >
              <div className="ud-modal-head">
                <div>
                  <h2 id="poll-modal-title">Create Poll</h2>
                  <p>Publish a community poll for tenants in Tenant Portal</p>
                </div>
                <button
                  type="button"
                  className="ud-modal-close"
                  aria-label="Close"
                  onClick={() => { setShowForm(false); setSubmitted(false); }}
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleCreate} className="ud-modal-form" noValidate>
                <div className="ud-modal-body" ref={pollModalBodyRef}>
                  <div className="ud-ov-field">
                    <label>Title *</label>
                    <input
                      className={`ud-ov-input${submitted && !form.title.trim() ? ' input-error' : ''}`}
                      value={form.title}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                      placeholder="Ask a question for tenants..."
                      autoFocus
                    />
                    {submitted && !form.title.trim() && (
                      <span className="field-error-text">Title is required</span>
                    )}
                  </div>

                  <div className="ud-ov-field">
                    <label>Poll Type</label>
                    <div className="ud-ov-seg" role="radiogroup" aria-label="Poll Type">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={form.pollType === 'single'}
                        className={`ud-ov-seg-btn${form.pollType === 'single' ? ' is-grant' : ''}`}
                        onClick={() => setForm({ ...form, pollType: 'single' })}
                      >
                        Single Choice
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={form.pollType === 'multiple'}
                        className={`ud-ov-seg-btn${form.pollType === 'multiple' ? ' is-grant' : ''}`}
                        onClick={() => setForm({ ...form, pollType: 'multiple' })}
                      >
                        Multiple Choice
                      </button>
                    </div>
                  </div>

                  <div className="ud-ov-row">
                    <div className="ud-ov-field">
                      <label>Start Date *</label>
                      <input
                        type="datetime-local"
                        className={`ud-ov-input${submitted && !form.startAt ? ' input-error' : ''}`}
                        value={form.startAt}
                        onChange={(e) => setForm({ ...form, startAt: e.target.value })}
                      />
                      {submitted && !form.startAt && (
                        <span className="field-error-text">Start date is required</span>
                      )}
                    </div>
                    <div className="ud-ov-field">
                      <label>End Date *</label>
                      <input
                        type="datetime-local"
                        className={`ud-ov-input${submitted && (!form.endAt || endBeforeStart) ? ' input-error' : ''}`}
                        value={form.endAt}
                        onChange={(e) => setForm({ ...form, endAt: e.target.value })}
                      />
                      {submitted && !form.endAt && (
                        <span className="field-error-text">End date is required</span>
                      )}
                      {submitted && form.endAt && endBeforeStart && (
                        <span className="field-error-text">End date must be after start date</span>
                      )}
                    </div>
                  </div>

                  <div className="ud-ov-field">
                    <label>Description</label>
                    <textarea
                      className="ud-ov-input"
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                      rows={2}
                      placeholder="Optional context or instructions for voters..."
                      style={{ height: 'auto', minHeight: 68, resize: 'vertical' }}
                    />
                  </div>

                  <div className="ud-ov-field">
                    <div className="ud-ov-label-row">
                      <label>Options * (min. 2)</label>
                      <span className="ud-ov-hint">{form.options.length} options</span>
                    </div>
                    <div className="cm-poll-options">
                      {form.options.map((opt, i) => (
                        <div key={opt.id} className="cm-poll-opt-row">
                          <span className="cm-poll-opt-num">{i + 1}</span>
                          <input
                            ref={(el) => {
                              if (el) optionInputRefs.current[opt.id] = el;
                              else delete optionInputRefs.current[opt.id];
                            }}
                            className={`ud-ov-input${
                              submitted &&
                              form.options.filter((o) => o.text.trim()).length < 2 &&
                              !opt.text.trim()
                                ? ' input-error'
                                : ''
                            }`}
                            value={opt.text}
                            onChange={(e) => {
                              const opts = [...form.options];
                              opts[i] = { ...opts[i], text: e.target.value };
                              setForm({ ...form, options: opts });
                            }}
                            placeholder={`Option ${i + 1}`}
                            style={{ flex: 1 }}
                          />
                          {form.options.length > 2 && (
                            <button
                              type="button"
                              className="cm-poll-opt-remove"
                              title={`Remove option ${i + 1}`}
                              aria-label={`Remove option ${i + 1}`}
                              onClick={() =>
                                setForm({
                                  ...form,
                                  options: form.options.filter((_, j) => j !== i),
                                })
                              }
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        className="cm-poll-add-opt"
                        onClick={addOption}
                      >
                        <Plus size={14} /> Add Option
                      </button>
                    </div>
                    {submitted && form.options.filter((o) => o.text.trim()).length < 2 && (
                      <span className="field-error-text">At least 2 options are required</span>
                    )}
                  </div>

                  <label className="cm-poll-toggle-row">
                    <input
                      type="checkbox"
                      className="cm-poll-sr-check"
                      checked={form.isAnonymous}
                      onChange={(e) => setForm({ ...form, isAnonymous: e.target.checked })}
                    />
                    <span className="cm-poll-toggle-text">
                      <span className="cm-poll-toggle-title">Anonymous Voting</span>
                      <span className="cm-poll-toggle-desc">
                        Hide individual voter identities from poll results
                      </span>
                    </span>
                    <span className={`cm-poll-switch${form.isAnonymous ? ' is-on' : ''}`} aria-hidden="true" />
                  </label>
                </div>

                <div className="ud-modal-footer">
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline"
                    disabled={creating}
                    onClick={() => { setShowForm(false); setSubmitted(false); }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={creating}>
                    {creating ? (
                      <><Loader2 size={14} className="spin" /> Creating…</>
                    ) : (
                      'Create Poll'
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/* ═══════════════════════════════════════════
   COMPLAINTS TAB
   ═══════════════════════════════════════════ */

const COMPLAINT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'open', label: 'Open' },
      { value: 'in_review', label: 'In Review' },
      { value: 'resolved', label: 'Resolved' },
      { value: 'closed', label: 'Closed' },
    ],
  },
];

const COMPLAINT_CATS: Record<string, string> = {
  noise: 'Noise',
  cleanliness: 'Cleanliness',
  neighbor: 'Neighbor',
  management: 'Management',
  facility: 'Facility',
  other: 'Other',
};

type ComplaintSortField = 'title' | 'category' | 'submittedBy' | 'unit' | 'status' | 'rating' | 'createdAt';

function ComplaintsTab({
  onTotalChange,
  tableSettings,
}: {
  onTotalChange: (n: number | null) => void;
  tableSettings: UseTableSettingsResult;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<ComplaintSortField> | null>(null);
  const [respondingItem, setRespondingItem] = useState<any | null>(null);
  const [responseText, setResponseText] = useState('');
  const [respondSubmitted, setRespondSubmitted] = useState(false);

  const activeProperty = useSelectedPropertyFilter();
  useEffect(() => {
    setPage(1);
  }, [activeProperty, search, statusFilter]);

  const { data, isLoading } = useGetAdminComplaintsQuery({
    propertyId: activeProperty || undefined,
    status: statusFilter || undefined,
    search: search.trim() || undefined,
    page,
    limit: 25,
  });
  const [respondToComplaint, { isLoading: responding }] = useRespondToComplaintMutation();

  const rawItems = data?.data || [];
  const meta = data?.meta;

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? rawItems.filter(
          (c: any) =>
            String(c.title || '').toLowerCase().includes(q) ||
            String(c.unit?.unitNumber || '').toLowerCase().includes(q) ||
            formatResidentName(c.resident).toLowerCase().includes(q),
        )
      : [...rawItems];

    if (!sortState) return filtered;
    const { field, order } = sortState;
    return filtered.sort((a: any, b: any) => {
      switch (field) {
        case 'title':
          return compareValues(a.title || '', b.title || '', order);
        case 'category':
          return compareValues(a.category || '', b.category || '', order);
        case 'submittedBy':
          return compareValues(
            a.isAnonymous ? 'Anonymous' : formatResidentName(a.resident),
            b.isAnonymous ? 'Anonymous' : formatResidentName(b.resident),
            order,
          );
        case 'unit':
          return compareValues(a.unit?.unitNumber || '', b.unit?.unitNumber || '', order);
        case 'status':
          return compareValues(a.status || '', b.status || '', order);
        case 'rating':
          return compareValues(Number(a.satisfactionScore || 0), Number(b.satisfactionScore || 0), order);
        case 'createdAt':
          return compareValues(new Date(a.createdAt).getTime(), new Date(b.createdAt).getTime(), order);
        default:
          return 0;
      }
    });
  }, [rawItems, search, sortState]);

  useEffect(() => {
    if (isLoading) {
      onTotalChange(null);
    } else {
      onTotalChange(meta?.total ?? rawItems.length);
    }
  }, [isLoading, meta?.total, rawItems.length, onTotalChange]);

  const handleToggleSort = (field: ComplaintSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const handleRespond = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    setRespondSubmitted(true);
    if (!respondingItem || !responseText.trim()) {
      scrollToFirstInvalidField(formEl);
      return;
    }
    try {
      await respondToComplaint({ id: respondingItem.id, response: responseText.trim() }).unwrap();
      toast.success('Response sent & tenant notified');
      setRespondingItem(null);
      setResponseText('');
      setRespondSubmitted(false);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to respond');
    }
  };

  const visibleCols = tableSettings.visibleKeys;

  return (
    <>
      <div className="lease-filters">
        <SearchInput value={search} onChange={setSearch} />
        <AddFilterBar
          fields={COMPLAINT_FILTER_FIELDS}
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

      <div className="lease-table-wrap">
        <TableScrollWrapper>
          <table className="lease-table billing-table" id="admin-complaints-table">
            <thead>
              <tr>
                {visibleCols.map((col) => {
                  const field = col as ComplaintSortField;
                  const metaMap: Record<ComplaintSortField, { label: string; kind?: 'text' | 'number' }> = {
                    title: { label: 'Title' },
                    category: { label: 'Category' },
                    submittedBy: { label: 'Submitted By' },
                    unit: { label: 'Unit' },
                    status: { label: 'Status' },
                    rating: { label: 'Rating', kind: 'number' },
                    createdAt: { label: 'Date', kind: 'number' },
                  };
                  const def = metaMap[field];
                  return (
                    <th
                      key={col}
                      aria-sort={getAriaSort(sortState?.field === field ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label={def.label}
                        order={sortState?.field === field ? sortState.order : null}
                        onClick={() => handleToggleSort(field)}
                        kind={def.kind}
                      />
                    </th>
                  );
                })}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} rows={6} />
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1}>
                    <div className="table-empty">
                      <MessageSquareWarning size={36} />
                      <p>No complaints found</p>
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((c: any) => (
                  <tr key={c.id}>
                    {visibleCols.map((col) => {
                      if (col === 'title') return <td key={col} title={c.description}>{c.title}</td>;
                      if (col === 'category') {
                        return <td key={col}><span className="badge">{COMPLAINT_CATS[c.category] || c.category}</span></td>;
                      }
                      if (col === 'submittedBy') {
                        return (
                          <td key={col}>
                            {c.isAnonymous ? (
                              <span className="text-muted">Anonymous</span>
                            ) : (
                              formatResidentName(c.resident)
                            )}
                          </td>
                        );
                      }
                      if (col === 'unit') return <td key={col}>{c.unit?.unitNumber || '—'}</td>;
                      if (col === 'status') {
                        return (
                          <td key={col}>
                            <span className={`status-badge status-${c.status}`}>
                              {c.status === 'open' && <AlertCircle size={10} />}
                              {c.status === 'resolved' && <CheckCircle2 size={10} />}
                              {c.status === 'in_review' && <Clock size={10} />}
                              {' '}{c.status.replace('_', ' ')}
                            </span>
                          </td>
                        );
                      }
                      if (col === 'rating') {
                        return (
                          <td key={col}>
                            {c.satisfactionScore ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <Star size={12} className="text-warning" /> {c.satisfactionScore}/5
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                        );
                      }
                      return <td key={col}>{new Date(c.createdAt).toLocaleDateString()}</td>;
                    })}
                    <td>
                      {['open', 'in_review'].includes(c.status) && (
                        <PermissionGuard permission="community-admin.write">
                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="pms-act-btn pms-act-btn--accent-soft cm-row-btn"
                              onClick={() => {
                                setRespondingItem(c);
                                setResponseText('');
                                setRespondSubmitted(false);
                              }}
                            >
                              <MessageSquare size={13} /> Respond
                            </button>
                          </div>
                        </PermissionGuard>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        <CommunityPagination meta={meta} page={page} onPageChange={setPage} />
      </div>

      {/* Respond to Complaint Modal — Standard V7 ud-modal */}
      {respondingItem &&
        createPortal(
          <div className="ud-modal-overlay" onClick={() => { setRespondingItem(null); setResponseText(''); setRespondSubmitted(false); }}>
            <div className="ud-modal-box" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
              <div className="ud-modal-head">
                <div>
                  <h2>Respond to Complaint</h2>
                  <p>{respondingItem.title}</p>
                </div>
                <button
                  type="button"
                  className="ud-modal-close"
                  aria-label="Close"
                  onClick={() => { setRespondingItem(null); setResponseText(''); setRespondSubmitted(false); }}
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleRespond} className="ud-modal-form" noValidate>
                <div className="ud-modal-body">
                  {respondingItem.description && (
                    <div
                      style={{
                        fontSize: '0.84rem',
                        color: 'var(--text-secondary)',
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border)',
                        background: 'var(--bg-body, var(--surface))',
                        lineHeight: 1.45,
                      }}
                    >
                      {respondingItem.description}
                    </div>
                  )}
                  <div className="ud-ov-field">
                    <label>Management Response *</label>
                    <textarea
                      className={`ud-ov-input${respondSubmitted && !responseText.trim() ? ' input-error' : ''}`}
                      value={responseText}
                      onChange={(e) => setResponseText(e.target.value)}
                      rows={4}
                      placeholder="Enter your response to the resident..."
                      style={{ height: 'auto', minHeight: 96, resize: 'vertical' }}
                      autoFocus
                    />
                    {respondSubmitted && !responseText.trim() && (
                      <span className="field-error-text">Response is required</span>
                    )}
                  </div>
                </div>
                <div className="ud-modal-footer">
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline"
                    disabled={responding}
                    onClick={() => { setRespondingItem(null); setResponseText(''); setRespondSubmitted(false); }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={responding}>
                    {responding ? (
                      <><Loader2 size={14} className="spin" /> Sending…</>
                    ) : (
                      <><MessageSquare size={14} /> Send Response</>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

/* ═══════════════════════════════════════════
   MOVE REQUESTS TAB
   ═══════════════════════════════════════════ */

const MOVE_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'pending', label: 'Pending' },
      { value: 'approved', label: 'Approved' },
      { value: 'rejected', label: 'Rejected' },
      { value: 'completed', label: 'Completed' },
      { value: 'cancelled', label: 'Cancelled' },
    ],
  },
  {
    key: 'type',
    label: 'Type',
    options: [
      { value: 'move_in', label: 'Move In' },
      { value: 'move_out', label: 'Move Out' },
    ],
  },
];

type MoveSortField =
  | 'requestType'
  | 'resident'
  | 'unit'
  | 'requestedDate'
  | 'preferredTime'
  | 'depositAmount'
  | 'status';

function MoveRequestsTab({
  onTotalChange,
  tableSettings,
}: {
  onTotalChange: (n: number | null) => void;
  tableSettings: UseTableSettingsResult;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<MoveSortField> | null>(null);
  const [actionModal, setActionModal] = useState<{ item: any; mode: 'approve' | 'reject' } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [actionSubmitted, setActionSubmitted] = useState(false);

  const activeProperty = useSelectedPropertyFilter();
  useEffect(() => {
    setPage(1);
  }, [activeProperty, search, statusFilter, typeFilter]);

  const { data, isLoading } = useGetAdminMoveRequestsQuery({
    propertyId: activeProperty || undefined,
    status: statusFilter || undefined,
    type: typeFilter || undefined,
    search: search.trim() || undefined,
    page,
    limit: 25,
  });
  const [approveMoveRequest, { isLoading: approving }] = useApproveMoveRequestMutation();
  const [rejectMoveRequest, { isLoading: rejecting }] = useRejectMoveRequestMutation();

  const rawItems = data?.data || [];
  const meta = data?.meta;

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? rawItems.filter(
          (m: any) =>
            formatResidentName(m.resident).toLowerCase().includes(q) ||
            String(m.unit?.unitNumber || '').toLowerCase().includes(q) ||
            String(m.requestType || '').toLowerCase().includes(q),
        )
      : [...rawItems];

    if (!sortState) return filtered;
    const { field, order } = sortState;
    return filtered.sort((a: any, b: any) => {
      switch (field) {
        case 'requestType':
          return compareValues(a.requestType || '', b.requestType || '', order);
        case 'resident':
          return compareValues(formatResidentName(a.resident), formatResidentName(b.resident), order);
        case 'unit':
          return compareValues(a.unit?.unitNumber || '', b.unit?.unitNumber || '', order);
        case 'requestedDate':
          return compareValues(new Date(a.requestedDate).getTime(), new Date(b.requestedDate).getTime(), order);
        case 'preferredTime':
          return compareValues(a.preferredTime || '', b.preferredTime || '', order);
        case 'depositAmount':
          return compareValues(Number(a.depositAmount || 0), Number(b.depositAmount || 0), order);
        case 'status':
          return compareValues(a.status || '', b.status || '', order);
        default:
          return 0;
      }
    });
  }, [rawItems, search, sortState]);

  useEffect(() => {
    if (isLoading) {
      onTotalChange(null);
    } else {
      onTotalChange(meta?.total ?? rawItems.length);
    }
  }, [isLoading, meta?.total, rawItems.length, onTotalChange]);

  const handleToggleSort = (field: MoveSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const handleConfirmAction = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    if (!actionModal) return;
    setActionSubmitted(true);
    if (actionModal.mode === 'reject' && !actionNote.trim()) {
      scrollToFirstInvalidField(formEl);
      return;
    }
    try {
      if (actionModal.mode === 'approve') {
        await approveMoveRequest({ id: actionModal.item.id, notes: actionNote.trim() || undefined }).unwrap();
        toast.success('Move request approved & resident notified');
      } else {
        await rejectMoveRequest({ id: actionModal.item.id, reason: actionNote.trim() }).unwrap();
        toast.success('Move request rejected & resident notified');
      }
      setActionModal(null);
      setActionNote('');
      setActionSubmitted(false);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || `Failed to ${actionModal.mode}`);
    }
  };

  const visibleCols = tableSettings.visibleKeys;

  return (
    <>
      <div className="lease-filters">
        <SearchInput value={search} onChange={setSearch} />
        <AddFilterBar
          fields={MOVE_FILTER_FIELDS}
          values={{ status: statusFilter, type: typeFilter }}
          onChange={(key, value) => {
            if (key === 'status') setStatusFilter(value);
            else if (key === 'type') setTypeFilter(value);
          }}
          onClearAll={() => {
            setStatusFilter('');
            setTypeFilter('');
          }}
        />
      </div>

      <div className="lease-table-wrap">
        <TableScrollWrapper>
          <table className="lease-table billing-table" id="admin-move-requests-table">
            <thead>
              <tr>
                {visibleCols.map((col) => {
                  const field = col as MoveSortField;
                  const metaMap: Record<MoveSortField, { label: string; kind?: 'text' | 'number' }> = {
                    requestType: { label: 'Type' },
                    resident: { label: 'Resident' },
                    unit: { label: 'Unit' },
                    requestedDate: { label: 'Requested Date', kind: 'number' },
                    preferredTime: { label: 'Preferred Time' },
                    depositAmount: { label: 'Deposit', kind: 'number' },
                    status: { label: 'Status' },
                  };
                  const def = metaMap[field];
                  return (
                    <th
                      key={col}
                      aria-sort={getAriaSort(sortState?.field === field ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label={def.label}
                        order={sortState?.field === field ? sortState.order : null}
                        onClick={() => handleToggleSort(field)}
                        kind={def.kind}
                      />
                    </th>
                  );
                })}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} rows={6} />
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1}>
                    <div className="table-empty">
                      <Truck size={36} />
                      <p>No move requests found</p>
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((m: any) => (
                  <tr key={m.id}>
                    {visibleCols.map((col) => {
                      if (col === 'requestType') {
                        return (
                          <td key={col}>
                            <span className={`badge badge-${m.requestType === 'move_in' ? 'success' : 'warning'}`}>
                              {m.requestType === 'move_in' ? '↓ Move In' : '↑ Move Out'}
                            </span>
                          </td>
                        );
                      }
                      if (col === 'resident') return <td key={col}>{formatResidentName(m.resident)}</td>;
                      if (col === 'unit') return <td key={col}>{m.unit?.unitNumber || '—'}</td>;
                      if (col === 'requestedDate') {
                        return <td key={col}>{new Date(m.requestedDate).toLocaleDateString()}</td>;
                      }
                      if (col === 'preferredTime') return <td key={col}>{m.preferredTime || '—'}</td>;
                      if (col === 'depositAmount') {
                        return (
                          <td key={col}>
                            {m.depositAmount ? (
                              <span>
                                {Number(m.depositAmount).toLocaleString()} {m.depositPaid ? '✓ Paid' : '⏳'}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                        );
                      }
                      return (
                        <td key={col}>
                          <span className={`status-badge status-${m.status}`}>{m.status}</span>
                        </td>
                      );
                    })}
                    <td>
                      {m.status === 'pending' && (
                        <PermissionGuard permission="community-admin.write">
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="pms-act-btn pms-act-btn--accent-soft cm-row-btn"
                              onClick={() => {
                                setActionModal({ item: m, mode: 'approve' });
                                setActionNote('');
                                setActionSubmitted(false);
                              }}
                              disabled={approving || rejecting}
                            >
                              <CheckCircle2 size={13} /> Approve
                            </button>
                            <button
                              type="button"
                              className="pms-act-btn pms-act-btn--danger cm-row-btn"
                              onClick={() => {
                                setActionModal({ item: m, mode: 'reject' });
                                setActionNote('');
                                setActionSubmitted(false);
                              }}
                              disabled={approving || rejecting}
                            >
                              <XCircle size={13} /> Reject
                            </button>
                          </div>
                        </PermissionGuard>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        <CommunityPagination meta={meta} page={page} onPageChange={setPage} />
      </div>

      {/* Approve / Reject Move Request Modal — Standard V7 ud-modal */}
      {actionModal &&
        createPortal(
          <div className="ud-modal-overlay" onClick={() => { setActionModal(null); setActionNote(''); setActionSubmitted(false); }}>
            <div className="ud-modal-box" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
              <div className="ud-modal-head">
                <div className="cm-move-head-left">
                  <span className={`cm-move-modal-icon ${actionModal.mode === 'approve' ? 'is-approve' : 'is-reject'}`}>
                    {actionModal.mode === 'approve' ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
                  </span>
                  <div>
                    <h2>{actionModal.mode === 'approve' ? 'Approve Move Request' : 'Reject Move Request'}</h2>
                    <p>
                      {actionModal.mode === 'approve'
                        ? 'Confirm approval and notify the resident'
                        : 'Decline this request with a reason for the resident'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="ud-modal-close"
                  aria-label="Close"
                  onClick={() => { setActionModal(null); setActionNote(''); setActionSubmitted(false); }}
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleConfirmAction} className="ud-modal-form" noValidate>
                <div className="ud-modal-body">
                  <div className="cm-move-summary">
                    <div className="cm-move-summary-top">
                      <div className="cm-move-summary-who">
                        <span className="cm-move-summary-name">{formatResidentName(actionModal.item.resident)}</span>
                        <span className="cm-move-summary-unit">
                          Unit {actionModal.item.unit?.unitNumber || '—'}
                        </span>
                      </div>
                      <span
                        className={`badge badge-${actionModal.item.requestType === 'move_in' ? 'success' : 'warning'}`}
                      >
                        {actionModal.item.requestType === 'move_in' ? '↓ Move In' : '↑ Move Out'}
                      </span>
                    </div>

                    <div className="cm-move-summary-grid">
                      <div className="cm-move-meta-item">
                        <span className="cm-move-meta-label">Requested Date</span>
                        <span className="cm-move-meta-val">
                          {actionModal.item.requestedDate
                            ? new Date(actionModal.item.requestedDate).toLocaleDateString()
                            : '—'}
                        </span>
                      </div>
                      <div className="cm-move-meta-item">
                        <span className="cm-move-meta-label">Preferred Time</span>
                        <span className="cm-move-meta-val">{actionModal.item.preferredTime || 'Any time'}</span>
                      </div>
                      {actionModal.item.depositAmount ? (
                        <div className="cm-move-meta-item">
                          <span className="cm-move-meta-label">Deposit</span>
                          <span className="cm-move-meta-val">
                            {Number(actionModal.item.depositAmount).toLocaleString()}{' '}
                            {actionModal.item.depositPaid ? '(Paid)' : '(Unpaid)'}
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {actionModal.item.notes && (
                      <div className="cm-move-resident-note">
                        <span className="cm-move-meta-label" style={{ display: 'block', marginBottom: 3 }}>
                          Resident Notes
                        </span>
                        {actionModal.item.notes}
                      </div>
                    )}
                  </div>

                  <div className="ud-ov-field">
                    <label>{actionModal.mode === 'approve' ? 'Approval Notes (Optional)' : 'Rejection Reason *'}</label>
                    <textarea
                      className={`ud-ov-input${actionSubmitted && actionModal.mode === 'reject' && !actionNote.trim() ? ' input-error' : ''}`}
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                      rows={3}
                      placeholder={
                        actionModal.mode === 'approve'
                          ? 'Optional instructions (e.g. elevator slot, loading bay details)...'
                          : 'Enter a clear reason for declining this move request...'
                      }
                      style={{ height: 'auto', minHeight: 88, resize: 'vertical' }}
                      autoFocus
                    />
                    {actionSubmitted && actionModal.mode === 'reject' && !actionNote.trim() && (
                      <span className="field-error-text">Rejection reason is required</span>
                    )}
                  </div>
                </div>
                <div className="ud-modal-footer">
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline"
                    disabled={approving || rejecting}
                    onClick={() => { setActionModal(null); setActionNote(''); setActionSubmitted(false); }}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={`pms-act-btn ${actionModal.mode === 'approve' ? 'pms-act-btn--primary' : 'pms-act-btn--danger-solid'}`}
                    disabled={approving || rejecting}
                  >
                    {approving || rejecting ? (
                      <><Loader2 size={14} className="spin" /> Processing…</>
                    ) : actionModal.mode === 'approve' ? (
                      <><CheckCircle2 size={14} /> Approve Request</>
                    ) : (
                      <><XCircle size={14} /> Reject Request</>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
