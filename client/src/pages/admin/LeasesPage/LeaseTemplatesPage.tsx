import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetLeaseTemplatesQuery,
  useCreateLeaseTemplateMutation,
  type LeaseTemplate,
} from '../../../store/api/leasesApi';
import { FileText, X } from 'lucide-react';
import toast from 'react-hot-toast';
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
import './LeaseTemplatesPage.css';

export type LeaseTemplateColKey =
  | 'name'
  | 'propertyType'
  | 'billingCycle'
  | 'paymentDueDays'
  | 'escalationType'
  | 'clauses'
  | 'status'
  | 'createdAt';

export const LEASE_TEMPLATE_COLUMNS: TableColumnDef[] = [
  { key: 'name', label: 'Template Name', required: true },
  { key: 'propertyType', label: 'Property Type' },
  { key: 'billingCycle', label: 'Billing Cycle' },
  { key: 'paymentDueDays', label: 'Due Days' },
  { key: 'escalationType', label: 'Escalation' },
  { key: 'clauses', label: 'Clauses' },
  { key: 'status', label: 'Status' },
  { key: 'createdAt', label: 'Created' },
];

const PROPERTY_TYPES = [
  { value: 'residential', label: 'Residential' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'industrial', label: 'Industrial' },
  { value: 'mixed_use', label: 'Mixed Use' },
  { value: 'retail', label: 'Retail' },
];

const BILLING_CYCLES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'semi_annual', label: 'Semi-Annual' },
  { value: 'tri_quarterly', label: 'Tri-Quarterly' },
  { value: 'annual', label: 'Annual' },
];

const ESCALATION_TYPES = [
  { value: 'fixed_percent', label: 'Fixed Percent' },
  { value: 'fixed_amount', label: 'Fixed Amount' },
  { value: 'cpi', label: 'CPI' },
];

type TemplateSortField =
  | 'name'
  | 'propertyType'
  | 'billingCycle'
  | 'paymentDueDays'
  | 'escalationType'
  | 'clauses'
  | 'status'
  | 'createdAt';

interface LeaseTemplatesPageProps {
  embedded?: boolean;
  showCreateForm?: boolean;
  onShowCreateFormChange?: (open: boolean) => void;
  tableSettings?: TableSettingsApi;
}

const INITIAL_FORM = {
  name: '',
  propertyType: '',
  description: '',
  defaultTerms: {
    billingCycle: 'monthly',
    billingDay: 1,
    paymentDueDays: 7,
    escalationType: '',
    escalationValue: '',
    escalationFrequency: 'annual',
  },
};

function formatLabel(val: unknown, fallback = '—'): string {
  if (!val) return fallback;
  const s = String(val).trim();
  if (!s) return fallback;
  const foundProp = PROPERTY_TYPES.find((p) => p.value === s);
  if (foundProp) return foundProp.label;
  const foundCycle = BILLING_CYCLES.find((c) => c.value === s);
  if (foundCycle) return foundCycle.label;
  const foundEsc = ESCALATION_TYPES.find((e) => e.value === s);
  if (foundEsc) return foundEsc.label;
  return s.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default function LeaseTemplatesPage({
  embedded = false,
  showCreateForm,
  onShowCreateFormChange,
  tableSettings: externalTableSettings,
}: LeaseTemplatesPageProps = {}) {
  const navigate = useNavigate();
  const internalTableSettings = useTableSettings('leases.templates', LEASE_TEMPLATE_COLUMNS);
  const activeTableSettings = externalTableSettings || internalTableSettings;
  const visibleCols = activeTableSettings.visibleKeys as LeaseTemplateColKey[];
  const { data, isLoading } = useGetLeaseTemplatesQuery();
  const [create, { isLoading: creating }] = useCreateLeaseTemplateMutation();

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
  const [propertyTypeFilter, setPropertyTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<TemplateSortField> | null>(null);

  const [attempted, setAttempted] = useState(false);
  const [form, setForm] = useState(INITIAL_FORM);

  const templates = data?.data || [];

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
        key: 'propertyType',
        label: 'Property Type',
        options: PROPERTY_TYPES,
      },
      {
        key: 'status',
        label: 'Status',
        options: [
          { value: 'active', label: 'Active' },
          { value: 'inactive', label: 'Inactive' },
        ],
      },
    ],
    [],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = templates.filter((t) => {
      if (propertyTypeFilter && (t.propertyType || '') !== propertyTypeFilter) return false;
      if (statusFilter === 'active' && !t.isActive) return false;
      if (statusFilter === 'inactive' && t.isActive) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        (t.propertyType || '').replace(/_/g, ' ').toLowerCase().includes(q)
      );
    });

    if (!sortState) return list;
    const mult = sortState.order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const termsA = (a.defaultTerms || {}) as Record<string, unknown>;
      const termsB = (b.defaultTerms || {}) as Record<string, unknown>;
      switch (sortState.field) {
        case 'name':
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * mult;
        case 'propertyType':
          return (
            formatLabel(a.propertyType, 'All Types').localeCompare(
              formatLabel(b.propertyType, 'All Types'),
              undefined,
              { sensitivity: 'base' },
            ) * mult
          );
        case 'billingCycle':
          return (
            String(termsA.billingCycle || '').localeCompare(
              String(termsB.billingCycle || ''),
              undefined,
              { sensitivity: 'base' },
            ) * mult
          );
        case 'paymentDueDays':
          return ((Number(termsA.paymentDueDays) || 0) - (Number(termsB.paymentDueDays) || 0)) * mult;
        case 'escalationType':
          return (
            String(termsA.escalationType || '').localeCompare(
              String(termsB.escalationType || ''),
              undefined,
              { sensitivity: 'base' },
            ) * mult
          );
        case 'clauses':
          return (((a.clauses as unknown[])?.length || 0) - ((b.clauses as unknown[])?.length || 0)) * mult;
        case 'status':
          return ((a.isActive ? 1 : 0) - (b.isActive ? 1 : 0)) * mult;
        case 'createdAt':
          return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * mult;
        default:
          return 0;
      }
    });
  }, [templates, search, propertyTypeFilter, statusFilter, sortState]);

  const handleToggleSort = (field: TemplateSortField) => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setAttempted(true);
    if (!form.name.trim()) {
      toast.error('Template name is required');
      return;
    }
    try {
      await create({
        name: form.name.trim(),
        propertyType: form.propertyType || null,
        description: form.description.trim() || null,
        defaultTerms: {
          ...form.defaultTerms,
          escalationType: form.defaultTerms.escalationType || null,
          escalationValue: form.defaultTerms.escalationValue
            ? Number(form.defaultTerms.escalationValue)
            : null,
        },
        clauses: [],
      }).unwrap();
      toast.success('Template created');
      setShowForm(false);
      setAttempted(false);
      setForm(INITIAL_FORM);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to create template');
    }
  };

  return (
    <div className={`lt-page${embedded ? ' lt-page-embedded' : ''}`}>
      {!embedded && (
        <div className="page-header lt-header">
          <div className="page-title-row">
            <div className="page-icon-lg">
              <FileText size={22} />
            </div>
            <div>
              <h1>Lease Templates</h1>
              <p>
                {isLoading ? (
                  <span
                    className="pms-skeleton-line"
                    style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                  />
                ) : (
                  `${templates.length} total`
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
      <div className="lease-filters lt-filters">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search..."
          ariaLabel="Search lease templates"
        />
        <AddFilterBar
          fields={filterFields}
          values={{
            propertyType: propertyTypeFilter,
            status: statusFilter,
          }}
          onChange={(key, value) => {
            if (key === 'propertyType') setPropertyTypeFilter(value);
            if (key === 'status') setStatusFilter(value);
          }}
          onClearAll={() => {
            setPropertyTypeFilter('');
            setStatusFilter('');
          }}
        />
      </div>

      {/* Standard PMS Table */}
      <div className="lease-table-wrap lt-table-wrap">
        <TableScrollWrapper>
          <table className="lease-table billing-table lt-table">
            <thead>
              <tr>
                {visibleCols.map((colKey) => {
                  const colOrder = sortState?.field === colKey ? sortState.order : null;
                  switch (colKey) {
                    case 'name':
                      return (
                        <th key="name" className="col-lt-name" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Template Name" order={colOrder} onClick={() => handleToggleSort('name')} />
                        </th>
                      );
                    case 'propertyType':
                      return (
                        <th key="propertyType" className="col-lt-prop" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Property Type" order={colOrder} onClick={() => handleToggleSort('propertyType')} />
                        </th>
                      );
                    case 'billingCycle':
                      return (
                        <th key="billingCycle" className="col-lt-cycle" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Billing Cycle" order={colOrder} onClick={() => handleToggleSort('billingCycle')} />
                        </th>
                      );
                    case 'paymentDueDays':
                      return (
                        <th key="paymentDueDays" className="col-lt-due text-right" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Due Days" order={colOrder} onClick={() => handleToggleSort('paymentDueDays')} kind="number" align="right" />
                        </th>
                      );
                    case 'escalationType':
                      return (
                        <th key="escalationType" className="col-lt-esc" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Escalation" order={colOrder} onClick={() => handleToggleSort('escalationType')} />
                        </th>
                      );
                    case 'clauses':
                      return (
                        <th key="clauses" className="col-lt-clauses text-right" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Clauses" order={colOrder} onClick={() => handleToggleSort('clauses')} kind="number" align="right" />
                        </th>
                      );
                    case 'status':
                      return (
                        <th key="status" className="col-lt-status" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Status" order={colOrder} onClick={() => handleToggleSort('status')} />
                        </th>
                      );
                    case 'createdAt':
                      return (
                        <th key="createdAt" className="col-lt-created text-right" aria-sort={getAriaSort(colOrder)}>
                          <SortHeaderButton label="Created" order={colOrder} onClick={() => handleToggleSort('createdAt')} kind="date" align="right" />
                        </th>
                      );
                    default:
                      return null;
                  }
                })}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length} rows={6} />
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={visibleCols.length} className="lt-empty-cell">
                    {templates.length === 0
                      ? 'No lease templates yet. Click New to create your first template.'
                      : 'No lease templates match your current filters.'}
                  </td>
                </tr>
              ) : (
                filtered.map((t: LeaseTemplate) => {
                  const terms = (t.defaultTerms || {}) as Record<string, unknown>;
                  const clauseCount = Array.isArray(t.clauses) ? t.clauses.length : 0;
                  const dueDays = terms.paymentDueDays != null ? Number(terms.paymentDueDays) : null;
                  return (
                    <tr key={t.id} className={t.isActive ? '' : 'lt-row-inactive'}>
                      {visibleCols.map((colKey) => {
                        switch (colKey) {
                          case 'name':
                            return (
                              <td key="name" className="col-lt-name">
                                <div className="lt-name-cell">
                                  <span className="lt-name-primary" title={t.name}>{t.name}</span>
                                  {t.description && <span className="lt-name-desc" title={t.description}>{t.description}</span>}
                                </div>
                              </td>
                            );
                          case 'propertyType':
                            return <td key="propertyType" className="col-lt-prop">{formatLabel(t.propertyType, 'All Types')}</td>;
                          case 'billingCycle':
                            return <td key="billingCycle" className="col-lt-cycle">{formatLabel(terms.billingCycle, '—')}</td>;
                          case 'paymentDueDays':
                            return (
                              <td key="paymentDueDays" className="col-lt-due text-right lt-num-cell">
                                {dueDays != null ? `${dueDays}d` : '—'}
                              </td>
                            );
                          case 'escalationType':
                            return <td key="escalationType" className="col-lt-esc">{formatLabel(terms.escalationType, 'None')}</td>;
                          case 'clauses':
                            return (
                              <td key="clauses" className="col-lt-clauses text-right lt-num-cell">
                                {clauseCount}
                              </td>
                            );
                          case 'status':
                            return (
                              <td key="status" className="col-lt-status">
                                <span className={`lt-status-text ${t.isActive ? 'is-active' : 'is-inactive'}`}>
                                  {t.isActive ? 'Active' : 'Inactive'}
                                </span>
                              </td>
                            );
                          case 'createdAt':
                            return (
                              <td key="createdAt" className="col-lt-created text-right lt-num-cell lt-date-cell">
                                {new Date(t.createdAt).toLocaleDateString()}
                              </td>
                            );
                          default:
                            return null;
                        }
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* Standard PMS Modal: New Lease Template */}
      {showForm && (
        <div
          className="lt-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lt-create-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div className="lt-modal-box">
            <div className="lt-modal-head">
              <div>
                <h2 id="lt-create-modal-title">New Lease Template</h2>
                <p>Pre-configure default terms to speed up new lease creation.</p>
              </div>
              <button
                type="button"
                className="lt-modal-close"
                onClick={closeModal}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreate}>
              <div className="lt-modal-body">
                <div className="lt-form-grid">
                  <div className="lt-field lt-field-full">
                    <label>
                      Template Name <span className="lt-req">*</span>
                    </label>
                    <input
                      className={attempted && !form.name.trim() ? 'input-error' : ''}
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="e.g. Standard Residential 12-Month"
                      autoFocus
                    />
                    {attempted && !form.name.trim() && (
                      <span className="lt-field-error">Template name is required</span>
                    )}
                  </div>

                  <div className="lt-field">
                    <label>Property Type</label>
                    <select
                      value={form.propertyType}
                      onChange={(e) => setForm({ ...form, propertyType: e.target.value })}
                    >
                      <option value="">All Types</option>
                      {PROPERTY_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lt-field">
                    <label>Description</label>
                    <input
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                      placeholder="Brief description"
                    />
                  </div>

                  <div className="lt-section-divider lt-field-full">Default Terms</div>

                  <div className="lt-field">
                    <label>Billing Cycle</label>
                    <select
                      value={form.defaultTerms.billingCycle}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          defaultTerms: { ...form.defaultTerms, billingCycle: e.target.value },
                        })
                      }
                    >
                      {BILLING_CYCLES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lt-field">
                    <label>Billing Day (1–28)</label>
                    <input
                      type="number"
                      min={1}
                      max={28}
                      value={form.defaultTerms.billingDay}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          defaultTerms: { ...form.defaultTerms, billingDay: Number(e.target.value) },
                        })
                      }
                    />
                  </div>

                  <div className="lt-field">
                    <label>Payment Due Days</label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={form.defaultTerms.paymentDueDays}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          defaultTerms: {
                            ...form.defaultTerms,
                            paymentDueDays: Number(e.target.value),
                          },
                        })
                      }
                    />
                  </div>

                  <div className="lt-field">
                    <label>Escalation Type</label>
                    <select
                      value={form.defaultTerms.escalationType}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          defaultTerms: { ...form.defaultTerms, escalationType: e.target.value },
                        })
                      }
                    >
                      <option value="">None</option>
                      {ESCALATION_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {form.defaultTerms.escalationType && (
                    <>
                      <div className="lt-field">
                        <label>
                          Escalation Value
                          {form.defaultTerms.escalationType === 'fixed_percent' ? ' (%)' : ''}
                        </label>
                        <input
                          type="number"
                          step="any"
                          min={0}
                          value={form.defaultTerms.escalationValue}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              defaultTerms: {
                                ...form.defaultTerms,
                                escalationValue: e.target.value,
                              },
                            })
                          }
                          placeholder={
                            form.defaultTerms.escalationType === 'fixed_percent' ? 'e.g. 5' : 'e.g. 50000'
                          }
                        />
                      </div>
                      <div className="lt-field">
                        <label>Escalation Frequency</label>
                        <select
                          value={form.defaultTerms.escalationFrequency}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              defaultTerms: {
                                ...form.defaultTerms,
                                escalationFrequency: e.target.value,
                              },
                            })
                          }
                        >
                          <option value="annual">Annual</option>
                          <option value="semi_annual">Semi-Annual</option>
                          <option value="biennial">Biennial</option>
                        </select>
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="lt-modal-footer">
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
                  {creating ? 'Creating…' : 'Create Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
