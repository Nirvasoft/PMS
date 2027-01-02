import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetLeaseClausesQuery,
  useCreateLeaseClauseMutation,
  useDeleteLeaseClauseMutation,
  type LeaseClause,
} from '../../../store/api/leasesApi';
import { BookOpen, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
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
  type TableSettingsApi,
} from '../../../components/common/TableSettings';
import './LeasesPage.css';
import './LeaseClausesPage.css';

export type LeaseClauseColKey = 'title' | 'category' | 'content' | 'isStandard' | 'createdAt';

export const LEASE_CLAUSE_COLUMNS: TableColumnDef[] = [
  { key: 'title', label: 'Title', required: true },
  { key: 'category', label: 'Category' },
  { key: 'content', label: 'Content' },
  { key: 'isStandard', label: 'Type' },
  { key: 'createdAt', label: 'Created' },
];

const CATEGORIES = [
  { value: 'general', label: 'General' },
  { value: 'payment', label: 'Payment' },
  { value: 'termination', label: 'Termination' },
  { value: 'use', label: 'Use' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'other', label: 'Other' },
];

type ClauseSortField = 'title' | 'category' | 'content' | 'isStandard' | 'createdAt';

interface LeaseClausesPageProps {
  embedded?: boolean;
  showCreateForm?: boolean;
  onShowCreateFormChange?: (open: boolean) => void;
  tableSettings?: TableSettingsApi;
}

const INITIAL_FORM = {
  title: '',
  content: '',
  category: 'general',
  isStandard: false,
};

function formatCategory(cat: string | null | undefined): string {
  if (!cat) return 'General';
  const found = CATEGORIES.find((c) => c.value === cat);
  if (found) return found.label;
  return cat.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default function LeaseClausesPage({
  embedded = false,
  showCreateForm,
  onShowCreateFormChange,
  tableSettings: externalTableSettings,
}: LeaseClausesPageProps = {}) {
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const internalTableSettings = useTableSettings('leases.clauses', LEASE_CLAUSE_COLUMNS);
  const activeTableSettings = externalTableSettings || internalTableSettings;
  const visibleCols = activeTableSettings.visibleKeys as LeaseClauseColKey[];
  const { data, isLoading } = useGetLeaseClausesQuery();
  const [create, { isLoading: creating }] = useCreateLeaseClauseMutation();
  const [del] = useDeleteLeaseClauseMutation();

  const [internalShowForm, setInternalShowForm] = useState(false);
  const showForm = showCreateForm !== undefined ? showCreateForm : internalShowForm;
  const setShowForm = (val: boolean) => {
    if (onShowCreateFormChange) {
      onShowCreateFormChange(val);
    } else {
      setInternalShowForm(val);
    }
  };

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [standardFilter, setStandardFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<ClauseSortField> | null>(null);

  const [attempted, setAttempted] = useState(false);
  const [form, setForm] = useState(INITIAL_FORM);

  const clauses = data?.data || [];

  const closeModal = () => {
    setShowForm(false);
    setAttempted(false);
  };

  useEffect(() => {
    if (!showForm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showForm]);

  const filterFields = useMemo<FilterFieldDef[]>(
    () => [
      {
        key: 'category',
        label: 'Category',
        options: CATEGORIES,
      },
      {
        key: 'standard',
        label: 'Type',
        options: [
          { value: 'standard', label: 'Standard' },
          { value: 'optional', label: 'Optional' },
        ],
      },
    ],
    [],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = clauses.filter((c) => {
      if (categoryFilter && (c.category || 'general') !== categoryFilter) return false;
      if (standardFilter === 'standard' && !c.isStandard) return false;
      if (standardFilter === 'optional' && c.isStandard) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.content.toLowerCase().includes(q) ||
        (c.category || '').toLowerCase().includes(q)
      );
    });

    if (!sortState) return list;
    const mult = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortState.field) {
        case 'title':
          return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) * mult;
        case 'category':
          return (
            formatCategory(a.category).localeCompare(formatCategory(b.category), undefined, {
              sensitivity: 'base',
            }) * mult
          );
        case 'content':
          return a.content.localeCompare(b.content, undefined, { sensitivity: 'base' }) * mult;
        case 'isStandard':
          return ((a.isStandard ? 1 : 0) - (b.isStandard ? 1 : 0)) * mult;
        case 'createdAt':
          return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * mult;
        default:
          return 0;
      }
    });
  }, [clauses, search, categoryFilter, standardFilter, sortState]);

  const handleToggleSort = (field: ClauseSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setAttempted(true);
    if (!form.title.trim() || !form.content.trim()) {
      toast.error('Title and content are required');
      return;
    }
    try {
      await create({
        title: form.title.trim(),
        content: form.content.trim(),
        category: form.category || null,
        isStandard: form.isStandard,
      }).unwrap();
      toast.success('Clause created');
      setShowForm(false);
      setAttempted(false);
      setForm(INITIAL_FORM);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to create clause');
    }
  };

  const handleDelete = async (id: string, title: string) => {
    if (!(await confirmDialog(`Delete clause "${title}"?`, { danger: true, confirmText: 'Delete' }))) {
      return;
    }
    try {
      await del(id).unwrap();
      toast.success('Clause deleted');
    } catch {
      toast.error('Failed to delete clause');
    }
  };

  return (
    <div className={`lc-page${embedded ? ' lc-page-embedded' : ''}`}>
      {!embedded && (
        <div className="page-header lc-header">
          <div className="page-title-row">
            <div className="page-icon-lg">
              <BookOpen size={22} />
            </div>
            <div>
              <h1>Clause Library</h1>
              <p>
                {isLoading ? (
                  <span
                    className="pms-skeleton-line"
                    style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                  />
                ) : (
                  `${clauses.length} total`
                )}
              </p>
            </div>
          </div>
          <div className="pms-action-bar">
            <PermissionGuard permission="leases.update">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => {
                  setAttempted(false);
                  setShowForm(true);
                }}
              >
                New
              </button>
            </PermissionGuard>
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
      )}

      {/* Standard Filter Toolbar */}
      <div className="lease-filters lc-filters">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search..."
          ariaLabel="Search lease clauses"
        />
        <AddFilterBar
          fields={filterFields}
          values={{
            category: categoryFilter,
            standard: standardFilter,
          }}
          onChange={(key, value) => {
            if (key === 'category') setCategoryFilter(value);
            if (key === 'standard') setStandardFilter(value);
          }}
          onClearAll={() => {
            setCategoryFilter('');
            setStandardFilter('');
          }}
        />
      </div>

      {/* Standard PMS Table */}
      <div className="lease-table-wrap lc-table-wrap">
        <TableScrollWrapper>
          <table className="lease-table billing-table lc-table">
            <thead>
              <tr>
                {visibleCols.map((colKey) => {
                  const colOrder = sortState?.field === colKey ? sortState.order : null;
                  switch (colKey) {
                    case 'title':
                      return (
                        <th key="title" className="col-lc-title" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Title" order={colOrder} onClick={() => handleToggleSort('title')} />
                        </th>
                      );
                    case 'category':
                      return (
                        <th key="category" className="col-lc-category" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Category" order={colOrder} onClick={() => handleToggleSort('category')} />
                        </th>
                      );
                    case 'content':
                      return (
                        <th key="content" className="col-lc-content" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Content" order={colOrder} onClick={() => handleToggleSort('content')} />
                        </th>
                      );
                    case 'isStandard':
                      return (
                        <th key="isStandard" className="col-lc-type" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Type" order={colOrder} onClick={() => handleToggleSort('isStandard')} />
                        </th>
                      );
                    case 'createdAt':
                      return (
                        <th key="createdAt" className="col-lc-created text-right" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Created" order={colOrder} onClick={() => handleToggleSort('createdAt')} kind="date" align="right" />
                        </th>
                      );
                    default:
                      return null;
                  }
                })}
                <th className="col-action text-center" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} rows={6} />
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length + 1} className="lc-empty-cell">
                    {clauses.length === 0
                      ? 'No clauses yet. Click New to add your first reusable lease clause.'
                      : 'No clauses match your current filters.'}
                  </td>
                </tr>
              ) : (
                filtered.map((c: LeaseClause) => (
                  <tr key={c.id}>
                    {visibleCols.map((colKey) => {
                      switch (colKey) {
                        case 'title':
                          return (
                            <td key="title" className="col-lc-title">
                              <span className="lc-title-text" title={c.title}>{c.title}</span>
                            </td>
                          );
                        case 'category':
                          return <td key="category" className="col-lc-category">{formatCategory(c.category)}</td>;
                        case 'content':
                          return (
                            <td key="content" className="col-lc-content">
                              <span className="lc-content-preview" title={c.content}>
                                {c.content}
                              </span>
                            </td>
                          );
                        case 'isStandard':
                          return (
                            <td key="isStandard" className="col-lc-type">
                              <span className={`lc-type-text ${c.isStandard ? 'is-standard' : 'is-optional'}`}>
                                {c.isStandard ? 'Standard' : 'Optional'}
                              </span>
                            </td>
                          );
                        case 'createdAt':
                          return (
                            <td key="createdAt" className="col-lc-created text-right lc-num-cell lc-date-cell">
                              {new Date(c.createdAt).toLocaleDateString()}
                            </td>
                          );
                        default:
                          return null;
                      }
                    })}
                    <td className="col-action text-center">
                      <PermissionGuard permission="leases.update">
                        <button
                          type="button"
                          className="lc-delete-btn"
                          onClick={() => handleDelete(c.id, c.title)}
                          title="Delete clause"
                          aria-label={`Delete clause ${c.title}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </PermissionGuard>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* Standard PMS Modal: New Clause */}
      {showForm && (
        <div
          className="lc-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lc-create-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div className="lc-modal-box">
            <div className="lc-modal-head">
              <div>
                <h2 id="lc-create-modal-title">New Clause</h2>
                <p>Add a reusable legal clause for lease templates and agreements.</p>
              </div>
              <button
                type="button"
                className="lc-modal-close"
                onClick={closeModal}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreate}>
              <div className="lc-modal-body">
                <div className="lc-form-grid">
                  <div className="lc-field">
                    <label>
                      Title <span className="lc-req">*</span>
                    </label>
                    <input
                      className={attempted && !form.title.trim() ? 'input-error' : ''}
                      value={form.title}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                      placeholder="e.g. Pet Policy"
                      autoFocus
                    />
                    {attempted && !form.title.trim() && (
                      <span className="lc-field-error">Title is required</span>
                    )}
                  </div>

                  <div className="lc-field">
                    <label>Category</label>
                    <select
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lc-field lc-field-full">
                    <label>
                      Content <span className="lc-req">*</span>
                    </label>
                    <textarea
                      rows={5}
                      className={attempted && !form.content.trim() ? 'input-error' : ''}
                      value={form.content}
                      onChange={(e) => setForm({ ...form, content: e.target.value })}
                      placeholder="Full clause text…"
                    />
                    {attempted && !form.content.trim() && (
                      <span className="lc-field-error">Content is required</span>
                    )}
                  </div>

                  <div className="lc-checkbox-field lc-field-full">
                    <label>
                      <input
                        type="checkbox"
                        checked={form.isStandard}
                        onChange={(e) => setForm({ ...form, isStandard: e.target.checked })}
                      />
                      <span>Standard clause (auto-included in templates)</span>
                    </label>
                  </div>
                </div>
              </div>

              <div className="lc-modal-footer">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--outline"
                  onClick={closeModal}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="pms-act-btn pms-act-btn--primary"
                  disabled={creating}
                >
                  {creating ? 'Creating…' : 'Create Clause'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
