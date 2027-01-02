import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetQuickActionsQuery,
  useCreateQuickActionMutation,
  useUpdateQuickActionMutation,
  useDeleteQuickActionMutation,
  type QuickAction,
} from '../../../store/api/portalApi';
import { useGetPropertiesQuery, useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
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
} from '../../../components/common/TableSettings';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { useConfirm } from '../../../components/DialogProvider';
import {
  Plus,
  Zap,
  X,
  Trash2,
  Edit2,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import toast from 'react-hot-toast';
import '../BillingPage/BillingPage.css';
import './QuickActionsAdminPage.css';

const ACTION_TYPES = [
  { value: 'page', label: 'Internal Page' },
  { value: 'link', label: 'External Link' },
] as const;

const PORTAL_PAGE_OPTIONS = [
  { value: '/portal/invoices', label: 'Invoices & Payments' },
  { value: '/portal/maintenance', label: 'Maintenance Requests' },
  { value: '/portal/lease', label: 'My Lease' },
  { value: '/portal/visitors', label: 'Visitors' },
  { value: '/portal/bookings', label: 'Facility Bookings' },
  { value: '/portal/community', label: 'Community' },
  { value: '/portal/move-requests', label: 'Move Requests' },
  { value: '/portal/residents', label: 'Residents' },
  { value: '/portal/profile', label: 'My Profile' },
  { value: '/portal/kyc', label: 'KYC Documents' },
  { value: '/portal/notifications', label: 'Notifications' },
  { value: '/portal/settings/notifications', label: 'Notification Preferences' },
];

const PORTAL_PAGE_LABELS: Record<string, string> = Object.fromEntries(
  PORTAL_PAGE_OPTIONS.map((o) => [o.value, o.label]),
);

const ICON_OPTIONS = [
  '💳', '🔧', '📝', '📞', '🏠', '🚗', '📋', '🔑', '📦', '🎉',
  '⚡', '🛡️', '📊', '💰', '🔔', '👤', '📧', '🏢', '🗓️', '✉️',
];

const FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'type',
    label: 'Type',
    options: [
      { value: 'page', label: 'Internal Page' },
      { value: 'link', label: 'External Link' },
    ],
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'inactive', label: 'Inactive' },
    ],
  },
];

const TABLE_COLUMNS: TableColumnDef[] = [
  { key: 'icon', label: 'Icon' },
  { key: 'label', label: 'Label', required: true },
  { key: 'type', label: 'Type' },
  { key: 'url', label: 'Destination' },
  { key: 'order', label: 'Order' },
  { key: 'status', label: 'Status' },
];

type SortField = 'label' | 'actionType' | 'sortOrder' | 'status';

interface FormState {
  propertyId: string;
  label: string;
  icon: string;
  actionType: 'page' | 'link';
  actionUrl: string;
  sortOrder: number;
}

const DEFAULT_FORM: FormState = {
  propertyId: '',
  label: '',
  icon: '⚡',
  actionType: 'page',
  actionUrl: '/portal/invoices',
  sortOrder: 0,
};

export default function QuickActionsAdminPage() {
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const canWrite = usePermission('community-quick-actions.write');
  const propertyFilter = useSelectedPropertyFilter();

  const { data: actions = [], isLoading } = useGetQuickActionsQuery(
    propertyFilter ? { propertyId: propertyFilter } : undefined,
  );
  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 100 });
  const properties = propertiesData?.data || [];
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const scopeProperties = scopeData?.data || [];
  const resolvedPropertyId = propertyFilter || scopeProperties[0]?.id || properties[0]?.id || '';

  const [createAction, { isLoading: creating }] = useCreateQuickActionMutation();
  const [updateAction, { isLoading: updating }] = useUpdateQuickActionMutation();
  const [deleteAction] = useDeleteQuickActionMutation();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<SortField> | null>({
    field: 'sortOrder',
    order: 'asc',
  });

  const tableSettings = useTableSettings('portal-quick-actions', TABLE_COLUMNS);
  const isColVisible = (key: string) => tableSettings.visibleKeys.includes(key);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingAction, setEditingAction] = useState<QuickAction | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);

  const filteredActions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = actions.filter((qa) => {
      if (typeFilter && qa.actionType !== typeFilter) return false;
      if (statusFilter === 'active' && qa.isActive === false) return false;
      if (statusFilter === 'inactive' && qa.isActive !== false) return false;
      if (q) {
        const hay = `${qa.label} ${qa.actionUrl || ''} ${qa.property?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!sortState) return list;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortState.field) {
        case 'label':
          return (a.label || '').localeCompare(b.label || '') * dir;
        case 'actionType':
          return (a.actionType || '').localeCompare(b.actionType || '') * dir;
        case 'status':
          return ((a.isActive !== false ? 1 : 0) - (b.isActive !== false ? 1 : 0)) * dir;
        case 'sortOrder':
        default:
          return ((a.sortOrder ?? 0) - (b.sortOrder ?? 0)) * dir;
      }
    });
  }, [actions, search, typeFilter, statusFilter, sortState]);

  const openCreateModal = () => {
    setEditingAction(null);
    setSubmitted(false);
    setForm({
      ...DEFAULT_FORM,
      propertyId: resolvedPropertyId,
      sortOrder: actions.length,
    });
    setModalOpen(true);
  };

  const openEditModal = (qa: QuickAction) => {
    setEditingAction(qa);
    setSubmitted(false);
    const normalizedType: 'page' | 'link' = qa.actionType === 'link' ? 'link' : 'page';
    setForm({
      propertyId: qa.propertyId || propertyFilter || '',
      label: qa.label || '',
      icon: qa.icon || '⚡',
      actionType: normalizedType,
      actionUrl: qa.actionUrl || (normalizedType === 'page' ? '/portal/invoices' : ''),
      sortOrder: qa.sortOrder ?? 0,
    });
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingAction(null);
    setSubmitted(false);
  };

  const isUrlValid = () => {
    const url = form.actionUrl.trim();
    if (!url) return false;
    if (form.actionType === 'page') return url.startsWith('/portal');
    return /^https?:\/\/.+/i.test(url);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!form.label.trim() || !isUrlValid()) return;
    const targetPropertyId = form.propertyId || resolvedPropertyId;
    if (!editingAction && !targetPropertyId) {
      toast.error('No active property selected');
      return;
    }

    try {
      if (editingAction) {
        await updateAction({
          id: editingAction.id,
          label: form.label.trim(),
          icon: form.icon || '⚡',
          actionType: form.actionType,
          actionUrl: form.actionUrl.trim(),
          sortOrder: form.sortOrder,
        }).unwrap();
        toast.success('Quick action updated');
      } else {
        await createAction({
          propertyId: targetPropertyId,
          label: form.label.trim(),
          icon: form.icon || '⚡',
          actionType: form.actionType,
          actionUrl: form.actionUrl.trim(),
          sortOrder: form.sortOrder,
        }).unwrap();
        toast.success('Quick action created');
      }
      closeModal();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to save quick action');
    }
  };

  const handleToggle = async (qa: QuickAction) => {
    const currentlyActive = qa.isActive !== false;
    try {
      await updateAction({ id: qa.id, isActive: !currentlyActive }).unwrap();
      toast.success(currentlyActive ? 'Deactivated' : 'Activated');
    } catch {
      toast.error('Failed to update status');
    }
  };

  const handleDelete = async (qa: QuickAction) => {
    if (
      !(await confirmDialog(`Delete "${qa.label}"?`, {
        danger: true,
        confirmText: 'Delete',
      }))
    ) {
      return;
    }
    try {
      await deleteAction(qa.id).unwrap();
      toast.success('Quick action deleted');
    } catch {
      toast.error('Failed to delete');
    }
  };

  const visibleColCount = tableSettings.visibleKeys.length + (canWrite ? 1 : 0);

  return (
    <div className="billing-page qa-page">
      {/* Standard Header + Top-Right Action Bar */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Zap size={22} />
          </div>
          <div>
            <h1>Portal Quick Actions</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="community-quick-actions.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={openCreateModal}
              id="add-quick-action-btn"
            >
              <Plus size={15} />
              <span>New</span>
            </button>
          </PermissionGuard>
          <TableSettingsButton settings={tableSettings} />
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Standard Filter Toolbar */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput
            id="quick-actions-search"
            value={search}
            onChange={setSearch}
            placeholder="Search..."
          />
          <AddFilterBar
            fields={FILTER_FIELDS}
            values={{ type: typeFilter, status: statusFilter }}
            onChange={(key, val) => {
              if (key === 'type') setTypeFilter(val);
              if (key === 'status') setStatusFilter(val);
            }}
            onClearAll={() => {
              setTypeFilter('');
              setStatusFilter('');
            }}
          />
        </div>
      </div>

      {/* Standard PMS Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table" id="quick-actions-table">
            <thead>
              <tr>
                {isColVisible('icon') && <th className="text-center" style={{ width: 64 }}>Icon</th>}
                <th style={{ minWidth: 180 }} aria-sort={getAriaSort(sortState?.field === 'label' ? sortState.order : null)}>
                  <SortHeaderButton
                    label="Label"
                    order={sortState?.field === 'label' ? sortState.order : null}
                    onClick={() => setSortState((prev) => cycleSortState(prev, 'label'))}
                    kind="text"
                    align="left"
                  />
                </th>
                {isColVisible('type') && (
                  <th
                    style={{ width: 150 }}
                    aria-sort={getAriaSort(sortState?.field === 'actionType' ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label="Type"
                      order={sortState?.field === 'actionType' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'actionType'))}
                      kind="text"
                      align="left"
                    />
                  </th>
                )}
                {isColVisible('url') && <th style={{ minWidth: 200 }}>Destination</th>}
                {isColVisible('order') && (
                  <th
                    className="text-right"
                    style={{ width: 96 }}
                    aria-sort={getAriaSort(sortState?.field === 'sortOrder' ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label="Order"
                      order={sortState?.field === 'sortOrder' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'sortOrder'))}
                      kind="number"
                      align="right"
                    />
                  </th>
                )}
                {isColVisible('status') && (
                  <th
                    className="text-center"
                    style={{ width: 100 }}
                    aria-sort={getAriaSort(sortState?.field === 'status' ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label="Status"
                      order={sortState?.field === 'status' ? sortState.order : null}
                      onClick={() => setSortState((prev) => cycleSortState(prev, 'status'))}
                      kind="text"
                      align="center"
                    />
                  </th>
                )}
                {canWrite && (
                  <th className="text-right" style={{ width: 96 }}>
                    Actions
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleColCount} />
              ) : filteredActions.length === 0 ? (
                <tr>
                  <td colSpan={visibleColCount}>
                    <div className="billing-empty">No quick actions configured.</div>
                  </td>
                </tr>
              ) : (
                filteredActions.map((qa) => {
                  const isActive = qa.isActive !== false;
                  return (
                    <tr key={qa.id} className={!isActive ? 'qa-row-inactive' : undefined}>
                      {isColVisible('icon') && (
                        <td className="text-center qa-icon-cell">{qa.icon || '⚡'}</td>
                      )}
                      <td>
                        {canWrite ? (
                          <span className="user-name-link" onClick={() => openEditModal(qa)}>
                            {qa.label}
                          </span>
                        ) : (
                          <span className="cell-primary">{qa.label}</span>
                        )}
                      </td>
                      {isColVisible('type') && (
                        <td>
                          <span className={`inv-status inv-status--${qa.actionType === 'link' ? 'sent' : 'paid'}`}>
                            {qa.actionType === 'link' ? 'External Link' : 'Internal Page'}
                          </span>
                        </td>
                      )}
                      {isColVisible('url') && (
                        <td>
                          {qa.actionUrl ? (
                            <span
                              className="qa-url-cell"
                              title={
                                qa.actionType === 'page'
                                  ? PORTAL_PAGE_LABELS[qa.actionUrl] || qa.actionUrl
                                  : qa.actionUrl
                              }
                            >
                              {qa.actionType === 'page'
                                ? PORTAL_PAGE_LABELS[qa.actionUrl] || qa.actionUrl
                                : qa.actionUrl}
                              {qa.actionType === 'link' && <ExternalLink size={12} />}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      )}
                      {isColVisible('order') && (
                        <td className="text-right">{qa.sortOrder}</td>
                      )}
                      {isColVisible('status') && (
                        <td className="text-center">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isActive}
                            aria-label={`${isActive ? 'Deactivate' : 'Activate'} ${qa.label}`}
                            className={`qa-switch${isActive ? ' is-on' : ''}`}
                            disabled={!canWrite}
                            onClick={() => handleToggle(qa)}
                          >
                            <span className="qa-switch-thumb" />
                          </button>
                        </td>
                      )}
                      {canWrite && (
                        <td className="text-right">
                          <div className="qa-row-actions">
                            <button
                              type="button"
                              className="btn-icon"
                              onClick={() => openEditModal(qa)}
                              title="Edit"
                            >
                              <Edit2 size={13} />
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
                              onClick={() => handleDelete(qa)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="qa-modal-overlay" onClick={closeModal} role="dialog" aria-modal="true">
          <div className="qa-modal" onClick={(e) => e.stopPropagation()}>
            <div className="qa-modal-head">
              <h2>{editingAction ? 'Edit Quick Action' : 'New Quick Action'}</h2>
              <button type="button" className="qa-modal-close" onClick={closeModal} aria-label="Close">
                <X size={17} />
              </button>
            </div>

            <form onSubmit={handleSubmit} noValidate>
              <div className="qa-modal-body">
                <div className="qa-form-grid">
                  <div className="qa-field">
                    <label htmlFor="qa-label">Label *</label>
                    <input
                      id="qa-label"
                      type="text"
                      className={`qa-input${submitted && !form.label.trim() ? ' input-error' : ''}`}
                      value={form.label}
                      onChange={(e) => setForm({ ...form, label: e.target.value })}
                      placeholder="e.g. Pay Invoice"
                    />
                    {submitted && !form.label.trim() && (
                      <span className="field-error-text">Label is required</span>
                    )}
                  </div>

                  <div className="qa-field">
                    <label htmlFor="qa-order">Sort Order</label>
                    <input
                      id="qa-order"
                      type="number"
                      min={0}
                      className="qa-input"
                      value={form.sortOrder}
                      onChange={(e) => setForm({ ...form, sortOrder: parseInt(e.target.value, 10) || 0 })}
                    />
                  </div>

                  <div className="qa-field">
                    <label htmlFor="qa-type">Action Type *</label>
                    <select
                      id="qa-type"
                      className="qa-select"
                      value={form.actionType}
                      onChange={(e) => {
                        const nextType = e.target.value as 'page' | 'link';
                        setForm({
                          ...form,
                          actionType: nextType,
                          actionUrl: nextType === 'page' ? '/portal/invoices' : '',
                        });
                      }}
                    >
                      {ACTION_TYPES.map((at) => (
                        <option key={at.value} value={at.value}>
                          {at.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="qa-field">
                    <label htmlFor="qa-url">
                      {form.actionType === 'page' ? 'Portal Page *' : 'External URL *'}
                    </label>
                    {form.actionType === 'page' ? (
                      <select
                        id="qa-url"
                        className={`qa-select${submitted && !isUrlValid() ? ' input-error' : ''}`}
                        value={form.actionUrl}
                        onChange={(e) => setForm({ ...form, actionUrl: e.target.value })}
                      >
                        {PORTAL_PAGE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="qa-url"
                        type="url"
                        className={`qa-input${submitted && !isUrlValid() ? ' input-error' : ''}`}
                        value={form.actionUrl}
                        onChange={(e) => setForm({ ...form, actionUrl: e.target.value })}
                        placeholder="https://example.com"
                      />
                    )}
                    {submitted && !isUrlValid() && (
                      <span className="field-error-text">
                        {form.actionType === 'page'
                          ? 'Please select a portal page'
                          : 'Enter a valid URL starting with https:// or http://'}
                      </span>
                    )}
                  </div>

                  <div className="qa-field qa-field--full">
                    <label>Icon</label>
                    <div className="qa-icon-grid">
                      {ICON_OPTIONS.map((ic) => (
                        <button
                          key={ic}
                          type="button"
                          className={`qa-icon-opt${form.icon === ic ? ' is-selected' : ''}`}
                          onClick={() => setForm({ ...form, icon: ic })}
                        >
                          {ic}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="qa-modal-foot">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--outline"
                  onClick={closeModal}
                  disabled={creating || updating}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="pms-act-btn pms-act-btn--primary"
                  disabled={creating || updating}
                >
                  {(creating || updating) && <Loader2 size={14} className="spin" />}
                  <span>
                    {creating || updating
                      ? 'Saving...'
                      : editingAction
                        ? 'Save Changes'
                        : 'Create'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
