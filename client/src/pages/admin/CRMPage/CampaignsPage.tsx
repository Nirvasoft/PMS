import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetCampaignsQuery, useCreateCampaignMutation, useUpdateCampaignMutation,
  useDeleteCampaignMutation,
  useGetCampaignROIQuery, type CampaignItem,
} from '../../../store/api/crmApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  Megaphone,
  X,
  Trash2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import './CRMPage.css';
import { formatLocalIsoDate } from '../../../utils/formatDate';

const CAMPAIGN_COLUMNS: TableColumnDef[] = [
  { key: 'name',        label: 'Campaign',    required: true },
  { key: 'channel',     label: 'Channel' },
  { key: 'budget',      label: 'Budget' },
  { key: 'dates',       label: 'Dates' },
  { key: 'totalLeads',  label: 'Leads' },
  { key: 'conversions', label: 'Conversions', defaultHidden: true },
  { key: 'roi',         label: 'ROI',         defaultHidden: true },
  { key: 'status',      label: 'Status' },
];

const CAMPAIGN_COL_WIDTH: Record<string, string> = {
  name:        'minmax(170px, 1.45fr)',
  channel:     'minmax(104px, 0.9fr)',
  budget:      'minmax(104px, 0.9fr)',
  dates:       'minmax(155px, 1.35fr)',
  totalLeads:  'minmax(74px, 0.65fr)',
  conversions: 'minmax(104px, 0.85fr)',
  roi:         'minmax(78px, 0.7fr)',
  status:      'minmax(96px, 0.8fr)',
};

function formatCampaignDuration(startDate?: string | null, endDate?: string | null): string | null {
  if (!startDate || !endDate) return null;
  const s = new Date(startDate).getTime();
  const e = new Date(endDate).getTime();
  if (isNaN(s) || isNaN(e) || e < s) return null;
  const days = Math.max(1, Math.round((e - s) / (1000 * 60 * 60 * 24)) + 1);
  if (days >= 60) {
    const months = Math.round(days / 30);
    return `${months} mo`;
  }
  return `${days} d`;
}

const CAMPAIGN_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
];

const CAMPAIGN_CHANNEL_OPTIONS = [
  { value: 'email', label: 'Email' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'google_ads', label: 'Google Ads' },
  { value: 'portal', label: 'Portal' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'sms', label: 'SMS' },
  { value: 'other', label: 'Other' },
];

const CAMPAIGN_FILTER_FIELDS: FilterFieldDef[] = [
  { key: 'status', label: 'Status', options: CAMPAIGN_STATUS_OPTIONS },
  { key: 'channel', label: 'Channel', options: CAMPAIGN_CHANNEL_OPTIONS },
];

export default function CampaignsPage() {
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<CampaignItem | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<'name' | 'budget' | 'totalLeads' | 'roi'> | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const debouncedSearch = useDebouncedValue(search, 300);
  const activePropertyFilter = useSelectedPropertyFilter();
  const tableSettings = useTableSettings('crm_campaigns_list_v3', CAMPAIGN_COLUMNS);
  const visibleColumns = useMemo(
    () =>
      tableSettings.visibleKeys
        .map((k) => CAMPAIGN_COLUMNS.find((c) => c.key === k))
        .filter((c): c is TableColumnDef => Boolean(c)),
    [tableSettings.visibleKeys],
  );
  const gridTemplateColumns = useMemo(
    () => `${visibleColumns.map((c) => CAMPAIGN_COL_WIDTH[c.key] || '1fr').join(' ')} 44px`,
    [visibleColumns],
  );

  const handleToggleSort = (field: 'name' | 'budget' | 'totalLeads' | 'roi') => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  // Reset pagination whenever filters or the sidebar's Active Property change.
  useEffect(() => {
    setPage(1);
  }, [activePropertyFilter, debouncedSearch, statusFilter, channelFilter]);

  const { data, isLoading } = useGetCampaignsQuery({
    propertyId: activePropertyFilter || undefined,
    search: debouncedSearch || undefined,
    status: statusFilter || undefined,
    channel: channelFilter || undefined,
    page, limit: pageSize,
    ...(sortState ? { sort: sortState.field, order: sortState.order } : {}),
  });

  const campaigns = data?.data || [];
  const meta = data?.meta;
  const hasFilters = !!search.trim() || !!statusFilter || !!channelFilter;

  return (
    <div className="campaigns-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Megaphone size={22} />
          </div>
          <div>
            <h1>Marketing Campaigns</h1>
            <p>
              {meta ? `${meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="crm-campaigns.write">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => setShowCreate(true)}>
              New
            </button>
          </PermissionGuard>
          <TableSettingsButton settings={tableSettings} />
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
            Close
          </button>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="pipeline-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={CAMPAIGN_FILTER_FIELDS}
          values={{
            status: statusFilter,
            channel: channelFilter,
          }}
          onChange={(key, value) => {
            if (key === 'status') setStatusFilter(value);
            else if (key === 'channel') setChannelFilter(value);
          }}
          onClearAll={() => {
            setStatusFilter('');
            setChannelFilter('');
          }}
        />
      </div>

      {/* Table */}
      <div className="campaign-table-wrap">
        <TableScrollWrapper className="tenant-table-scroll">
          <div className="campaign-table-inner">
            <div className="campaign-table-header" style={{ gridTemplateColumns }}>
              {visibleColumns.map((col) => {
                if (col.key === 'name') {
                  return (
                    <span key={col.key} aria-sort={getAriaSort(sortState?.field === 'name' ? sortState.order : null)}>
                      <SortHeaderButton
                        label="Campaign"
                        order={sortState?.field === 'name' ? sortState.order : null}
                        onClick={() => handleToggleSort('name')}
                      />
                    </span>
                  );
                }
                if (col.key === 'budget') {
                  return (
                    <span key={col.key} aria-sort={getAriaSort(sortState?.field === 'budget' ? sortState.order : null)}>
                      <SortHeaderButton
                        label="Budget"
                        order={sortState?.field === 'budget' ? sortState.order : null}
                        onClick={() => handleToggleSort('budget')}
                        kind="number"
                      />
                    </span>
                  );
                }
                if (col.key === 'totalLeads') {
                  return (
                    <span key={col.key} className="camp-col-center" aria-sort={getAriaSort(sortState?.field === 'totalLeads' ? sortState.order : null)}>
                      <SortHeaderButton
                        label="Leads"
                        order={sortState?.field === 'totalLeads' ? sortState.order : null}
                        onClick={() => handleToggleSort('totalLeads')}
                        kind="number"
                      />
                    </span>
                  );
                }
                if (col.key === 'roi') {
                  return (
                    <span key={col.key} className="camp-col-center" aria-sort={getAriaSort(sortState?.field === 'roi' ? sortState.order : null)}>
                      <SortHeaderButton
                        label="ROI"
                        order={sortState?.field === 'roi' ? sortState.order : null}
                        onClick={() => handleToggleSort('roi')}
                        kind="number"
                      />
                    </span>
                  );
                }
                return (
                  <span
                    key={col.key}
                    className={col.key === 'conversions' || col.key === 'status' ? 'camp-col-center' : undefined}
                  >
                    {col.label}
                  </span>
                );
              })}
              <span></span>
            </div>
            {isLoading ? (
              <TableSkeleton columns={visibleColumns.length + 1} rows={6} showHeader={false} style={{ border: 'none', borderRadius: 0 }} />
            ) : campaigns.length === 0 ? (
              <div className="table-empty"><Megaphone size={40} /><p>No campaigns found{hasFilters ? ' — try clearing filters' : ''}</p></div>
            ) : (
              campaigns.map((c: CampaignItem) => (
                <CampaignRow
                  key={c.id}
                  campaign={c}
                  visibleColumns={visibleColumns}
                  gridTemplateColumns={gridTemplateColumns}
                  onEdit={() => setEditingCampaign(c)}
                />
              ))
            )}
          </div>
        </TableScrollWrapper>

        {/* Pagination */}
        {meta && meta.total > 25 && (
          <div className="campaign-pagination billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
            </div>

            <div className="page-btns">
              <button
                disabled={page === 1}
                onClick={() => setPage(p => p - 1)}
                title="Previous page"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="page-num-display">
                Page {meta.page} of {Math.max(meta.totalPages, 1)}
              </span>
              <button
                disabled={page >= meta.totalPages}
                onClick={() => setPage(p => p + 1)}
                title="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create Modal */}
      {showCreate && (
        <CampaignFormModal
          activePropertyId={activePropertyFilter}
          onClose={() => setShowCreate(false)}
        />
      )}

      {/* Edit Modal */}
      {editingCampaign && (
        <CampaignFormModal
          campaign={editingCampaign}
          activePropertyId={activePropertyFilter}
          onClose={() => setEditingCampaign(null)}
        />
      )}
    </div>
  );
}

function CampaignRow({
  campaign,
  visibleColumns,
  gridTemplateColumns,
  onEdit,
}: {
  campaign: CampaignItem;
  visibleColumns: TableColumnDef[];
  gridTemplateColumns: string;
  onEdit: () => void;
}) {
  const { data: roiData } = useGetCampaignROIQuery(campaign.id, {
    skip: typeof campaign.roi === 'number',
  });
  const [deleteCampaign, { isLoading: isDeleting }] = useDeleteCampaignMutation();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const roiValue = typeof campaign.roi === 'number' ? campaign.roi : roiData?.data?.roi;

  const handleDelete = async () => {
    try {
      await deleteCampaign(campaign.id).unwrap();
      toast.success('Campaign deleted');
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to delete');
    }
  };

  return (
    <>
      <div className="campaign-row" style={{ gridTemplateColumns }}>
        {visibleColumns.map((col) => {
          switch (col.key) {
            case 'name':
              return (
                <div key={col.key}>
                  <button
                    type="button"
                    className="camp-name user-name-link"
                    style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                    onClick={onEdit}
                  >
                    {campaign.name}
                  </button>
                </div>
              );
            case 'channel':
              return (
                <div key={col.key}>
                  {campaign.channel ? <span className="camp-channel">{campaign.channel.replace(/_/g, ' ')}</span> : '—'}
                </div>
              );
            case 'budget':
              return <div key={col.key} className="camp-num">{campaign.budget ? `$${Number(campaign.budget).toLocaleString()}` : '—'}</div>;
            case 'dates': {
              const duration = formatCampaignDuration(campaign.startDate, campaign.endDate);
              return (
                <div key={col.key} className="camp-dates">
                  <div className="camp-dates-stack">
                    <span>{campaign.startDate ? new Date(campaign.startDate).toLocaleDateString() : '—'}</span>
                    <span>{campaign.endDate ? new Date(campaign.endDate).toLocaleDateString() : '—'}</span>
                  </div>
                  {duration && <span className="camp-dates-duration">{duration}</span>}
                </div>
              );
            }
            case 'totalLeads':
              return <div key={col.key} className="camp-col-center camp-num" style={{ fontWeight: 600 }}>{campaign.totalLeads}</div>;
            case 'conversions':
              return <div key={col.key} className="camp-col-center camp-num" style={{ fontWeight: 600 }}>{campaign.totalConversions}</div>;
            case 'roi':
              return (
                <div key={col.key} className="camp-col-center">
                  {typeof roiValue === 'number' ? (
                    <span className={`camp-roi ${roiValue >= 0 ? 'positive' : 'negative'}`}>
                      {roiValue >= 0 ? '+' : ''}{roiValue}%
                    </span>
                  ) : '—'}
                </div>
              );
            case 'status':
              return (
                <div key={col.key} className="camp-col-center">
                  <span className={`camp-status-badge status-${campaign.status}`}>{campaign.status}</span>
                </div>
              );
            default:
              return <div key={col.key}>—</div>;
          }
        })}
        <PermissionGuard permission="crm-campaigns.write">
          <div className="camp-actions">
            <button type="button" className="row-btn-delete" onClick={(e) => { e.stopPropagation(); setShowDeleteConfirm(true); }} title="Delete campaign">
              <Trash2 size={13} />
            </button>
          </div>
        </PermissionGuard>
      </div>

      {/* Delete Confirmation Dialog */}
      {showDeleteConfirm && (
        <div className="ud-modal-overlay" onClick={() => setShowDeleteConfirm(false)}>
          <div className="ud-modal-box" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>Delete Campaign</h2>
                <p>This action cannot be undone</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setShowDeleteConfirm(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="ud-modal-body">
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                Are you sure you want to delete <strong>{campaign.name}</strong>?
                {campaign.totalLeads > 0 && (
                  <span className="delete-confirm-warning" style={{ display: 'block', marginTop: 8 }}>
                    This campaign has {campaign.totalLeads} associated lead{campaign.totalLeads > 1 ? 's' : ''}. They will be unlinked but not deleted.
                  </span>
                )}
              </p>
            </div>
            <div className="ud-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowDeleteConfirm(false)}>Cancel</button>
              <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={handleDelete} disabled={isDeleting}>
                {isDeleting ? 'Deleting…' : 'Delete Campaign'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Shared Create / Edit Modal ──────────────

function CampaignFormModal({ campaign, activePropertyId, onClose }: {
  campaign?: CampaignItem;
  activePropertyId: string;
  onClose: () => void;
}) {
  const isEdit = !!campaign;
  const [createCampaign, { isLoading: isCreating }] = useCreateCampaignMutation();
  const [updateCampaign, { isLoading: isUpdating }] = useUpdateCampaignMutation();
  const isSaving = isCreating || isUpdating;

  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [form, setForm] = useState({
    name: campaign?.name || '',
    channel: campaign?.channel || 'email',
    budget: campaign?.budget ? Number(campaign.budget).toString() : '',
    startDate: campaign?.startDate ? campaign.startDate.substring(0, 10) : formatLocalIsoDate(),
    endDate: campaign?.endDate ? campaign.endDate.substring(0, 10) : '',
    status: campaign?.status || 'active',
  });
  const set = (key: string, value: string) => setForm(f => ({ ...f, [key]: value }));

  const handleSubmit = async () => {
    setHasAttemptedSubmit(true);
    if (!form.name.trim()) {
      toast.error('Campaign name is required');
      return;
    }
    try {
      if (isEdit) {
        // Only send changed fields
        const data: Record<string, unknown> = {};
        if (form.name !== campaign!.name) data.name = form.name;
        if (form.channel !== campaign!.channel) data.channel = form.channel;
        const newBudget = form.budget ? Number(form.budget) : null;
        const oldBudget = campaign!.budget ? Number(campaign!.budget) : null;
        if (newBudget !== oldBudget) data.budget = newBudget;
        const newStart = form.startDate || null;
        const oldStart = campaign!.startDate ? campaign!.startDate.substring(0, 10) : null;
        if (newStart !== oldStart) data.startDate = newStart;
        const newEnd = form.endDate || null;
        const oldEnd = campaign!.endDate ? campaign!.endDate.substring(0, 10) : null;
        if (newEnd !== oldEnd) data.endDate = newEnd;
        if (form.status !== campaign!.status) data.status = form.status;

        if (Object.keys(data).length === 0) { onClose(); return; }

        await updateCampaign({ id: campaign!.id, data }).unwrap();
        toast.success('Campaign updated');
      } else {
        await createCampaign({
          name: form.name,
          propertyId: activePropertyId || undefined,
          channel: form.channel || undefined,
          budget: form.budget ? Number(form.budget) : undefined,
          startDate: form.startDate || undefined,
          endDate: form.endDate || undefined,
        }).unwrap();
        toast.success('Campaign created');
      }
      onClose();
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || `Failed to ${isEdit ? 'update' : 'create'} campaign`);
    }
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 520 }} onClick={e => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>{isEdit ? 'Edit Campaign' : 'New Marketing Campaign'}</h2>
            <p>{isEdit ? 'Update campaign channel, budget, and schedule' : 'Configure campaign channel, target budget, and schedule'}</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form
          className="ud-modal-form"
          noValidate
          onSubmit={e => {
            e.preventDefault();
            handleSubmit();
          }}
        >
          <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="ud-ov-field">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label>Campaign Name *</label>
                <span style={{ fontSize: '0.72rem', color: form.name.length >= 25 ? '#f59e0b' : 'var(--text-muted)' }}>
                  {form.name.length} / 25
                </span>
              </div>
              <input
                className={`ud-ov-input${hasAttemptedSubmit && !form.name.trim() ? ' input-error' : ''}`}
                value={form.name}
                maxLength={25}
                onChange={e => set('name', e.target.value)}
                placeholder="e.g. Summer Promo 2026"
                autoFocus
              />
              {hasAttemptedSubmit && !form.name.trim() && (
                <span className="field-error-text">Campaign name is required</span>
              )}
            </div>

            <div className="ud-edit-grid">
              <div className="ud-ov-field">
                <label>Channel</label>
                <select className="ud-ov-input" value={form.channel} onChange={e => set('channel', e.target.value)}>
                  <option value="email">Email</option>
                  <option value="facebook">Facebook</option>
                  <option value="google_ads">Google Ads</option>
                  <option value="portal">Portal</option>
                  <option value="instagram">Instagram</option>
                  <option value="sms">SMS</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="ud-ov-field">
                <label>Budget</label>
                <input
                  className="ud-ov-input"
                  type="number"
                  value={form.budget}
                  onChange={e => set('budget', e.target.value)}
                  placeholder="0.00"
                  min="0"
                />
              </div>
            </div>

            <div className="ud-edit-grid">
              <div className="ud-ov-field">
                <label>Start Date</label>
                <input
                  className="ud-ov-input"
                  type="date"
                  value={form.startDate}
                  onChange={e => set('startDate', e.target.value)}
                />
              </div>
              <div className="ud-ov-field">
                <label>End Date</label>
                <input
                  className="ud-ov-input"
                  type="date"
                  value={form.endDate}
                  onChange={e => set('endDate', e.target.value)}
                />
              </div>
            </div>

            {isEdit && (
              <div className="ud-ov-field">
                <label>Status</label>
                <select className="ud-ov-input" value={form.status} onChange={e => set('status', e.target.value)}>
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
            )}
          </div>

          <div className="ud-modal-footer">
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={isSaving}>
              {isSaving ? 'Saving…' : isEdit ? 'Save' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
