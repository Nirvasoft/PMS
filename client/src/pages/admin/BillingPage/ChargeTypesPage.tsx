import { TableSkeleton, TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetChargeTypesQuery, useCreateChargeTypeMutation, useUpdateChargeTypeMutation,
  useGetChargeCategoriesQuery,
  type ChargeType,
} from '../../../store/api/billingApi';
import {
  useGetGlAccountsQuery,
  useGetDepartmentCentersQuery,
  useGetCostCentersQuery,
  type GlAccount,
} from '../../../store/api/glApi';
import { useGetFloorSetupsQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import { DollarSign, X, Check, Search, ChevronLeft, ChevronRight, BookOpen } from 'lucide-react';
import { useAlertDialog } from '../../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import toast from 'react-hot-toast';
import './BillingPage.css';

const CHARGE_TYPE_BASE_COLUMNS: TableColumnDef[] = [
  { key: 'code',     label: 'Code',     required: true },
  { key: 'name',     label: 'Name' },
  { key: 'category', label: 'Category' },
  { key: 'status',   label: 'Status' },
];

const CHARGE_TYPE_ACC_COLUMNS: TableColumnDef[] = [
  { key: 'code',       label: 'Code',        required: true },
  { key: 'name',       label: 'Name' },
  { key: 'category',   label: 'Category' },
  { key: 'glAccount',  label: 'GL Account' },
  { key: 'department', label: 'Department' },
  { key: 'costCenter', label: 'Cost Center' },
  { key: 'status',     label: 'Status' },
];

const CHARGE_TYPE_COL_META: Record<string, { width?: number; align?: 'center' }> = {
  code:       { width: 130 },
  name:       { width: 180 },
  category:   { width: 130 },
  glAccount:  { width: 120 },
  department: { width: 115 },
  costCenter: { width: 115 },
  status:     { width: 100, align: 'center' },
};

export default function ChargeTypesPage() {
  const navigate = useNavigate();
  const propertyId = useSelectedPropertyId();
  const canWrite = usePermission('billing-charge-types.write');
  const [floorFilter, setFloorFilter] = useState('');
  const activeFloorNumber = floorFilter !== '' ? Number(floorFilter) : undefined;
  const { isAccountingIntegrationActive } = useV6IntegrationStatus(propertyId || undefined);
  const activeColumnDefs = isAccountingIntegrationActive ? CHARGE_TYPE_ACC_COLUMNS : CHARGE_TYPE_BASE_COLUMNS;
  const tableSettings = useTableSettings(
    isAccountingIntegrationActive ? 'billing_charge_types_acc_list' : 'billing_charge_types_list',
    activeColumnDefs,
  );
  const visibleColumns = useMemo(
    () =>
      tableSettings.visibleKeys
        .map((k) => activeColumnDefs.find((c) => c.key === k))
        .filter((c): c is TableColumnDef => Boolean(c)),
    [tableSettings.visibleKeys, activeColumnDefs],
  );
  const { data: chargeTypesData, isFetching } = useGetChargeTypesQuery(
    propertyId || activeFloorNumber !== undefined
      ? { ...(propertyId ? { propertyId } : {}), ...(activeFloorNumber !== undefined ? { floorNumber: activeFloorNumber } : {}) }
      : undefined
  );
  const { data: categoriesData } = useGetChargeCategoriesQuery(
    propertyId ? { propertyId } : undefined
  );
  const { data: floorsData } = useGetFloorSetupsQuery(
    propertyId ? { propertyId } : undefined
  );
  const floorOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of floorsData?.data ?? []) {
      if (!map.has(f.floorNumber)) {
        map.set(f.floorNumber, f.floorLabel?.trim() || `Floor ${f.floorNumber}`);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([floorNumber, floorLabel]) => ({ floorNumber, floorLabel }));
  }, [floorsData]);

  useEffect(() => {
    setFloorFilter('');
  }, [propertyId]);

  const { data: glAccounts = [], isLoading: loadingGlAccounts } = useGetGlAccountsQuery(
    propertyId ? { propertyId } : {},
    { skip: !isAccountingIntegrationActive }
  );
  const { data: departmentCenters = [] } = useGetDepartmentCentersQuery(
    propertyId ? { propertyId } : undefined,
    { skip: !isAccountingIntegrationActive }
  );
  const { data: costCenters = [] } = useGetCostCentersQuery(
    propertyId ? { propertyId } : undefined,
    { skip: !isAccountingIntegrationActive }
  );
  const [createChargeType, { isLoading: creating }] = useCreateChargeTypeMutation();
  const [updateChargeType, { isLoading: updating }] = useUpdateChargeTypeMutation();
  const alertDialog = useAlertDialog();

  const chargeTypes = chargeTypesData?.data || [];
  const categories = categoriesData?.data || [];

  const emptyForm = {
    code: '',
    name: '',
    category: categories[0]?.code || '',
    glAccountCode: '',
    departmentCenterId: '',
    costCenterId: '',
    isTaxable: false,
    taxRate: 0,
  };
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ChargeType | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  // Chart of Accounts Lookup Modal state
  const [showCoaModal, setShowCoaModal] = useState(false);
  const [coaSearch, setCoaSearch] = useState('');
  const [coaTypeFilter, setCoaTypeFilter] = useState('');

  const glAccountByCode = useMemo(() => {
    const map = new Map<string, GlAccount>();
    glAccounts.forEach((a) => map.set(a.code, a));
    return map;
  }, [glAccounts]);

  const selectedGlAccount = useMemo(() => {
    const code = form.glAccountCode.trim();
    if (!code) return undefined;
    return (
      glAccounts.find(
        (a) =>
          a.code === code &&
          (a.departmentCenterId || a.departmentCenter?.id || '') === form.departmentCenterId &&
          (a.costCenterId || a.costCenter?.id || '') === form.costCenterId
      ) || glAccountByCode.get(code)
    );
  }, [glAccounts, glAccountByCode, form.glAccountCode, form.departmentCenterId, form.costCenterId]);

  const filteredGlAccounts = useMemo(() => {
    const q = coaSearch.trim().toLowerCase();
    return glAccounts.filter((acc) => {
      if (acc.isActive === false) return false;
      if (coaTypeFilter && acc.accountType !== coaTypeFilter) return false;
      if (q) {
        const codeMatch = acc.code.toLowerCase().includes(q);
        const nameMatch = acc.name.toLowerCase().includes(q);
        const typeMatch = acc.accountType.toLowerCase().includes(q);
        const deptMatch = acc.departmentCenter?.code?.toLowerCase().includes(q) || false;
        const ccMatch = acc.costCenter?.code?.toLowerCase().includes(q) || false;
        if (!codeMatch && !nameMatch && !typeMatch && !deptMatch && !ccMatch) return false;
      }
      return true;
    });
  }, [glAccounts, coaSearch, coaTypeFilter]);

  // Search and filter state
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [taxFilter, setTaxFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Pagination & Sorting state
  const [page, setPage] = useState(1);
  const pageSize = 25;
  type ChargeTypeSortField = 'code' | 'name' | 'category' | 'glAccount' | 'department' | 'costCenter' | 'status';
  const [sortState, setSortState] = useState<SortState<ChargeTypeSortField> | null>(null);
  const handleToggleSort = (field: ChargeTypeSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  const hasFilterSelections = Boolean(categoryFilter || taxFilter || statusFilter || floorFilter !== '');

  const chargeTypeFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'category',
      label: 'Category',
      options: categories.map((cat) => ({
        value: cat.code,
        label: cat.description || cat.code,
      })),
    },
    {
      key: 'tax',
      label: 'Tax Status',
      options: [
        { value: 'taxable', label: 'Taxable' },
        { value: 'non_taxable', label: 'Non-Taxable' },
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
    ...(floorOptions.length > 0
      ? [{
          key: 'floor',
          label: 'Floor',
          options: floorOptions.map((f) => ({
            value: String(f.floorNumber),
            label: f.floorLabel,
          })),
        }]
      : []),
  ], [categories, floorOptions]);

  const handleResetFilters = () => {
    setSearch('');
    setCategoryFilter('');
    setTaxFilter('');
    setStatusFilter('');
    setFloorFilter('');
    setPage(1);
  };

  const openCreate = () => { setHasAttemptedSubmit(false); setEditing(null); setForm(emptyForm); setShowForm(true); };
  const openEdit = (ct: ChargeType) => {
    setHasAttemptedSubmit(false);
    setEditing(ct);
    setForm({
      code: ct.code,
      name: ct.name,
      category: ct.category,
      glAccountCode: ct.glAccountCode || '',
      departmentCenterId: ct.departmentCenterId || ct.departmentCenter?.id || '',
      costCenterId: ct.costCenterId || ct.costCenter?.id || '',
      isTaxable: ct.isTaxable,
      taxRate: Number(ct.taxRate),
    });
    setShowForm(true);
  };
  const closeForm = () => { setHasAttemptedSubmit(false); setShowCoaModal(false); setShowForm(false); setEditing(null); setForm(emptyForm); };

  const isCodeMissing = hasAttemptedSubmit && !form.code.trim();
  const isNameMissing = hasAttemptedSubmit && !form.name.trim();
  const isCategoryMissing = hasAttemptedSubmit && !form.category.trim();
  const isGlAccountMissing = hasAttemptedSubmit && isAccountingIntegrationActive && !form.glAccountCode.trim();
  const isDeptMissing = hasAttemptedSubmit && isAccountingIntegrationActive && !form.departmentCenterId;
  const isCostCenterMissing = hasAttemptedSubmit && isAccountingIntegrationActive && !form.costCenterId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    if (
      !form.code.trim() ||
      !form.name.trim() ||
      !form.category.trim() ||
      (isAccountingIntegrationActive && (!form.glAccountCode.trim() || !form.departmentCenterId || !form.costCenterId))
    ) {
      toast.error('Please fill in all required fields');
      return;
    }
    const payload = {
      ...(propertyId ? { propertyId } : {}),
      code: form.code.toUpperCase(),
      name: form.name,
      category: form.category,
      glAccountCode: form.glAccountCode || null,
      departmentCenterId: form.departmentCenterId || null,
      costCenterId: form.costCenterId || null,
      isTaxable: form.isTaxable,
      taxRate: form.isTaxable ? form.taxRate : 0,
    };
    try {
      if (editing) {
        await updateChargeType({ id: editing.id, data: payload }).unwrap();
      } else {
        await createChargeType(payload).unwrap();
      }
      closeForm();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || `Failed to ${editing ? 'update' : 'create'} charge type`);
    }
  };

  const filteredChargeTypes = chargeTypes.filter((ct) => {
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const deptCode = ct.departmentCenter?.code || '';
      const ccCode = ct.costCenter?.code || '';
      const codeMatch = ct.code.toLowerCase().includes(q);
      const nameMatch = ct.name.toLowerCase().includes(q);
      const glMatch = ct.glAccountCode ? ct.glAccountCode.toLowerCase().includes(q) : false;
      const categoryMatch = ct.category ? ct.category.toLowerCase().includes(q) : false;
      const deptMatch = deptCode.toLowerCase().includes(q);
      const ccMatch = ccCode.toLowerCase().includes(q);
      if (!codeMatch && !nameMatch && !glMatch && !categoryMatch && !deptMatch && !ccMatch) return false;
    }
    if (categoryFilter && ct.category !== categoryFilter) {
      return false;
    }
    if (taxFilter === 'taxable' && !ct.isTaxable) {
      return false;
    }
    if (taxFilter === 'non_taxable' && ct.isTaxable) {
      return false;
    }
    if (statusFilter === 'active' && !ct.isActive) {
      return false;
    }
    if (statusFilter === 'inactive' && ct.isActive) {
      return false;
    }
    return true;
  });

  // Reset pagination when search, filters, or active property change
  useEffect(() => {
    setPage(1);
  }, [search, categoryFilter, taxFilter, statusFilter, floorFilter, pageSize, propertyId]);

  const sortedChargeTypes = useMemo(() => {
    if (!sortState) return filteredChargeTypes;
    const dir = sortState.order === 'asc' ? 1 : -1;
    return [...filteredChargeTypes].sort((a, b) => {
      switch (sortState.field) {
        case 'code':
          return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true }) * dir;
        case 'name':
          return (a.name || '').localeCompare(b.name || '') * dir;
        case 'category':
          return (a.category || '').localeCompare(b.category || '') * dir;
        case 'glAccount':
          return (a.glAccountCode || '').localeCompare(b.glAccountCode || '', undefined, { numeric: true }) * dir;
        case 'department':
          return (a.departmentCenter?.code || '').localeCompare(b.departmentCenter?.code || '') * dir;
        case 'costCenter':
          return (a.costCenter?.code || '').localeCompare(b.costCenter?.code || '') * dir;
        case 'status':
          return ((a.isActive ? 1 : 0) - (b.isActive ? 1 : 0)) * dir;
        default:
          return 0;
      }
    });
  }, [filteredChargeTypes, sortState]);

  const totalItems = sortedChargeTypes.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const startIndex = (page - 1) * pageSize;
  const paginatedChargeTypes = sortedChargeTypes.slice(startIndex, startIndex + pageSize);

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <DollarSign size={22} />
          </div>
          <div>
            <h1>Charge Types</h1>
            <p>{`${filteredChargeTypes.length} total`}</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="billing-charge-types.write">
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
            fields={chargeTypeFilterFields}
            values={{
              category: categoryFilter,
              tax: taxFilter,
              status: statusFilter,
              floor: floorFilter,
            }}
            onChange={(key, value) => {
              if (key === 'category') setCategoryFilter(value);
              else if (key === 'tax') setTaxFilter(value);
              else if (key === 'status') setStatusFilter(value);
              else if (key === 'floor') setFloorFilter(value);
              setPage(1);
            }}
            onClearAll={() => {
              setCategoryFilter('');
              setTaxFilter('');
              setStatusFilter('');
              setFloorFilter('');
              setPage(1);
            }}
          />
        </div>
      </div>

      {/* Charge Types Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
          <thead>
            <tr>
              {visibleColumns.map((col) => {
                const colMeta = CHARGE_TYPE_COL_META[col.key];
                const sortField = col.key as ChargeTypeSortField;
                return (
                  <th
                    key={col.key}
                    className={colMeta?.align === 'center' ? 'text-center' : undefined}
                    style={colMeta?.width ? { width: colMeta.width } : undefined}
                    aria-sort={getAriaSort(sortState?.field === sortField ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label={col.label}
                      order={sortState?.field === sortField ? sortState.order : null}
                      onClick={() => handleToggleSort(sortField)}
                      align={colMeta?.align || 'left'}
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {isFetching && chargeTypes.length === 0 ? (
              <TableSkeletonRows columns={visibleColumns.length} />
            ) : chargeTypes.length === 0 && !hasFilterSelections && !search.trim() ? (
              <tr><td colSpan={visibleColumns.length} className="billing-empty">No charge types found</td></tr>
            ) : filteredChargeTypes.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length} className="billing-empty" style={{ padding: '36px 16px', textAlign: 'center' }}>
                  <div style={{ marginBottom: 12, fontSize: 14, color: 'var(--text-secondary)' }}>
                    No charge types match your search or filter criteria.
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
            ) : paginatedChargeTypes.map(ct => {
              const deptCode = ct.departmentCenter?.code;
              const ccCode = ct.costCenter?.code;
              return (
                <tr key={ct.id}>
                  {visibleColumns.map((col) => {
                    switch (col.key) {
                      case 'code':
                        return (
                          <td key={col.key}>
                            {!ct.isSystem && canWrite ? (
                              <button
                                type="button"
                                className="user-name-link"
                                style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontWeight: 600 }}
                                onClick={() => openEdit(ct)}
                              >
                                {ct.code}
                              </button>
                            ) : (
                              <span className="cell-mono">{ct.code}</span>
                            )}
                          </td>
                        );
                      case 'name':
                        return (
                          <td key={col.key}>
                            <div className="cell-primary">{ct.name}</div>
                          </td>
                        );
                      case 'category':
                        return (
                          <td key={col.key}>
                            <span style={{ fontSize: 13, color: 'var(--text-secondary)', textTransform: 'capitalize' }}>
                              {ct.category}
                            </span>
                          </td>
                        );
                      case 'glAccount':
                        return (
                          <td key={col.key}>
                            <span style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>
                              {ct.glAccountCode || '—'}
                            </span>
                          </td>
                        );
                      case 'department':
                        return (
                          <td key={col.key}>
                            <span className="cell-mono" style={{ fontSize: 13, color: deptCode ? 'var(--text-secondary)' : 'var(--text-tertiary)' }}>
                              {deptCode || '—'}
                            </span>
                          </td>
                        );
                      case 'costCenter':
                        return (
                          <td key={col.key}>
                            <span className="cell-mono" style={{ fontSize: 13, color: ccCode ? 'var(--text-secondary)' : 'var(--text-tertiary)' }}>
                              {ccCode || '—'}
                            </span>
                          </td>
                        );
                      case 'status':
                        return (
                          <td key={col.key} className="text-center">
                            {ct.isActive
                              ? <span className="sched-status sched-status--active">Active</span>
                              : <span className="sched-status sched-status--cancelled">Inactive</span>}
                          </td>
                        );
                      default:
                        return <td key={col.key}>—</td>;
                    }
                  })}
                </tr>
              );
            })}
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
          <div className="ud-modal-box billing-modal-md" onClick={e => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>{editing ? 'Edit Charge Type' : 'New Charge Type'}</h2>
                <p>{editing ? 'Update billing charge type configuration' : 'Create a new billing charge type'}</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={closeForm} aria-label="Close"><X size={16} /></button>
            </div>
            <form onSubmit={handleSubmit} noValidate>
              <div className="ud-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 14 }}>
                  <div className="ud-ov-field">
                    <label>Code <span className="req">*</span></label>
                    <input
                      className={`ud-ov-input${isCodeMissing ? ' input-error' : ''}`}
                      placeholder="e.g. ELECTRICITY"
                      value={form.code}
                      onChange={e => setForm({ ...form, code: e.target.value })}
                      style={{ textTransform: 'uppercase' }}
                    />
                    {isCodeMissing && <span className="inv-error-text">Code is required</span>}
                  </div>
                  <div className="ud-ov-field">
                    <label>Name <span className="req">*</span></label>
                    <input
                      className={`ud-ov-input${isNameMissing ? ' input-error' : ''}`}
                      placeholder="e.g. Electricity"
                      value={form.name}
                      onChange={e => setForm({ ...form, name: e.target.value })}
                    />
                    {isNameMissing && <span className="inv-error-text">Name is required</span>}
                  </div>
                  <div className="ud-ov-field" style={!isAccountingIntegrationActive ? { gridColumn: '1 / -1' } : undefined}>
                    <label>Category <span className="req">*</span></label>
                    <select
                      className={`ud-ov-input${isCategoryMissing ? ' input-error' : ''}`}
                      value={form.category}
                      onChange={e => setForm({ ...form, category: e.target.value })}
                    >
                      {categories.length === 0 && <option value="">No charge categories — add one first</option>}
                      {categories.map(cat => <option key={cat.id} value={cat.code}>{cat.description || cat.code}</option>)}
                    </select>
                    {isCategoryMissing && <span className="inv-error-text">Category is required</span>}
                  </div>
                  {isAccountingIntegrationActive && (
                    <>
                      <div className={`ud-ov-field${isGlAccountMissing ? ' inv-field-error' : ''}`}>
                        <label>GL Account Code <span className="req">*</span></label>
                        <div className="coa-input-group">
                          <input
                            className={`ud-ov-input coa-bound-input${isGlAccountMissing ? ' input-error' : ''}`}
                            placeholder="Select from Chart of Accounts…"
                            value={form.glAccountCode}
                            readOnly
                            tabIndex={-1}
                            onClick={() => {
                              setCoaSearch('');
                              setCoaTypeFilter('');
                              setShowCoaModal(true);
                            }}
                          />
                          {form.glAccountCode && (
                            <button
                              type="button"
                              className="coa-clear-inline-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setForm({
                                  ...form,
                                  glAccountCode: '',
                                  departmentCenterId: '',
                                  costCenterId: '',
                                });
                              }}
                              title="Clear GL Account Code"
                              aria-label="Clear GL Account Code"
                            >
                              <X size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="coa-lookup-btn"
                            onClick={() => {
                              setCoaSearch('');
                              setCoaTypeFilter('');
                              setShowCoaModal(true);
                            }}
                            title="Search Chart of Accounts"
                            aria-label="Search Chart of Accounts"
                          >
                            <Search size={15} />
                          </button>
                        </div>
                        {selectedGlAccount && (
                          <span className="coa-selected-hint">
                            {selectedGlAccount.name} ({selectedGlAccount.accountType})
                          </span>
                        )}
                        {isGlAccountMissing && <span className="inv-error-text">GL Account Code is required</span>}
                      </div>
                      <div className={`ud-ov-field${isDeptMissing ? ' inv-field-error' : ''}`}>
                        <label>Department <span className="req">*</span></label>
                        <select
                          className={`ud-ov-input${isDeptMissing ? ' input-error' : ''}`}
                          value={form.departmentCenterId}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              departmentCenterId: e.target.value,
                              costCenterId: '',
                            })
                          }
                        >
                          <option value="">— None —</option>
                          {departmentCenters
                            .filter((d) => d.isActive)
                            .map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.code}
                              </option>
                            ))}
                        </select>
                        {isDeptMissing && <span className="inv-error-text">Department is required</span>}
                      </div>
                      <div className={`ud-ov-field${isCostCenterMissing ? ' inv-field-error' : ''}`}>
                        <label>Cost Center <span className="req">*</span></label>
                        <select
                          className={`ud-ov-input${isCostCenterMissing ? ' input-error' : ''}`}
                          value={form.costCenterId}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              costCenterId: e.target.value,
                            })
                          }
                        >
                          <option value="">— None —</option>
                          {costCenters
                            .filter((c) => {
                              if (!c.isActive) return false;
                              return !form.departmentCenterId || !c.departmentCenterId || c.departmentCenterId === form.departmentCenterId;
                            })
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.code}
                              </option>
                            ))}
                        </select>
                        {isCostCenterMissing && <span className="inv-error-text">Cost Center is required</span>}
                      </div>
                    </>
                  )}
                </div>

                {/* Taxable Section */}
                <div className="ct-tax-card">
                  <div className="ct-tax-head">
                    <div className="ct-tax-info">
                      <span className="ct-tax-title">Taxable</span>
                      <span className="ct-tax-sub">Apply a default tax rate to this charge type</span>
                    </div>
                    <label className="ct-switch" aria-label="Taxable">
                      <input
                        type="checkbox"
                        checked={form.isTaxable}
                        onChange={e => setForm({ ...form, isTaxable: e.target.checked })}
                      />
                      <span className="ct-switch-track" />
                    </label>
                  </div>
                  {form.isTaxable && (
                    <div className="ud-ov-field ct-tax-rate">
                      <label>Default Tax Rate (0 – 1, e.g. 0.05 for 5%)</label>
                      <input
                        type="number"
                        className="ud-ov-input"
                        min={0}
                        max={1}
                        step={0.001}
                        placeholder="e.g. 0.05"
                        value={form.taxRate}
                        onChange={e => setForm({ ...form, taxRate: Number(e.target.value) })}
                      />
                    </div>
                  )}
                </div>
              </div>
              <div className="ud-modal-footer">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeForm}>Cancel</button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={creating || updating}>
                  {creating || updating ? 'Saving…' : editing ? 'Save Changes' : 'Create Charge Type'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Chart of Accounts Lookup Modal */}
      {isAccountingIntegrationActive && showCoaModal && (
        <div className="modal-overlay coa-lookup-overlay">
          <div className="modal-content coa-lookup-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2>
                <BookOpen size={18} /> Chart of Accounts
              </h2>
              <button type="button" className="modal-close" onClick={() => setShowCoaModal(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="coa-lookup-toolbar">
              <div className="coa-lookup-search-wrap">
                <Search size={15} className="coa-lookup-search-icon" />
                <input
                  type="text"
                  placeholder="Search by account code or name…"
                  value={coaSearch}
                  onChange={e => setCoaSearch(e.target.value)}
                  autoFocus
                />
                {coaSearch && (
                  <button
                    type="button"
                    className="coa-lookup-clear-btn"
                    onClick={() => setCoaSearch('')}
                    title="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <select
                className="coa-lookup-type-select"
                value={coaTypeFilter}
                onChange={e => setCoaTypeFilter(e.target.value)}
              >
                <option value="">All Types</option>
                <option value="asset">Asset</option>
                <option value="liability">Liability</option>
                <option value="equity">Equity</option>
                <option value="income">Income</option>
                <option value="expense">Expense</option>
              </select>
            </div>

            <div className="modal-body coa-lookup-body">
              {loadingGlAccounts ? (
                <TableSkeleton columns={4} rows={4} />
              ) : filteredGlAccounts.length === 0 ? (
                <div className="coa-lookup-empty">
                  No GL accounts found matching your search.
                </div>
              ) : (
                <div className="coa-lookup-list">
                  <table className="billing-table coa-lookup-table">
                    <thead>
                      <tr>
                        <th style={{ width: 110 }}>Code</th>
                        <th>Account Name</th>
                        <th style={{ width: 110 }}>Department</th>
                        <th style={{ width: 110 }}>Cost Center</th>
                        <th style={{ width: 110 }}>Type</th>
                        <th style={{ width: 100 }} className="text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredGlAccounts.map((acc: GlAccount) => {
                        const accDeptId = acc.departmentCenterId || acc.departmentCenter?.id || '';
                        const accCcId = acc.costCenterId || acc.costCenter?.id || '';
                        const isSelected =
                          form.glAccountCode.trim() === acc.code &&
                          form.departmentCenterId === accDeptId &&
                          form.costCenterId === accCcId;
                        return (
                          <tr
                            key={acc.id}
                            className={`coa-lookup-row ${isSelected ? 'selected' : ''}`}
                            onClick={() => {
                              setForm({
                                ...form,
                                glAccountCode: acc.code,
                                departmentCenterId: accDeptId,
                                costCenterId: accCcId,
                              });
                              setShowCoaModal(false);
                            }}
                          >
                            <td>
                              <span className="cell-mono">{acc.code}</span>
                            </td>
                            <td>
                              <div className="cell-primary" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span>{acc.name}</span>
                                {acc.isControl && (
                                  <span className="coa-control-tag">Control</span>
                                )}
                              </div>
                            </td>
                            <td>
                              <span className="cell-mono" style={{ fontSize: 12, color: acc.departmentCenter?.code ? 'var(--text-secondary)' : 'var(--text-tertiary)' }}>
                                {acc.departmentCenter?.code || '—'}
                              </span>
                            </td>
                            <td>
                              <span className="cell-mono" style={{ fontSize: 12, color: acc.costCenter?.code ? 'var(--text-secondary)' : 'var(--text-tertiary)' }}>
                                {acc.costCenter?.code || '—'}
                              </span>
                            </td>
                            <td>
                              <span className={`coa-type-badge ${acc.accountType}`}>
                                {acc.accountType}
                              </span>
                            </td>
                            <td className="text-center">
                              <button
                                type="button"
                                className={`coa-select-btn ${isSelected ? 'active' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setForm({
                                    ...form,
                                    glAccountCode: acc.code,
                                    departmentCenterId: accDeptId,
                                    costCenterId: accCcId,
                                  });
                                  setShowCoaModal(false);
                                }}
                              >
                                {isSelected ? (
                                  <>
                                    <Check size={13} /> Selected
                                  </>
                                ) : (
                                  'Select'
                                )}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="modal-footer">
              <span style={{ fontSize: 12, color: 'var(--text-muted)', marginRight: 'auto' }}>
                Showing {filteredGlAccounts.length} of {glAccounts.length} accounts
              </span>
              <button type="button" className="btn btn-secondary" onClick={() => setShowCoaModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
