import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import {
  useGetKycRequirementsQuery,
  useCreateKycRequirementMutation,
  useDeleteKycRequirementMutation,
} from '../../../store/api/tenantsApi';
import {
  Shield,
  Trash2,
  FileCheck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, type SortState } from '../../../components/common/SortHeaderButton';
import './KycRequirementsPage.css';

type TenantTypeOption = 'individual' | 'company';
type RequiredFilter = '' | 'required' | 'optional';

interface KycRequirementFormState {
  tenantType: TenantTypeOption;
  docType: string;
  name: string;
  description: string;
  isRequired: boolean;
  validityDays: string;
  sortOrder: number;
}

const DOC_TYPES = [
  'passport', 'nric', 'fin', 'driving_license', 'bank_statement',
  'proof_of_income', 'employment_letter', 'trade_license', 'company_registration',
  'tax_clearance', 'utility_bill', 'reference_letter', 'photo', 'other',
] as const;

const DOC_TYPE_ACRONYMS: Record<string, string> = { nric: 'NRIC', fin: 'FIN' };

const INITIAL_FORM: KycRequirementFormState = {
  tenantType: 'individual',
  docType: 'passport',
  name: '',
  description: '',
  isRequired: true,
  validityDays: '',
  sortOrder: 0,
};

function formatDocType(docType: string): string {
  if (DOC_TYPE_ACRONYMS[docType]) return DOC_TYPE_ACRONYMS[docType];
  return docType
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const KYC_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'tenantType',
    label: 'Tenant Type',
    options: [
      { value: 'individual', label: 'Individual' },
      { value: 'company', label: 'Company' },
    ],
  },
  {
    key: 'docType',
    label: 'Document Type',
    options: DOC_TYPES.map((d) => ({ value: d, label: formatDocType(d) })),
  },
  {
    key: 'required',
    label: 'Status',
    options: [
      { value: 'required', label: 'Required' },
      { value: 'optional', label: 'Optional' },
    ],
  },
];

function getApiErrorMessage(err: unknown, fallback = 'Failed'): string {
  const apiErr = err as { data?: { errors?: Array<{ message?: string }> } } | undefined;
  return apiErr?.data?.errors?.[0]?.message || fallback;
}

interface KycRequirementsPageProps {
  embedded?: boolean;
  showCreateForm?: boolean;
  onShowCreateFormChange?: (open: boolean) => void;
}

export default function KycRequirementsPage({
  embedded = false,
  showCreateForm,
  onShowCreateFormChange,
}: KycRequirementsPageProps = {}) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'' | TenantTypeOption>('');
  const [docTypeFilter, setDocTypeFilter] = useState('');
  const [requiredFilter, setRequiredFilter] = useState<RequiredFilter>('');
  const [sortState, setSortState] = useState<SortState<'name' | 'tenantType' | 'docType' | 'required' | 'validity'> | null>(null);

  const handleToggleSort = (field: 'name' | 'tenantType' | 'docType' | 'required' | 'validity') => {
    setSortState((prev) => cycleSortState(prev, field));
  };

  const { data, isLoading } = useGetKycRequirementsQuery();
  const [create, { isLoading: creating }] = useCreateKycRequirementMutation();
  const [deleteReq] = useDeleteKycRequirementMutation();
  const confirmDialog = useConfirm();

  const [internalShowForm, setInternalShowForm] = useState(false);
  const showForm = showCreateForm !== undefined ? showCreateForm : internalShowForm;
  const setShowForm = (val: boolean) => {
    if (onShowCreateFormChange) {
      onShowCreateFormChange(val);
    } else {
      setInternalShowForm(val);
    }
  };
  const [attempted, setAttempted] = useState(false);
  const [form, setForm] = useState<KycRequirementFormState>(INITIAL_FORM);

  const requirements = data?.data ?? [];
  const hasSearchOrFilters = Boolean(search.trim() || typeFilter || docTypeFilter || requiredFilter);

  const resetFilters = () => {
    setTypeFilter('');
    setDocTypeFilter('');
    setRequiredFilter('');
  };

  const filteredRequirements = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = requirements.filter((r) => {
      if (typeFilter && r.tenantType !== typeFilter) return false;
      if (docTypeFilter && r.docType !== docTypeFilter) return false;
      if (requiredFilter === 'required' && !r.isRequired) return false;
      if (requiredFilter === 'optional' && r.isRequired) return false;
      if (q) {
        return [r.name, r.description, r.docType, formatDocType(r.docType), r.tenantType].some((v) =>
          v?.toLowerCase().includes(q),
        );
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (!sortState) {
        if (a.tenantType !== b.tenantType) return a.tenantType.localeCompare(b.tenantType);
        return a.sortOrder - b.sortOrder;
      }
      const dir = sortState.order === 'asc' ? 1 : -1;
      if (sortState.field === 'name') return a.name.localeCompare(b.name) * dir;
      if (sortState.field === 'tenantType') return a.tenantType.localeCompare(b.tenantType) * dir;
      if (sortState.field === 'docType') return formatDocType(a.docType).localeCompare(formatDocType(b.docType)) * dir;
      if (sortState.field === 'required') return ((a.isRequired ? 1 : 0) - (b.isRequired ? 1 : 0)) * dir;
      return ((a.validityDays ?? 0) - (b.validityDays ?? 0)) * dir;
    });
  }, [requirements, search, typeFilter, docTypeFilter, requiredFilter, sortState]);

  const handleCreate = async () => {
    setAttempted(true);
    if (!form.name.trim()) {
      toast.error('Display name is required');
      return;
    }
    try {
      await create({
        ...form,
        name: form.name.trim(),
        validityDays: form.validityDays ? Number(form.validityDays) : null,
        description: form.description.trim() || null,
      }).unwrap();
      toast.success('Requirement added');
      setShowForm(false);
      setAttempted(false);
      setForm(INITIAL_FORM);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  };

  const handleDelete = async (id: string, name: string) => {
    const confirmed = await confirmDialog(
      `Delete requirement "${name}"? Existing tenant checklists won't be affected.`,
      { danger: true, confirmText: 'Delete' },
    );
    if (!confirmed) return;
    try {
      await deleteReq(id).unwrap();
      toast.success('Requirement deleted');
    } catch {
      toast.error('Failed');
    }
  };

  return (
    <div className={`kyc-req-page${embedded ? ' kyc-req-embedded' : ''}`}>
      {!embedded && (
        <div className="kyc-req-header">
          <div className="kyc-req-title-group">
            <div className="kyc-req-icon"><Shield size={22} /></div>
            <div className="kyc-req-title-row">
              <h1>KYC Requirements</h1>
              <p className="kyc-req-count">
                {isLoading
                  ? <span className="pms-skeleton-line kyc-count-skeleton" />
                  : `${filteredRequirements.length} total`}
              </p>
            </div>
          </div>
          <div className="pms-action-bar">
            <PermissionGuard permission="tenants.kyc">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => { setShowForm(!showForm); setAttempted(false); }}
              >
                New
              </button>
            </PermissionGuard>
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={() => navigate('/admin/tenants')}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="kyc-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />

        <AddFilterBar
          fields={KYC_FILTER_FIELDS}
          values={{
            tenantType: typeFilter,
            docType: docTypeFilter,
            required: requiredFilter,
          }}
          onChange={(key, value) => {
            if (key === 'tenantType') setTypeFilter(value as '' | TenantTypeOption);
            else if (key === 'docType') setDocTypeFilter(value);
            else if (key === 'required') setRequiredFilter(value as RequiredFilter);
          }}
          onClearAll={resetFilters}
        />
      </div>

      {/* Create form */}
      {showForm && (
        <div className="kyc-req-form">
          <h3>New KYC Requirement</h3>
          <div className="kyc-req-form-grid">
            <div className="field">
              <label>Tenant Type</label>
              <select
                value={form.tenantType}
                onChange={(e) => setForm({ ...form, tenantType: e.target.value as TenantTypeOption })}
              >
                <option value="individual">Individual</option>
                <option value="company">Company</option>
              </select>
            </div>
            <div className="field">
              <label>Document Type</label>
              <select value={form.docType} onChange={(e) => setForm({ ...form, docType: e.target.value })}>
                {DOC_TYPES.map((d) => <option key={d} value={d}>{formatDocType(d)}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Display Name <span className="kyc-required-mark">*</span></label>
              <input
                className={attempted && !form.name.trim() ? 'input-error' : ''}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. NRIC / National ID"
              />
              {attempted && !form.name.trim() && (
                <span className="field-error-text">Display name is required</span>
              )}
            </div>
            <div className="field">
              <label>Description</label>
              <input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="e.g. Must be valid and not expired"
              />
            </div>
            <div className="field">
              <label>Validity (days)</label>
              <input
                type="number"
                value={form.validityDays}
                onChange={(e) => setForm({ ...form, validityDays: e.target.value })}
                placeholder="e.g. 180"
              />
            </div>
            <div className="field">
              <label>Sort Order</label>
              <input
                type="number"
                value={form.sortOrder}
                onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })}
              />
            </div>
            <div className="field checkbox-field">
              <label>
                <input
                  type="checkbox"
                  checked={form.isRequired}
                  onChange={(e) => setForm({ ...form, isRequired: e.target.checked })}
                />
                Required for verification
              </label>
            </div>
          </div>
          <div className="kyc-req-form-actions">
            <button
              type="button"
              className="kyc-btn-secondary"
              onClick={() => { setShowForm(false); setAttempted(false); }}
            >
              Cancel
            </button>
            <button type="button" className="kyc-btn-primary" onClick={handleCreate} disabled={creating}>
              {creating ? 'Creating…' : 'Create Requirement'}
            </button>
          </div>
        </div>
      )}

      {/* Unified Table (Tenants List Standard) */}
      <div className="kyc-table-wrap">
        <TableScrollWrapper className="kyc-table-scroll">
          <div className="kyc-table-inner">
            <div className="kyc-table-header">
              <span>#</span>
              <span>
                <SortHeaderButton
                  label="Document"
                  order={sortState?.field === 'name' ? sortState.order : null}
                  onClick={() => handleToggleSort('name')}
                />
              </span>
              <span>
                <SortHeaderButton
                  label="Tenant Type"
                  order={sortState?.field === 'tenantType' ? sortState.order : null}
                  onClick={() => handleToggleSort('tenantType')}
                />
              </span>
              <span>
                <SortHeaderButton
                  label="Document Type"
                  order={sortState?.field === 'docType' ? sortState.order : null}
                  onClick={() => handleToggleSort('docType')}
                />
              </span>
              <span>
                <SortHeaderButton
                  label="Status"
                  order={sortState?.field === 'required' ? sortState.order : null}
                  onClick={() => handleToggleSort('required')}
                />
              </span>
              <span>
                <SortHeaderButton
                  label="Validity"
                  order={sortState?.field === 'validity' ? sortState.order : null}
                  onClick={() => handleToggleSort('validity')}
                  kind="number"
                />
              </span>
              <span></span>
            </div>

            {isLoading ? (
              <div className="kyc-table-loading">Loading requirements…</div>
            ) : filteredRequirements.length === 0 ? (
              <div className="empty-state">
                <FileCheck size={36} />
                {hasSearchOrFilters ? (
                  <>
                    <h3>No Matching Requirements</h3>
                    <p>No KYC requirements found — try clearing search or filters.</p>
                  </>
                ) : (
                  <>
                    <h3>No KYC Requirements</h3>
                    <p>Add requirements to define which documents tenants need to submit for verification.</p>
                  </>
                )}
              </div>
            ) : (
              filteredRequirements.map((r, i) => (
                <div key={r.id} className="kyc-table-row">
                  <span className="req-sort">{i + 1}</span>
                  <div className="req-name-cell">
                    <span className="req-name">{r.name}</span>
                    {r.description && <span className="req-desc">{r.description}</span>}
                  </div>
                  <div>
                    <span className={`type-chip ${r.tenantType === 'company' ? 'company' : 'individual'}`}>
                      {r.tenantType === 'company' ? 'Company' : 'Individual'}
                    </span>
                  </div>
                  <span className="req-doctype">{formatDocType(r.docType)}</span>
                  <div>
                    {r.isRequired
                      ? <span className="required-chip">Required</span>
                      : <span className="optional-chip">Optional</span>}
                  </div>
                  <span className="req-validity">{r.validityDays ? `${r.validityDays} days` : '—'}</span>
                  <div className="kyc-row-actions">
                    <PermissionGuard permission="tenants.kyc">
                      <button
                        type="button"
                        className="req-delete"
                        title="Delete"
                        onClick={() => handleDelete(r.id, r.name)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </PermissionGuard>
                  </div>
                </div>
              ))
            )}
          </div>
        </TableScrollWrapper>
      </div>
    </div>
  );
}
