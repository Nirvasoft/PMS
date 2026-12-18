import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetExpensesQuery, useCreateExpenseMutation, useApproveExpenseMutation,
} from '../../../store/api/apApi';
import { useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import {
  Receipt, Plus, X, CheckCircle,
  ChevronLeft, ChevronRight, Tag,
} from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { CURRENCIES } from '../../../constants/currencies';
import './APPage.css';

type ExpenseColKey = 'expenseDate' | 'category' | 'description' | 'amount' | 'submittedBy' | 'property' | 'status';
const EXPENSE_COLUMNS: TableColumnDef[] = [
  { key: 'expenseDate', label: 'Date', required: true },
  { key: 'category', label: 'Category' },
  { key: 'description', label: 'Description' },
  { key: 'amount', label: 'Amount' },
  { key: 'submittedBy', label: 'Submitted By' },
  { key: 'property', label: 'Property' },
  { key: 'status', label: 'Status' },
];

import { formatCompactAmount as fmt } from '../../../utils/formatCurrency';

const EXPENSE_CATEGORIES = [
  'maintenance', 'utilities', 'office_supplies', 'travel', 'food',
  'equipment', 'marketing', 'insurance', 'professional_services', 'other',
];

const EXPENSE_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'pending', label: 'Pending' },
      { value: 'approved', label: 'Approved' },
    ],
  },
  {
    key: 'category',
    label: 'Category',
    options: EXPENSE_CATEGORIES.map((c) => ({
      value: c,
      label: c.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase()),
    })),
  },
];

export default function ExpensesPage() {
  const navigate = useNavigate();
  const tableSettings = useTableSettings('ap.expenses', EXPENSE_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as ExpenseColKey[];
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<ExpenseColKey> | null>(null);
  const [page, setPage] = useState(1);
  const limit = 25;
  const [showCreate, setShowCreate] = useState(false);
  const [hasAttemptedCreate, setHasAttemptedCreate] = useState(false);

  // Active property from the sidebar — follows the same pattern as Parking Overview.
  const selectedProperty = useSelectedPropertyFilter();
  const { isAccountingIntegrationActive } = useV6IntegrationStatus(selectedProperty || undefined);
  const { data: propertiesData } = useGetMyPropertyScopeQuery();
  const properties = propertiesData?.data || [];
  const selectedPropertyName = properties.find((p) => p.id === selectedProperty)?.name || '';

  // Reset page whenever the active property changes.
  useEffect(() => { setPage(1); }, [selectedProperty]);

  const { data: expensesData, isLoading } = useGetExpensesQuery({
    status: statusFilter || undefined,
    category: categoryFilter || undefined,
    propertyId: selectedProperty || undefined,
    page: String(page), limit: String(limit),
  });
  const [createExpense, { isLoading: creating }] = useCreateExpenseMutation();
  const [approveExpense] = useApproveExpenseMutation();

  const expenses = expensesData?.data || [];
  const meta = expensesData?.meta;

  const stats = useMemo(() => {
    return {
      pending: expenses.filter((e: any) => e.status === 'pending').length,
      approved: expenses.filter((e: any) => e.status === 'approved').length,
      totalPending: expenses.filter((e: any) => e.status === 'pending').reduce((s: number, e: any) => s + Number(e.amount), 0),
      totalApproved: expenses.filter((e: any) => e.status === 'approved').reduce((s: number, e: any) => s + Number(e.amount), 0),
    };
  }, [expenses]);

  // Create form — propertyId is always seeded from the active property.
  const [form, setForm] = useState({
    expenseDate: format(new Date(), 'yyyy-MM-dd'), category: 'maintenance',
    description: '', amount: '', currency: 'USD', propertyId: selectedProperty,
    receiptUrl: '', glAccountCode: '',
  });

  const handleCreate = async () => {
    setHasAttemptedCreate(true);
    if (!form.propertyId) return toast.error('Please select a property from the sidebar first');
    if (!form.expenseDate || !(parseFloat(form.amount) > 0) || !form.description.trim() || (isAccountingIntegrationActive && !form.glAccountCode.trim())) {
      return toast.error('Please fill in all required fields');
    }
    try {
      await createExpense({
        ...form,
        amount: parseFloat(form.amount),
      }).unwrap();
      toast.success('Expense submitted');
      setShowCreate(false);
      setHasAttemptedCreate(false);
      setForm({ expenseDate: format(new Date(), 'yyyy-MM-dd'), category: 'maintenance', description: '', amount: '', currency: 'USD', propertyId: selectedProperty, receiptUrl: '', glAccountCode: '' });
    } catch { toast.error('Failed to submit expense'); }
  };

  const handleApprove = async (id: string) => {
    try { await approveExpense(id).unwrap(); toast.success('Expense approved'); } catch { toast.error('Approval failed'); }
  };

  return (
    <div className="ap-page">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Receipt size={22} />
          </div>
          <div>
            <h1>Expenses</h1>
            <p>{meta?.total ?? expenses.length} total</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="ap-expenses.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => {
                const propertyCurrency = properties.find((p) => p.id === selectedProperty)?.currency;
                setForm((f) => ({ ...f, currency: propertyCurrency || 'USD', propertyId: selectedProperty }));
                setHasAttemptedCreate(false);
                setShowCreate(true);
              }}
              disabled={!selectedProperty}
              title={!selectedProperty ? 'Select a property from the sidebar first' : undefined}
            >
              New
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

      {/* Filters */}
      <div className="ap-filters">
        <SearchInput value={search} onChange={setSearch} />
        <AddFilterBar
          fields={EXPENSE_FILTER_FIELDS}
          values={{ status: statusFilter, category: categoryFilter }}
          onChange={(key, value) => {
            if (key === 'status') setStatusFilter(value);
            else if (key === 'category') setCategoryFilter(value);
            setPage(1);
          }}
          onClearAll={() => {
            setStatusFilter('');
            setCategoryFilter('');
            setPage(1);
          }}
        />
      </div>

      {/* Table */}
      <div className="ap-table-wrap">
        <TableScrollWrapper>
          <table className="ap-table">
            <thead>
              <tr>
                {visibleCols.map((colKey) => {
                  const colOrder = sortState?.field === colKey ? sortState.order : null;
                  switch (colKey) {
                    case 'expenseDate':
                      return <th key="expenseDate" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Date" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'expenseDate'))} kind="date" /></th>;
                    case 'category':
                      return <th key="category" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Category" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'category'))} /></th>;
                    case 'description':
                      return <th key="description" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Description" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'description'))} /></th>;
                    case 'amount':
                      return <th key="amount" className="text-right" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Amount" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'amount'))} kind="number" align="right" /></th>;
                    case 'submittedBy':
                      return <th key="submittedBy" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Submitted By" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'submittedBy'))} /></th>;
                    case 'property':
                      return <th key="property" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Property" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'property'))} /></th>;
                    case 'status':
                      return <th key="status" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Status" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'status'))} /></th>;
                    default:
                      return null;
                  }
                })}
                <th />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} />
              ) : (() => {
                const q = search.trim().toLowerCase();
                const list = q
                  ? expenses.filter((exp: any) =>
                      (exp.description || '').toLowerCase().includes(q) ||
                      (exp.category || '').replace(/_/g, ' ').toLowerCase().includes(q) ||
                      (exp.property?.name || '').toLowerCase().includes(q))
                  : expenses;
                const sorted = !sortState ? list : [...list].sort((a: any, b: any) => {
                  const mult = sortState.order === 'asc' ? 1 : -1;
                  const subA = a.submitter?.profile ? `${a.submitter.profile.firstName} ${a.submitter.profile.lastName}` : (a.submitter?.email || '');
                  const subB = b.submitter?.profile ? `${b.submitter.profile.firstName} ${b.submitter.profile.lastName}` : (b.submitter?.email || '');
                  switch (sortState.field) {
                    case 'expenseDate': return (new Date(a.expenseDate).getTime() - new Date(b.expenseDate).getTime()) * mult;
                    case 'category': return (a.category || '').localeCompare(b.category || '', undefined, { sensitivity: 'base' }) * mult;
                    case 'description': return (a.description || '').localeCompare(b.description || '', undefined, { sensitivity: 'base' }) * mult;
                    case 'amount': return (Number(a.amount) - Number(b.amount)) * mult;
                    case 'submittedBy': return subA.localeCompare(subB, undefined, { sensitivity: 'base' }) * mult;
                    case 'property': return (a.property?.name || '').localeCompare(b.property?.name || '', undefined, { sensitivity: 'base' }) * mult;
                    case 'status': return (a.status || '').localeCompare(b.status || '', undefined, { sensitivity: 'base' }) * mult;
                    default: return 0;
                  }
                });
                if (sorted.length === 0) {
                  return <tr><td colSpan={visibleCols.length + 1}><div className="ap-empty"><Receipt size={40} /><p>No expenses found</p></div></td></tr>;
                }
                return sorted.map((exp: any) => (
                  <tr key={exp.id}>
                    {visibleCols.map((colKey) => {
                      switch (colKey) {
                        case 'expenseDate':
                          return <td key="expenseDate">{format(new Date(exp.expenseDate), 'dd MMM yyyy')}</td>;
                        case 'category':
                          return (
                            <td key="category">
                              <span className="ap-status" style={{ background: 'rgba(139, 92, 246, 0.14)', color: '#a78bfa', textTransform: 'capitalize' }}>
                                <Tag size={12} style={{ marginRight: 4 }} />{exp.category.replace(/_/g, ' ')}
                              </span>
                            </td>
                          );
                        case 'description':
                          return <td key="description" style={{ maxWidth: 250, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{exp.description}</td>;
                        case 'amount':
                          return <td key="amount" className="amount-neutral text-right">{fmt(exp.amount)}</td>;
                        case 'submittedBy':
                          return <td key="submittedBy">{exp.submitter?.profile ? `${exp.submitter.profile.firstName} ${exp.submitter.profile.lastName}` : exp.submitter?.email}</td>;
                        case 'property':
                          return <td key="property">{exp.property?.name || '—'}</td>;
                        case 'status':
                          return <td key="status"><span className={`ap-status ${exp.status}`}>{exp.status}</span></td>;
                        default:
                          return null;
                      }
                    })}
                    <td>
                      {exp.status === 'pending' && (
                        <PermissionGuard permission="ap-expenses.write">
                          <button className="ap-btn sm success" onClick={() => handleApprove(exp.id)}>
                            <CheckCircle size={14} /> Approve
                          </button>
                        </PermissionGuard>
                      )}
                    </td>
                  </tr>
                ));
              })()}
            </tbody>
          </table>
        </TableScrollWrapper>
        {meta && (meta.total ?? 0) > 25 && (
          <div className="ap-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, (meta.total ?? 0))} of {(meta.total ?? 0)}</span>
            </div>
            <div className="page-btns">
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} title="Previous Page">
                <ChevronLeft size={16} />
              </button>
              <span className="page-num-display">Page {page} of {meta.totalPages || 1}</span>
              <button disabled={page >= (meta.totalPages || 1)} onClick={() => setPage(p => p + 1)} title="Next Page">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create modal */}
      {showCreate && (
        <div className="ap-modal-overlay">
          <div className="ap-modal" onClick={e => e.stopPropagation()}>
            <div className="ap-modal-header">
              <h2><Plus size={18} /> Submit Expense</h2>
              <button className="ap-btn icon-only ghost" onClick={() => { setShowCreate(false); setHasAttemptedCreate(false); }}><X size={18} /></button>
            </div>
            <div className="ap-modal-body">
              <div className="ap-form-grid">
                <div className="ap-form-group">
                  <label>Expense Date <span className="req">*</span></label>
                  <input
                    type="date"
                    className={hasAttemptedCreate && !form.expenseDate ? 'ap-input-error' : ''}
                    value={form.expenseDate}
                    onChange={e => setForm(f => ({ ...f, expenseDate: e.target.value }))}
                  />
                  {hasAttemptedCreate && !form.expenseDate && (
                    <span className="ap-error-text">Expense date is required</span>
                  )}
                </div>
                <div className="ap-form-group">
                  <label>Category <span className="req">*</span></label>
                  <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>
                    {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
                  </select>
                </div>
                <div className="ap-form-group">
                  <label>Amount <span className="req">*</span></label>
                  <input
                    type="number"
                    min={0.01}
                    step={0.01}
                    className={hasAttemptedCreate && !(parseFloat(form.amount) > 0) ? 'ap-input-error' : ''}
                    value={form.amount}
                    onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
                    placeholder="0.00"
                  />
                  {hasAttemptedCreate && !(parseFloat(form.amount) > 0) && (
                    <span className="ap-error-text">Please enter a valid amount</span>
                  )}
                </div>
                <div className="ap-form-group">
                  <label>Currency</label>
                  <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
                    {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="ap-form-group">
                  <label>Property</label>
                  {/* Locked to the sidebar's Active Property — not independently editable. */}
                  <select value={form.propertyId} disabled>
                    {!form.propertyId && <option value="">None</option>}
                    {form.propertyId && <option value={form.propertyId}>{selectedPropertyName || 'Loading…'}</option>}
                  </select>
                </div>
                {isAccountingIntegrationActive && (
                  <div className="ap-form-group">
                    <label>GL Account Code <span className="req">*</span></label>
                    <input
                      className={hasAttemptedCreate && !form.glAccountCode.trim() ? 'ap-input-error' : ''}
                      value={form.glAccountCode}
                      onChange={e => setForm(f => ({ ...f, glAccountCode: e.target.value }))}
                      placeholder="5200"
                    />
                    {hasAttemptedCreate && !form.glAccountCode.trim() && (
                      <span className="ap-error-text">GL account code is required</span>
                    )}
                  </div>
                )}
                <div className="ap-form-group full-width">
                  <label>Description <span className="req">*</span></label>
                  <textarea
                    className={hasAttemptedCreate && !form.description.trim() ? 'ap-input-error' : ''}
                    value={form.description}
                    onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                    placeholder="Office supplies purchase for Q1..."
                  />
                  {hasAttemptedCreate && !form.description.trim() && (
                    <span className="ap-error-text">Description is required</span>
                  )}
                </div>
              </div>
            </div>
            <div className="ap-modal-footer">
              <button className="ap-btn ghost" onClick={() => { setShowCreate(false); setHasAttemptedCreate(false); }}>Cancel</button>
              <button className="ap-btn primary" onClick={handleCreate} disabled={creating}>
                {creating ? 'Submitting...' : 'Submit Expense'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
