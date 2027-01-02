import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetChargeCategoriesQuery, useCreateChargeCategoryMutation,
  useUpdateChargeCategoryMutation, useDeleteChargeCategoryMutation,
  type ChargeCategory,
} from '../../../store/api/billingApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { Tag, X, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAlertDialog, useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import toast from 'react-hot-toast';
import './BillingPage.css';

const CHARGE_CATEGORY_COLUMNS: TableColumnDef[] = [
  { key: 'code',            label: 'Code',         required: true },
  { key: 'description',     label: 'Description' },
  { key: 'monthly',         label: 'Monthly' },
  { key: 'chargeTypeCount', label: 'Charge Types' },
];

const CHARGE_CATEGORY_COL_META: Record<string, { width?: number; minWidth?: number; align?: 'center' }> = {
  code:            { width: 150 },
  description:     { minWidth: 220 },
  monthly:         { width: 110, align: 'center' },
  chargeTypeCount: { width: 125, align: 'center' },
};

const CHARGE_CATEGORY_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'monthly',
    label: 'Frequency',
    options: [
      { value: 'monthly', label: 'Monthly Only' },
      { value: 'non_monthly', label: 'Non-Monthly' },
    ],
  },
  {
    key: 'type',
    label: 'Type',
    options: [
      { value: 'custom', label: 'Custom Categories' },
      { value: 'system', label: 'System Categories' },
    ],
  },
];

export default function ChargeCategoriesPage() {
  const navigate = useNavigate();
  const propertyId = useSelectedPropertyId();
  const canUpdate = usePermission('charge-category.update');
  const tableSettings = useTableSettings('billing_charge_categories_list', CHARGE_CATEGORY_COLUMNS);
  const visibleColumns = useMemo(
    () =>
      tableSettings.visibleKeys
        .map((k) => CHARGE_CATEGORY_COLUMNS.find((c) => c.key === k))
        .filter((c): c is TableColumnDef => Boolean(c)),
    [tableSettings.visibleKeys],
  );
  const { data: categoriesData, isFetching } = useGetChargeCategoriesQuery(
    propertyId ? { propertyId } : undefined
  );
  const [createChargeCategory, { isLoading: creating }] = useCreateChargeCategoryMutation();
  const [updateChargeCategory, { isLoading: updating }] = useUpdateChargeCategoryMutation();
  const [deleteChargeCategory] = useDeleteChargeCategoryMutation();
  const alertDialog = useAlertDialog();
  const confirmDialog = useConfirm();

  const categories = categoriesData?.data || [];

  const emptyForm = { code: '', description: '', monthly: false };
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ChargeCategory | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  // Search and filter state
  const [search, setSearch] = useState('');
  const [monthlyFilter, setMonthlyFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  // Pagination & Sorting state
  const [page, setPage] = useState(1);
  const pageSize = 25;
  type CategorySortField = 'code' | 'description' | 'monthly' | 'chargeTypeCount';
  const [sortState, setSortState] = useState<SortState<CategorySortField> | null>(null);
  const handleToggleSort = (field: CategorySortField) => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  const handleResetFilters = () => {
    setSearch('');
    setMonthlyFilter('');
    setTypeFilter('');
    setPage(1);
  };

  const openCreate = () => { setHasAttemptedSubmit(false); setEditing(null); setForm(emptyForm); setShowForm(true); };
  const openEdit = (cc: ChargeCategory) => {
    setHasAttemptedSubmit(false);
    setEditing(cc);
    const codeKey = cc.code.trim().toLowerCase();
    const fixedMonthly = codeKey === 'deposit' ? false : codeKey === 'utility' ? true : cc.monthly;
    setForm({ code: cc.code, description: cc.description || '', monthly: fixedMonthly });
    setShowForm(true);
  };
  const closeForm = () => { setHasAttemptedSubmit(false); setShowForm(false); setEditing(null); setForm(emptyForm); };

  const editingCodeKey = editing?.code.trim().toLowerCase() || '';
  const isMonthlyLocked = editingCodeKey === 'deposit' || editingCodeKey === 'utility';
  const isCodeMissing = hasAttemptedSubmit && !form.code.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    if (!form.code.trim()) {
      toast.error('Please fill in all required fields');
      return;
    }
    const payload = {
      ...(propertyId ? { propertyId } : {}),
      code: form.code.trim(),
      description: form.description || undefined,
      monthly: form.monthly,
    };
    try {
      if (editing) {
        await updateChargeCategory({ id: editing.id, data: payload }).unwrap();
      } else {
        await createChargeCategory(payload).unwrap();
      }
      closeForm();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || `Failed to ${editing ? 'update' : 'create'} charge category`);
    }
  };

  const handleDelete = async (cc: ChargeCategory) => {
    if (!(await confirmDialog(`Delete charge category "${cc.code}"?`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteChargeCategory(cc.id).unwrap();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || 'Failed to delete charge category');
    }
  };

  // Reset pagination when search, filters, or active property change
  useEffect(() => {
    setPage(1);
  }, [search, monthlyFilter, typeFilter, pageSize, propertyId]);

  const filteredCategories = categories.filter((cc) => {
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const codeMatch = cc.code.toLowerCase().includes(q);
      const descMatch = cc.description ? cc.description.toLowerCase().includes(q) : false;
      if (!codeMatch && !descMatch) return false;
    }
    if (monthlyFilter === 'monthly' && !cc.monthly) return false;
    if (monthlyFilter === 'non_monthly' && cc.monthly) return false;
    if (typeFilter === 'system' && !cc.isSystem) return false;
    if (typeFilter === 'custom' && cc.isSystem) return false;
    return true;
  });

  const sortedCategories = useMemo(() => {
    if (!sortState) return filteredCategories;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...filteredCategories].sort((a, b) => {
      switch (sortState.field) {
        case 'code':
          return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true }) * dir;
        case 'description':
          return (a.description || '').localeCompare(b.description || '') * dir;
        case 'monthly':
          return ((a.monthly ? 1 : 0) - (b.monthly ? 1 : 0)) * dir;
        case 'chargeTypeCount':
          return ((a.chargeTypeCount || 0) - (b.chargeTypeCount || 0)) * dir;
        default:
          return 0;
      }
    });
  }, [filteredCategories, sortState]);

  const totalItems = sortedCategories.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const startIndex = (page - 1) * pageSize;
  const paginatedCategories = sortedCategories.slice(startIndex, startIndex + pageSize);

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Tag size={22} />
          </div>
          <div>
            <h1>Charge Categories</h1>
            <p>{`${filteredCategories.length} total`}</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="charge-category.create">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={openCreate}>
              New
            </button>
          </PermissionGuard>
          <TableSettingsButton settings={tableSettings} />
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
            Close
          </button>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="billing-filters">
        <div className="billing-filters-left">
          <SearchInput
            value={search}
            onChange={setSearch}
          />

          <AddFilterBar
            fields={CHARGE_CATEGORY_FILTER_FIELDS}
            values={{
              monthly: monthlyFilter,
              type: typeFilter,
            }}
            onChange={(key, value) => {
              if (key === 'monthly') setMonthlyFilter(value);
              else if (key === 'type') setTypeFilter(value);
              setPage(1);
            }}
            onClearAll={() => {
              setMonthlyFilter('');
              setTypeFilter('');
              setPage(1);
            }}
          />
        </div>
      </div>

      {/* Charge Categories Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
            <thead>
              <tr>
                {visibleColumns.map((col) => {
                  const colMeta = CHARGE_CATEGORY_COL_META[col.key];
                  const sortField = col.key as CategorySortField;
                  return (
                    <th
                      key={col.key}
                      className={colMeta?.align === 'center' ? 'text-center' : undefined}
                      style={{
                        ...(colMeta?.width ? { width: colMeta.width } : {}),
                        ...(colMeta?.minWidth ? { minWidth: colMeta.minWidth } : {}),
                      }}
                      aria-sort={getAriaSort(sortState?.field === sortField ? sortState.order : null)}
                    >
                      <SortHeaderButton
                        label={col.label}
                        order={sortState?.field === sortField ? sortState.order : null}
                        onClick={() => handleToggleSort(sortField)}
                        kind={col.key === 'chargeTypeCount' ? 'number' : 'text'}
                        align={colMeta?.align || 'left'}
                      />
                    </th>
                  );
                })}
                <th className="text-center" style={{ width: 56 }}></th>
              </tr>
            </thead>
            <tbody>
              {isFetching && categories.length === 0 ? (
                <TableSkeletonRows columns={visibleColumns.length + 1} />
              ) : categories.length === 0 ? (
                <tr><td colSpan={visibleColumns.length + 1} className="billing-empty">No charge categories found</td></tr>
              ) : filteredCategories.length === 0 ? (
                <tr>
                  <td colSpan={visibleColumns.length + 1} className="billing-empty" style={{ padding: '36px 16px', textAlign: 'center' }}>
                    <div style={{ marginBottom: 12, fontSize: 14, color: 'var(--text-secondary)' }}>
                      No charge categories match your search or filter criteria.
                    </div>
                    <button
                      type="button"
                      className="pms-act-btn pms-act-btn--outline"
                      onClick={handleResetFilters}
                    >
                      Reset Filters
                    </button>
                  </td>
                </tr>
              ) : (
                paginatedCategories.map(cc => (
                  <tr key={cc.id}>
                    {visibleColumns.map((col) => {
                      switch (col.key) {
                        case 'code':
                          return (
                            <td key={col.key}>
                              {canUpdate ? (
                                <button
                                  type="button"
                                  className="user-name-link"
                                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontWeight: 600 }}
                                  onClick={() => openEdit(cc)}
                                >
                                  {cc.code}
                                </button>
                              ) : (
                                <span className="cell-mono">{cc.code}</span>
                              )}
                            </td>
                          );
                        case 'description':
                          return (
                            <td key={col.key}>
                              <div className="cell-primary">{cc.description || <span style={{ color: 'var(--text-tertiary)' }}>—</span>}</div>
                            </td>
                          );
                        case 'monthly':
                          return (
                            <td key={col.key} className="text-center">
                              <span style={{ fontSize: 13, color: cc.monthly ? 'var(--text-primary)' : 'var(--text-tertiary)', fontWeight: cc.monthly ? 600 : 400 }}>
                                {cc.monthly ? 'Yes' : '—'}
                              </span>
                            </td>
                          );
                        case 'chargeTypeCount':
                          return (
                            <td key={col.key} className="text-center">
                              <span style={{ fontSize: 13, color: 'var(--text-secondary)', fontWeight: 600 }}>{cc.chargeTypeCount}</span>
                            </td>
                          );
                        default:
                          return <td key={col.key}>—</td>;
                      }
                    })}
                    <td className="text-center">
                      {!cc.isSystem && (
                        <PermissionGuard permission="charge-category.delete">
                          <button
                            type="button"
                            className="action-btn danger"
                            title="Delete"
                            onClick={() => handleDelete(cc)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </PermissionGuard>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>

        {/* Pagination */}
        {totalItems > 25 && (
          <div className="billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, totalItems)} of {totalItems}</span>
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
                Page {page} of {Math.max(totalPages, 1)}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage(p => p + 1)}
                title="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create / Edit Form Modal */}
      {showForm && (
        <div className="ud-modal-overlay" onClick={closeForm}>
          <div className="ud-modal-box" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>{editing ? 'Edit Charge Category' : 'New Charge Category'}</h2>
                <p>{editing ? 'Update charge category details' : 'Create a billing charge category'}</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={closeForm} aria-label="Close"><X size={16} /></button>
            </div>
            <form onSubmit={handleSubmit} noValidate>
              <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="ud-ov-field">
                  <label>Code <span className="req">*</span></label>
                  <input
                    className={`ud-ov-input${isCodeMissing ? ' input-error' : ''}`}
                    placeholder="e.g. utility"
                    value={form.code}
                    disabled={Boolean(editing?.isSystem)}
                    style={editing?.isSystem ? { opacity: 0.65, cursor: 'not-allowed' } : undefined}
                    onChange={e => setForm({ ...form, code: e.target.value })}
                  />
                  {isCodeMissing && <span className="inv-error-text">Code is required</span>}
                </div>
                <div className="ud-ov-field">
                  <label>Description</label>
                  <input
                    className="ud-ov-input"
                    placeholder="e.g. Utility-related charges"
                    value={form.description}
                    onChange={e => setForm({ ...form, description: e.target.value })}
                  />
                </div>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                    color: 'var(--text-secondary)',
                    cursor: isMonthlyLocked ? 'not-allowed' : 'pointer',
                    opacity: isMonthlyLocked ? 0.65 : 1,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={form.monthly}
                    disabled={isMonthlyLocked}
                    onChange={e => {
                      if (isMonthlyLocked) return;
                      setForm({ ...form, monthly: e.target.checked });
                    }}
                    style={{ accentColor: 'var(--accent)', cursor: isMonthlyLocked ? 'not-allowed' : 'pointer' }}
                  />
                  Monthly
                </label>
              </div>
              <div className="ud-modal-footer">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeForm}>Cancel</button>
                <PermissionGuard permission={editing ? 'charge-category.update' : 'charge-category.create'}>
                  <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={creating || updating}>
                    {creating || updating ? 'Saving…' : editing ? 'Save Changes' : 'Create Category'}
                  </button>
                </PermissionGuard>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
