import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetCompanyQuery, useUpdateCompanyMutation, useUpdateCompanySettingsMutation,
  useUploadLogoMutation,
  useGetBranchesQuery, useCreateBranchMutation, useUpdateBranchMutation, useDeleteBranchMutation,
  useGetRegionsQuery, useCreateRegionMutation, useUpdateRegionMutation, useDeleteRegionMutation,
  useGetRegionPropertiesQuery, useAddRegionPropertyMutation, useRemoveRegionPropertyMutation,
  useGetBusinessUnitsQuery, useCreateBusinessUnitMutation, useUpdateBusinessUnitMutation, useDeleteBusinessUnitMutation,
  useGetPropertiesQuery,
} from '../../../store/api/organizationApi';
import { useGetUsersQuery } from '../../../store/api/usersApi';
import {
  useGetAiConfigQuery,
  useUpdateAiConfigMutation,
  useTestAiConfigMutation,
  type TestAiConfigResponse,
} from '../../../store/api/aiApi';
import toast from 'react-hot-toast';
import { FEATURE_FLAGS, canAccessFeatureFlag, type FeatureFlagKey } from '../../../hooks/useFeatureFlags';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import { useAppSelector } from '../../../store';
import { isSuperAdminRole } from '../../../utils/permissions';
import {
  Plus,
  Building2,
  MapPin,
  Globe,
  Briefcase,
  SlidersHorizontal,
  UploadCloud,
  Camera,
  Loader2,
  Phone,
  Mail,
  Home,
  User,
  Pencil,
  Trash2,
  Sparkles,
  Eye,
  EyeOff,
  KeyRound,
  CheckCircle2,
  XCircle,
  Zap,
  ShieldCheck,
} from 'lucide-react';

type Tab = 'general' | 'branches' | 'regions' | 'business-units' | 'features';

export default function CompanyPage() {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<Tab>('general');
  const [editingGeneral, setEditingGeneral] = useState(false);
  const [savingGeneral, setSavingGeneral] = useState(false);
  const saveGeneralRef = useRef<(() => Promise<void>) | null>(null);

  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: 'general', label: 'General', icon: <Building2 size={15} /> },
    { key: 'branches', label: 'Branches', icon: <MapPin size={15} /> },
    { key: 'regions', label: 'Regions', icon: <Globe size={15} /> },
    { key: 'business-units', label: 'Business Units', icon: <Briefcase size={15} /> },
    { key: 'features', label: 'Features', icon: <SlidersHorizontal size={15} /> },
  ];

  return (
    <div className="page-content">
      <div className="page-header">
        <div className="page-header-row" style={{ alignItems: 'center' }}>
          <div className="page-title-row" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div
              className="page-icon-lg"
              style={{
                width: 46,
                height: 46,
                borderRadius: 12,
                background: 'rgba(16, 185, 129, 0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent)',
                flexShrink: 0,
              }}
            >
              <Building2 size={22} style={{ fill: 'rgba(16, 185, 129, 0.22)' }} />
            </div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Organization Settings</h1>
          </div>
          <div className="page-actions pms-action-bar">
            {activeTab === 'general' && (
              editingGeneral ? (
                <>
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--outline"
                    onClick={() => setEditingGeneral(false)}
                    disabled={savingGeneral}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--primary"
                    onClick={() => saveGeneralRef.current?.()}
                    disabled={savingGeneral}
                  >
                    {savingGeneral ? 'Saving…' : 'Save'}
                  </button>
                </>
              ) : (
                <PermissionGuard permission="company.manage">
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--accent-soft"
                    onClick={() => setEditingGeneral(true)}
                  >
                    Edit
                  </button>
                </PermissionGuard>
              )
            )}
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={() => navigate('/dashboard')}
            >
              Close
            </button>
          </div>
        </div>
      </div>

      <div className="tabs">
        {tabs.map((t) => (
          <button
            key={t.key}
            className={`tab ${activeTab === t.key ? 'active' : ''}`}
            onClick={() => { setActiveTab(t.key); if (t.key !== 'general') setEditingGeneral(false); }}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      <div className="tab-content">
        {activeTab === 'general' && (
          <GeneralTab
            editing={editingGeneral}
            onEditingChange={setEditingGeneral}
            onSavingChange={setSavingGeneral}
            saveRef={saveGeneralRef}
          />
        )}
        {activeTab === 'branches' && <BranchesTab />}
        {activeTab === 'regions' && <RegionsTab />}
        {activeTab === 'business-units' && <BusinessUnitsTab />}
        {activeTab === 'features' && <FeaturesTab />}
      </div>
    </div>
  );
}

/* ─── General Tab ──────────────────────────────── */

function GeneralTab({
  editing,
  onEditingChange,
  onSavingChange,
  saveRef,
}: {
  editing: boolean;
  onEditingChange: (v: boolean) => void;
  onSavingChange: (v: boolean) => void;
  saveRef: React.MutableRefObject<(() => Promise<void>) | null>;
}) {
  const { data, isLoading } = useGetCompanyQuery();
  const [updateCompany, { isLoading: saving }] = useUpdateCompanyMutation();
  const [uploadLogo, { isLoading: uploading }] = useUploadLogoMutation();
  const fileRef = useRef<HTMLInputElement>(null);
  const company = data?.data;

  const [form, setForm] = useState<Record<string, string>>({});
  const [hasAttemptedSave, setHasAttemptedSave] = useState(false);
  const canManage = usePermission('company.manage');

  useEffect(() => {
    onSavingChange(saving);
  }, [saving, onSavingChange]);

  useEffect(() => {
    if (!editing || !company) return;
    setForm({
      name: company.name || '',
      legalName: company.legalName || '',
      phone: company.phone || '',
      email: company.email || '',
      website: company.website || '',
      addressLine1: company.addressLine1 || '',
      city: company.city || '',
      postalCode: company.postalCode || '',
      country: company.country || '',
      timezone: company.timezone || '',
      currency: company.currency || '',
      industry: company.industry || '',
      registrationNo: company.registrationNo || '',
      taxId: company.taxId || '',
    });
    setHasAttemptedSave(false);
  }, [editing, company]);

  const handleSave = async () => {
    setHasAttemptedSave(true);
    if (!form.name?.trim()) return;
    try {
      await updateCompany({ ...form, name: form.name.trim() }).unwrap();
      toast.success('Company details updated');
      setHasAttemptedSave(false);
      onEditingChange(false);
    } catch {
      toast.error('Failed to update');
    }
  };

  saveRef.current = handleSave;

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.error('Please select an image'); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error('Image must be less than 5MB'); return; }
    try {
      await uploadLogo(file).unwrap();
      toast.success('Logo updated');
    } catch { toast.error('Failed to upload logo'); }
    e.target.value = '';
  };

  if (isLoading) return <TableSkeleton columns={5} rows={5} />;
  if (!company) return null;

  return (
    <div className="org-detail-grid">
      <div className="org-detail-card">
        <div className="org-detail-header">
          <h3>Company Information</h3>
        </div>

        {!editing ? (
          <div className="org-info-list">
            <InfoRow label="Company Name" value={company.name} />
            <InfoRow label="Legal Name" value={company.legalName} />
            <InfoRow label="Type" value={company.companyType} badge />
            <InfoRow label="Industry" value={company.industry} />
            <InfoRow label="Registration No." value={company.registrationNo} />
            <InfoRow label="Tax ID" value={company.taxId} />
            <InfoRow label="Phone" value={company.phone} />
            <InfoRow label="Email" value={company.email} />
            <InfoRow label="Website" value={company.website} />
            <InfoRow label="Address" value={[company.addressLine1, company.city, company.postalCode].filter(Boolean).join(', ')} />
            <InfoRow label="Country" value={company.country} />
            <InfoRow label="Timezone" value={company.timezone} />
            <InfoRow label="Currency" value={company.currency} />
          </div>
        ) : (
          <div className="org-edit-form">
            {Object.entries(form).map(([key, val]) => {
              const isRequired = key === 'name';
              const labelText = key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase());
              const fieldError = hasAttemptedSave && isRequired && !val.trim() ? `${labelText} is required` : '';
              return (
                <div className="form-group" key={key}>
                  <label>{labelText}{isRequired ? ' *' : ''}</label>
                  <input
                    className={`input-full${fieldError ? ' input-error' : ''}`}
                    value={val}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                  />
                  {fieldError && <span className="field-error-text">{fieldError}</span>}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="org-detail-card">
        {/* Logo Upload */}
        <h3>Logo & Branding</h3>
        <div
          className={`logo-upload-area ${uploading ? 'uploading' : ''}`}
          onClick={() => canManage && fileRef.current?.click()}
          title={canManage ? 'Click to upload logo' : 'Permission required'}
          style={canManage ? undefined : { cursor: 'not-allowed' }}
        >
          {company.logoUrl ? (
            <img src={company.logoUrl} alt="Company Logo" className="company-logo-img" />
          ) : (
            <div className="logo-placeholder">
              <UploadCloud size={40} strokeWidth={1.5} style={{ color: 'var(--accent)' }} />
              <span className="text-muted text-small">Click to upload logo</span>
            </div>
          )}
          {canManage && (
            <div className="logo-upload-overlay" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              {uploading ? <><Loader2 size={14} className="spin" /> Uploading...</> : <><Camera size={14} /> Change Logo</>}
            </div>
          )}
          {canManage && (
            <input ref={fileRef} type="file" accept="image/*" onChange={handleLogoUpload} style={{ display: 'none' }} />
          )}
        </div>

        {/* Summary Stats */}
        <h3 style={{ marginTop: 24 }}>Organization Summary</h3>
        <div className="org-stats-mini">
          <div className="org-stat-item">
            <span className="org-stat-num">{company._count.branches}</span>
            <span className="org-stat-label">Branches</span>
          </div>
          <div className="org-stat-item">
            <span className="org-stat-num">{company._count.properties}</span>
            <span className="org-stat-label">Properties</span>
          </div>
          <div className="org-stat-item">
            <span className="org-stat-num">{company._count.users}</span>
            <span className="org-stat-label">Users</span>
          </div>
          <div className="org-stat-item">
            <span className="org-stat-num">{company._count.regions}</span>
            <span className="org-stat-label">Regions</span>
          </div>
          <div className="org-stat-item">
            <span className="org-stat-num">{company._count.businessUnits}</span>
            <span className="org-stat-label">Business Units</span>
          </div>
        </div>

        {/* Subsidiary List */}
        {company.subsidiaries.length > 0 && (
          <>
            <h4 style={{ marginTop: 20, marginBottom: 8 }}>Subsidiaries</h4>
            {company.subsidiaries.map((s) => (
              <div key={s.id} className="org-sub-item">
                <span>{s.name}</span>
                <span className="role-chip">{s.companyType}</span>
                <span className={`status-badge ${s.isActive ? 'active' : 'inactive'}`}>
                  {s.isActive ? 'Active' : 'Inactive'}
                </span>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/* ─── Branches Tab ─────────────────────────────── */

function BranchesTab() {
  const { data, isLoading } = useGetBranchesQuery();
  const [createBranch] = useCreateBranchMutation();
  const [updateBranch] = useUpdateBranchMutation();
  const [deleteBranch] = useDeleteBranchMutation();
  const [showModal, setShowModal] = useState<'create' | string | null>(null);
  const confirmDialog = useConfirm();
  const branches = data?.data ?? [];

  const editingBranch = typeof showModal === 'string' && showModal !== 'create'
    ? branches.find(b => b.id === showModal) : null;

  const handleSubmit = async (form: Record<string, string>) => {
    try {
      if (editingBranch) {
        await updateBranch({ id: editingBranch.id, data: form }).unwrap();
        toast.success('Branch updated');
      } else {
        await createBranch(form).unwrap();
        toast.success('Branch created');
      }
      setShowModal(null);
    } catch (err: unknown) {
      const e = err as { data?: { errors?: { message: string }[] } };
      toast.error(e.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!(await confirmDialog(`Delete branch "${name}"?`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteBranch(id).unwrap();
      toast.success('Branch deleted');
    } catch (err: unknown) {
      const e = err as { data?: { errors?: { message: string }[] } };
      toast.error(e.data?.errors?.[0]?.message || 'Cannot delete');
    }
  };

  if (isLoading) return <TableSkeleton columns={5} rows={5} />;

  return (
    <>
      <div className="toolbar">
        <span className="text-secondary">{branches.length} branch(es)</span>
        <PermissionGuard permission="company.manage">
          <button className="btn btn-primary" onClick={() => setShowModal('create')}><Plus size={14} /> New</button>
        </PermissionGuard>
      </div>

      <div className="org-cards-grid">
        {branches.map((b) => (
          <div key={b.id} className="org-card" style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="org-card-top">
              <div className="org-card-icon"><MapPin size={18} /></div>
              <div className="org-card-title">
                <h3>{b.name}</h3>
              </div>
              {b.code && <span className="dept-code">{b.code}</span>}
            </div>
            <div className="org-card-details">
              <span><Phone size={13} /> {b.phone || '—'}</span>
              <span><Mail size={13} /> {b.email || '—'}</span>
              <span><MapPin size={13} /> {[b.city, b.country].filter(Boolean).join(', ') || '—'}</span>
              <span><Home size={13} /> {b._count.properties} properties</span>
              {b.manager && (
                <span><User size={13} /> {b.manager.profile ? `${b.manager.profile.firstName} ${b.manager.profile.lastName}` : 'Manager assigned'}</span>
              )}
            </div>
            <PermissionGuard permission="company.manage">
              <div className="org-card-actions" style={{ marginTop: 'auto' }}>
                <button className="btn-icon" title="Edit" onClick={() => setShowModal(b.id)}><Pencil size={15} /></button>
                <button className="btn-icon" title="Delete" onClick={() => handleDelete(b.id, b.name)}><Trash2 size={15} /></button>
              </div>
            </PermissionGuard>
          </div>
        ))}
      </div>

      {showModal && (
        <OrgFormModal
          title={editingBranch ? `Edit Branch: ${editingBranch.name}` : 'Create Branch'}
          fields={[
            { key: 'name', label: 'Branch Name', required: true },
            { key: 'code', label: 'Code (e.g. SG-HQ)' },
            { key: 'managerId', label: 'Manager', type: 'user-select' },
            { key: 'phone', label: 'Phone' },
            { key: 'email', label: 'Email' },
            { key: 'addressLine1', label: 'Address' },
            { key: 'city', label: 'City' },
            { key: 'country', label: 'Country (2-letter)', maxLength: 2 },
          ]}
          initialValues={editingBranch ? {
            name: editingBranch.name,
            code: editingBranch.code || '',
            managerId: editingBranch.manager?.id || '',
            phone: editingBranch.phone || '',
            email: editingBranch.email || '',
            addressLine1: editingBranch.addressLine1 || '',
            city: editingBranch.city || '',
            country: editingBranch.country || '',
          } : undefined}
          onClose={() => setShowModal(null)}
          onSubmit={handleSubmit}
          submitLabel={editingBranch ? 'Save' : 'Create'}
        />
      )}
    </>
  );
}

/* ─── Regions Tab ──────────────────────────────── */

function RegionsTab() {
  const { data, isLoading } = useGetRegionsQuery();
  const [createRegion] = useCreateRegionMutation();
  const [updateRegion] = useUpdateRegionMutation();
  const [deleteRegion] = useDeleteRegionMutation();
  const [showModal, setShowModal] = useState<'create' | string | null>(null);
  const [pickerRegionId, setPickerRegionId] = useState<string | null>(null);
  const confirmDialog = useConfirm();
  const regions = data?.data ?? [];

  const editingRegion = typeof showModal === 'string' && showModal !== 'create'
    ? regions.find(r => r.id === showModal) : null;

  const handleSubmit = async (form: Record<string, string>) => {
    try {
      if (editingRegion) {
        await updateRegion({ id: editingRegion.id, data: form }).unwrap();
        toast.success('Region updated');
      } else {
        await createRegion(form).unwrap();
        toast.success('Region created');
      }
      setShowModal(null);
    } catch { toast.error('Failed'); }
  };

  if (isLoading) return <TableSkeleton columns={5} rows={5} />;

  return (
    <>
      <div className="toolbar">
        <span className="text-secondary">{regions.length} region(s)</span>
        <PermissionGuard permission="company.manage">
          <button className="btn btn-primary" onClick={() => setShowModal('create')}><Plus size={14} /> New</button>
        </PermissionGuard>
      </div>

      <div className="org-cards-grid">
        {regions.map((r) => (
          <div key={r.id} className="org-card" style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="org-card-top">
              <div className="org-card-icon"><Globe size={18} /></div>
              <div className="org-card-title">
                <h3>{r.name}</h3>
              </div>
              {r.code && <span className="dept-code">{r.code}</span>}
            </div>
            <div className="org-card-details">
              {r.description && <span>{r.description}</span>}
              <span><Home size={13} /> {r._count.regionProperties} properties</span>
              {r.manager && (
                <span><User size={13} /> {r.manager.profile ? `${r.manager.profile.firstName} ${r.manager.profile.lastName}` : 'Manager'}</span>
              )}
            </div>
            <div className="org-card-actions" style={{ marginTop: 'auto' }}>
              <button className="btn btn-sm" onClick={() => setPickerRegionId(r.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Home size={13} /> Properties</button>
              <PermissionGuard permission="company.manage">
                <button className="btn-icon" title="Edit" onClick={() => setShowModal(r.id)}><Pencil size={15} /></button>
                <button className="btn-icon" title="Delete" onClick={async () => {
                  if (!(await confirmDialog(`Delete region "${r.name}"?`, { danger: true, confirmText: 'Delete' }))) return;
                  try { await deleteRegion(r.id).unwrap(); toast.success('Deleted'); }
                  catch { toast.error('Cannot delete'); }
                }}><Trash2 size={15} /></button>
              </PermissionGuard>
            </div>
          </div>
        ))}
      </div>

      {showModal && (
        <OrgFormModal
          title={editingRegion ? `Edit Region: ${editingRegion.name}` : 'Create Region'}
          fields={[
            { key: 'name', label: 'Region Name', required: true },
            { key: 'code', label: 'Code (e.g. SEA)' },
            { key: 'description', label: 'Description' },
            { key: 'managerId', label: 'Manager', type: 'user-select' },
          ]}
          initialValues={editingRegion ? {
            name: editingRegion.name,
            code: editingRegion.code || '',
            description: editingRegion.description || '',
            managerId: editingRegion.manager?.id || '',
          } : undefined}
          onClose={() => setShowModal(null)}
          onSubmit={handleSubmit}
          submitLabel={editingRegion ? 'Save' : 'Create'}
        />
      )}

      {pickerRegionId && (
        <RegionPropertyPicker
          regionId={pickerRegionId}
          onClose={() => setPickerRegionId(null)}
        />
      )}
    </>
  );
}

/* ─── Region Property Picker ───────────────────── */

function RegionPropertyPicker({ regionId, onClose }: { regionId: string; onClose: () => void }) {
  const { data: regionProps, isLoading: loadingRegion } = useGetRegionPropertiesQuery(regionId);
  const { data: allProps, isLoading: loadingAll } = useGetPropertiesQuery({ limit: '200' });
  const [addProp] = useAddRegionPropertyMutation();
  const [removeProp] = useRemoveRegionPropertyMutation();

  const assigned = regionProps?.data ?? [];
  const allProperties = allProps?.data ?? [];
  const assignedIds = new Set(assigned.map(p => p.id));
  const unassigned = allProperties.filter(p => !assignedIds.has(p.id));

  return (
    <div className="modal-overlay">
      <div className="modal-card" style={{ maxWidth: 700 }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Manage Region Properties</h2>
          <button className="btn-icon" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body" style={{ maxHeight: 500, overflow: 'auto' }}>
          {(loadingRegion || loadingAll) ? (
            <TableSkeleton columns={5} rows={5} />
          ) : (
            <>
              <h4>Assigned ({assigned.length})</h4>
              {assigned.length === 0 ? (
                <p className="text-muted text-small">No properties assigned to this region</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
                  {assigned.map(p => (
                    <div key={p.id} className="region-prop-row">
                      <div>
                        <strong>{p.name}</strong>
                        {p.code && <span className="dept-code">{p.code}</span>}
                        <span className="text-muted text-small" style={{ marginLeft: 8 }}>{p.city || ''}</span>
                      </div>
                      <PermissionGuard permission="company.manage">
                        <button className="btn btn-sm btn-danger" onClick={async () => {
                          try { await removeProp({ regionId, propertyId: p.id }).unwrap(); toast.success('Removed'); }
                          catch { toast.error('Failed'); }
                        }}>Remove</button>
                      </PermissionGuard>
                    </div>
                  ))}
                </div>
              )}

              <h4>Available Properties ({unassigned.length})</h4>
              {unassigned.length === 0 ? (
                <p className="text-muted text-small">All properties are assigned to this region</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {unassigned.map(p => (
                    <div key={p.id} className="region-prop-row">
                      <div>
                        <span>{p.name}</span>
                        {p.code && <span className="dept-code">{p.code}</span>}
                        <span className="text-muted text-small" style={{ marginLeft: 8 }}>{p.city || ''}</span>
                      </div>
                      <PermissionGuard permission="company.manage">
                        <button className="btn btn-sm btn-primary" onClick={async () => {
                          try { await addProp({ regionId, propertyId: p.id }).unwrap(); toast.success('Added'); }
                          catch { toast.error('Failed'); }
                        }}>+ Add</button>
                      </PermissionGuard>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Business Units Tab ───────────────────────── */

function BusinessUnitsTab() {
  const { data, isLoading } = useGetBusinessUnitsQuery();
  const { data: branchesData } = useGetBranchesQuery();
  const [createBU] = useCreateBusinessUnitMutation();
  const [updateBU] = useUpdateBusinessUnitMutation();
  const [deleteBU] = useDeleteBusinessUnitMutation();
  const [showModal, setShowModal] = useState<'create' | string | null>(null);
  const confirmDialog = useConfirm();
  const units = data?.data ?? [];

  const editingBU = typeof showModal === 'string' && showModal !== 'create'
    ? units.find(u => u.id === showModal) : null;

  const handleSubmit = async (form: Record<string, string>) => {
    try {
      if (editingBU) {
        await updateBU({ id: editingBU.id, data: form }).unwrap();
        toast.success('Business unit updated');
      } else {
        await createBU(form).unwrap();
        toast.success('Business unit created');
      }
      setShowModal(null);
    } catch { toast.error('Failed'); }
  };

  if (isLoading) return <TableSkeleton columns={5} rows={5} />;

  return (
    <>
      <div className="toolbar">
        <span className="text-secondary">{units.length} business unit(s)</span>
        <PermissionGuard permission="company.manage">
          <button className="btn btn-primary" onClick={() => setShowModal('create')}><Plus size={14} /> New</button>
        </PermissionGuard>
      </div>

      <div className="org-cards-grid">
        {units.map((bu) => (
        <div key={bu.id} className="org-card" style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="org-card-top">
              <div className="org-card-icon"><Briefcase size={18} /></div>
              <div className="org-card-title">
                <h3>{bu.name}</h3>
              </div>
              {bu.code && <span className="dept-code">{bu.code}</span>}
            </div>
            <div className="org-card-details">
              <span><MapPin size={13} /> Branch: {bu.branch?.name || '—'}</span>
              <span><Home size={13} /> {bu._count.properties} properties</span>
              {bu.manager && (
                <span><User size={13} /> {bu.manager.profile ? `${bu.manager.profile.firstName} ${bu.manager.profile.lastName}` : 'Manager'}</span>
              )}
            </div>
            <PermissionGuard permission="company.manage">
              <div className="org-card-actions" style={{ marginTop: 'auto' }}>
                <button className="btn-icon" title="Edit" onClick={() => setShowModal(bu.id)}><Pencil size={15} /></button>
                <button className="btn-icon" title="Delete" onClick={async () => {
                  if (!(await confirmDialog(`Delete "${bu.name}"?`, { danger: true, confirmText: 'Delete' }))) return;
                  try { await deleteBU(bu.id).unwrap(); toast.success('Deleted'); }
                  catch (err: unknown) {
                    const e = err as { data?: { errors?: { message: string }[] } };
                    toast.error(e.data?.errors?.[0]?.message || 'Cannot delete');
                  }
                }}><Trash2 size={15} /></button>
              </div>
            </PermissionGuard>
          </div>
        ))}
      </div>

      {showModal && (
        <OrgFormModal
          title={editingBU ? `Edit: ${editingBU.name}` : 'Create Business Unit'}
          fields={[
            { key: 'name', label: 'Unit Name', required: true },
            { key: 'code', label: 'Code (e.g. BU-FIN)' },
            { key: 'branchId', label: 'Branch', type: 'select', options: branchesData?.data?.map((b) => ({ value: b.id, label: b.name })) ?? [] },
            { key: 'managerId', label: 'Manager', type: 'user-select' },
          ]}
          initialValues={editingBU ? {
            name: editingBU.name,
            code: editingBU.code || '',
            branchId: editingBU.branch?.id || '',
            managerId: editingBU.manager?.id || '',
          } : undefined}
          onClose={() => setShowModal(null)}
          onSubmit={handleSubmit}
          submitLabel={editingBU ? 'Save' : 'Create'}
        />
      )}
    </>
  );
}

/* ─── Features Tab ─────────────────────────────── */

function FeaturesTab() {
  const { data } = useGetCompanyQuery();
  const [updateSettings, { isLoading }] = useUpdateCompanySettingsMutation();
  const userRoles = useAppSelector((s) => s.auth.user?.roles ?? []);
  const userPermissions = useAppSelector((s) => s.auth.user?.permissions ?? []);
  const canSeeAiFeature = isSuperAdminRole(userRoles) || userPermissions.includes('ai-assistant.use');
  const visibleFlags = (
    Object.entries(FEATURE_FLAGS) as Array<[FeatureFlagKey, (typeof FEATURE_FLAGS)[FeatureFlagKey]]>
  ).filter(([key]) => canAccessFeatureFlag(key, userRoles, userPermissions));
  const settings = (data?.data?.settings ?? {}) as Record<string, unknown>;

  const toggle = async (key: string) => {
    // Default is true (enabled) if not explicitly set
    const currentValue = settings[key] === undefined || settings[key] === null ? true : Boolean(settings[key]);
    try {
      await updateSettings({ [key]: !currentValue }).unwrap();
      toast.success(`${!currentValue ? 'Enabled' : 'Disabled'} successfully`);
    } catch (err: any) {
      const msg = err?.data?.errors?.[0]?.message || err?.data?.message || 'Failed to update';
      toast.error(msg);
    }
  };

  return (
    <div
      style={
        canSeeAiFeature
          ? {
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
              gap: 20,
              alignItems: 'start',
              maxWidth: 1120,
            }
          : { maxWidth: 600 }
      }
    >
      <div className="org-detail-card">
        <h3>Feature Flags</h3>
        <p className="text-secondary text-small" style={{ marginBottom: 16 }}>
          Enable or disable modules for your organization. Changes take effect immediately — disabled modules are hidden from the sidebar.
        </p>
        <div className="feature-flags-list">
          {visibleFlags.length === 0 ? (
            <p className="text-muted text-small" style={{ margin: '8px 0' }}>
              No module feature flags are available for your current role permissions.
            </p>
          ) : (
            visibleFlags.map(([key, meta]) => {
              const isOn = settings[key] === undefined || settings[key] === null ? true : Boolean(settings[key]);
              return (
                <div key={key} className="feature-flag-item">
                  <div className="feature-flag-info">
                    <span className="feature-flag-label">{meta.label}</span>
                    <span className="text-muted text-small">{meta.desc}</span>
                  </div>
                  <PermissionGuard permission="company.manage">
                    <button
                      className={`toggle-switch ${isOn ? 'on' : ''}`}
                      onClick={() => toggle(key)}
                      disabled={isLoading}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </PermissionGuard>
                </div>
              );
            })
          )}
        </div>

        <div style={{ marginTop: 24, paddingTop: 16, borderTop: '1px solid var(--border-subtle)' }}>
          <h4>Subscription</h4>
          <div className="org-info-list" style={{ marginTop: 8 }}>
            <InfoRow label="Plan" value={String(settings.subscriptionPlan || 'Free')} badge />
            <InfoRow label="Max Properties" value={String(settings.maxProperties || 'Unlimited')} />
          </div>
        </div>
      </div>

      {canSeeAiFeature && <AiAssistantConfigCard />}
    </div>
  );
}

const FALLBACK_GEMINI_MODELS = [
  { value: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite (Fast & Recommended)' },
  { value: 'gemini-flash-latest', label: 'Gemini Flash (Balanced)' },
  { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
] as const;

function getAiStatusBadge(
  loading: boolean,
  aiConfig?: { isUsable: boolean; enabled: boolean; effectiveSource: 'company' | 'env' | 'none' },
) {
  if (loading || !aiConfig) {
    return { label: 'Loading...', bg: 'rgba(148,163,184,0.16)', color: 'var(--text-secondary)' };
  }
  if (aiConfig.isUsable) {
    const srcLabel = aiConfig.effectiveSource === 'company' ? 'Company Key' : 'Server .env Key';
    return { label: `Active · ${srcLabel}`, bg: 'rgba(16,185,129,0.15)', color: '#10b981' };
  }
  if (aiConfig.enabled) {
    return { label: 'Enabled · Missing API Key', bg: 'rgba(245,158,11,0.16)', color: '#d97706' };
  }
  return { label: 'Disabled', bg: 'rgba(148,163,184,0.16)', color: 'var(--text-secondary)' };
}

function AiAssistantConfigCard() {
  const canManage = usePermission('company.manage');
  const confirm = useConfirm();
  const { data: configRes, isLoading: loadingConfig } = useGetAiConfigQuery();
  const [updateAiConfig, { isLoading: saving }] = useUpdateAiConfigMutation();
  const [testAiConfig, { isLoading: testing }] = useTestAiConfigMutation();

  const aiConfig = configRes?.data;

  const [enabled, setEnabled] = useState(false);
  const [model, setModel] = useState('gemini-flash-lite-latest');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testResult, setTestResult] = useState<TestAiConfigResponse | null>(null);

  useEffect(() => {
    if (!aiConfig) return;
    setEnabled(aiConfig.enabled);
    setModel(aiConfig.model || 'gemini-flash-lite-latest');
  }, [aiConfig]);

  const hasAnyKey = Boolean(aiConfig?.hasDbApiKey || aiConfig?.hasEnvFallback || apiKeyInput.trim());
  const hasUnsavedChanges = Boolean(
    aiConfig && (
      enabled !== aiConfig.enabled
      || model !== aiConfig.model
      || apiKeyInput.trim().length > 0
    ),
  );

  const handleToggleEnabled = async () => {
    if (!canManage || saving) return;
    const nextEnabled = !enabled;
    setEnabled(nextEnabled);
    setTestResult(null);

    // If no unsaved API key/model edits are pending, save toggle immediately like Feature Flags
    if (!apiKeyInput.trim() && (!aiConfig || model === aiConfig.model)) {
      try {
        const res = await updateAiConfig({ enabled: nextEnabled }).unwrap();
        if (nextEnabled && !res.data.isUsable) {
          toast('AI Assistant turned ON — configure a Gemini API key below to show Ask AI in the top bar.', { icon: 'ℹ️' });
        } else {
          toast.success(nextEnabled ? 'AI Assistant enabled' : 'AI Assistant disabled');
        }
      } catch (err: any) {
        setEnabled(!nextEnabled);
        toast.error(err?.data?.errors?.[0]?.message || 'Failed to update AI Assistant status');
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    try {
      const payload: { enabled: boolean; model: string; geminiApiKey?: string } = {
        enabled,
        model,
      };
      if (apiKeyInput.trim()) {
        payload.geminiApiKey = apiKeyInput.trim();
      }
      const res = await updateAiConfig(payload).unwrap();
      setApiKeyInput('');
      setShowKey(false);
      if (res.data.isUsable) {
        toast.success('AI Assistant settings saved and active');
      } else if (res.data.enabled && !res.data.isUsable) {
        toast('Settings saved. Add a Gemini API key to activate Ask AI in the top bar.', { icon: '⚠️' });
      } else {
        toast.success('AI Assistant settings saved (currently OFF)');
      }
    } catch (err: any) {
      toast.error(err?.data?.errors?.[0]?.message || 'Failed to save AI settings');
    }
  };

  const handleClearKey = async () => {
    if (!canManage || !aiConfig?.hasDbApiKey) return;
    const ok = await confirm({
      title: 'Remove Saved Gemini API Key',
      message: aiConfig.hasEnvFallback
        ? 'Remove the company-specific Gemini API key? The system will fall back to the server environment key if available.'
        : 'Remove the saved Gemini API key? Ask AI will be hidden from the top bar until a new key is configured.',
      variant: 'danger',
      confirmLabel: 'Remove Key',
    });
    if (!ok) return;
    try {
      await updateAiConfig({ clearApiKey: true }).unwrap();
      setApiKeyInput('');
      setTestResult(null);
      toast.success('Saved Gemini API key removed');
    } catch (err: any) {
      toast.error(err?.data?.errors?.[0]?.message || 'Failed to remove API key');
    }
  };

  const handleTestConnection = async () => {
    if (!canManage) return;
    setTestResult(null);
    try {
      const res = await testAiConfig({
        geminiApiKey: apiKeyInput.trim() || undefined,
        model,
      }).unwrap();
      setTestResult(res.data);
      if (res.data.ok) {
        toast.success(`Gemini connected (${res.data.latencyMs}ms)`);
      } else {
        toast.error(res.data.message);
      }
    } catch (err: any) {
      const msg = err?.data?.errors?.[0]?.message || 'Failed to test Gemini connection';
      setTestResult({ ok: false, model, latencyMs: 0, source: 'none', message: msg });
      toast.error(msg);
    }
  };

  const statusBadge = getAiStatusBadge(loadingConfig, aiConfig);
  const modelOptions = aiConfig?.availableModels?.length ? aiConfig.availableModels : FALLBACK_GEMINI_MODELS;

  return (
    <div className="org-detail-card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={18} style={{ color: 'var(--accent)' }} />
          <h3 style={{ margin: 0 }}>AI Assistant (Gemini AI)</h3>
        </div>
        <span
          style={{
            fontSize: '0.75rem',
            fontWeight: 600,
            padding: '4px 10px',
            borderRadius: 999,
            background: statusBadge.bg,
            color: statusBadge.color,
            whiteSpace: 'nowrap',
          }}
        >
          {statusBadge.label}
        </span>
      </div>

      <p className="text-secondary text-small" style={{ marginBottom: 16 }}>
        Configure the in-app <strong>Ask AI</strong> assistant for your organization. By default it is turned off — it appears in the top bar only when enabled <strong>and</strong> a valid Gemini API key is configured.
      </p>

      <div className="feature-flag-item" style={{ marginBottom: 18 }}>
        <div className="feature-flag-info">
          <span className="feature-flag-label">Enable AI Assistant</span>
          <span className="text-muted text-small">
            Turn on for this organization. Control which roles see <strong>Ask AI</strong> under <strong>Roles &amp; Permissions → Organization → AI Assistant</strong>.
          </span>
        </div>
        <PermissionGuard permission="company.manage">
          <button
            type="button"
            className={`toggle-switch ${enabled ? 'on' : ''}`}
            onClick={handleToggleEnabled}
            disabled={saving || loadingConfig}
          >
            <span className="toggle-knob" />
          </button>
        </PermissionGuard>
      </div>

      <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <KeyRound size={14} />
              Gemini API Key
            </span>
            {canManage && aiConfig?.hasDbApiKey && (
              <button
                type="button"
                onClick={handleClearKey}
                disabled={saving}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#ef4444',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                Remove Saved Key
              </button>
            )}
          </label>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <input
              type={showKey ? 'text' : 'password'}
              className="input-full"
              style={{ paddingRight: 38 }}
              placeholder={
                aiConfig?.hasDbApiKey
                  ? `Saved (${aiConfig.maskedDbApiKey}) — enter new key to replace`
                  : aiConfig?.hasEnvFallback
                    ? `Using server .env fallback (${aiConfig.maskedEnvApiKey}) — enter key to override`
                    : 'Enter Gemini API key (e.g. AIza... or AQ...)'
              }
              value={apiKeyInput}
              onChange={(e) => {
                setApiKeyInput(e.target.value);
                setTestResult(null);
              }}
              disabled={!canManage || saving}
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              title={showKey ? 'Hide key' : 'Show key'}
              style={{
                position: 'absolute',
                right: 8,
                background: 'none',
                border: 'none',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                padding: 4,
              }}
            >
              {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <div className="text-muted text-small" style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={13} style={{ flexShrink: 0, color: '#10b981' }} />
            <span>
              {aiConfig?.hasDbApiKey
                ? `Encrypted with AES-256-GCM in database (${aiConfig.maskedDbApiKey}). Priority over server .env.`
                : aiConfig?.hasEnvFallback
                  ? `No company key saved — server .env fallback is available (${aiConfig.maskedEnvApiKey}).`
                  : 'Stored with AES-256-GCM encryption. Never exposed back to browsers.'}
            </span>
          </div>
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label>Gemini Model</label>
          <select
            className="input-full"
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setTestResult(null);
            }}
            disabled={!canManage || saving}
          >
            {modelOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {testResult && (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 8,
              fontSize: '0.82rem',
              background: testResult.ok ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)',
              border: `1px solid ${testResult.ok ? 'rgba(16,185,129,0.35)' : 'rgba(239,68,68,0.35)'}`,
              color: testResult.ok ? '#059669' : '#dc2626',
            }}
          >
            {testResult.ok ? (
              <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            ) : (
              <XCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            )}
            <div>
              <div style={{ fontWeight: 600 }}>
                {testResult.ok
                  ? `Connection Successful (${testResult.latencyMs} ms)`
                  : 'Connection Failed'}
              </div>
              <div style={{ opacity: 0.9 }}>{testResult.message}</div>
            </div>
          </div>
        )}

        <PermissionGuard permission="company.manage">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 4, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              onClick={handleTestConnection}
              disabled={testing || saving || !hasAnyKey}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              {testing ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}
              {testing ? 'Testing...' : 'Test Connection'}
            </button>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={saving || loadingConfig || (!hasUnsavedChanges && Boolean(aiConfig))}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              {saving && <Loader2 size={14} className="spin" />}
              {saving ? 'Saving...' : 'Save AI Settings'}
            </button>
          </div>
        </PermissionGuard>
      </form>
    </div>
  );
}

/* ─── Shared Components ────────────────────────── */

function InfoRow({ label, value, badge }: { label: string; value: string | null; badge?: boolean }) {
  return (
    <div className="org-info-row">
      <span className="org-info-label">{label}</span>
      {badge ? (
        <span className="role-chip">{value || '—'}</span>
      ) : (
        <span className="org-info-value">{value || '—'}</span>
      )}
    </div>
  );
}

interface FieldDef {
  key: string; label: string; required?: boolean;
  type?: 'text' | 'select' | 'user-select'; maxLength?: number;
  options?: { value: string; label: string }[];
}

function OrgFormModal({ title, fields, onClose, onSubmit, initialValues, submitLabel }: {
  title: string; fields: FieldDef[];
  onClose: () => void; onSubmit: (form: Record<string, string>) => void;
  initialValues?: Record<string, string>;
  submitLabel?: string;
}) {
  const [form, setForm] = useState<Record<string, string>>(
    initialValues || Object.fromEntries(fields.map((f) => [f.key, '']))
  );
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  // Load users for user-select fields
  const hasUserSelect = fields.some(f => f.type === 'user-select');
  const { data: usersData } = useGetUsersQuery({}, { skip: !hasUserSelect });
  const users = usersData?.data ?? [];

  return (
    <div className="modal-overlay">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="btn-icon" onClick={onClose}>✕</button>
        </div>
        <form
          className="modal-body"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setHasAttemptedSubmit(true);
            const hasMissingRequired = fields.some((f) => f.required && !(form[f.key] || '').trim());
            if (hasMissingRequired) return;
            // Empty fields are omitted entirely so Prisma uses column defaults.
            // Sending null breaks non-nullable columns (e.g. country String @default("US"))
            // and UUID/FK columns (e.g. managerId) that expect a valid UUID or nothing.
            const sanitized = Object.fromEntries(
              Object.entries(form)
                .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])
                .filter(([, v]) => v !== '' && v !== null && v !== undefined)
            );
            onSubmit(sanitized as Record<string, string>);
          }}
        >
          {fields.map((f) => {
            const fieldError = hasAttemptedSubmit && f.required && !(form[f.key] || '').trim()
              ? `${f.label} is required`
              : '';
            return (
              <div className="form-group" key={f.key}>
                <label>{f.label} {f.required && '*'}</label>
                {f.type === 'select' ? (
                  <select
                    className={`input-full${fieldError ? ' input-error' : ''}`}
                    value={form[f.key]}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  >
                    <option value="">— Select —</option>
                    {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                ) : f.type === 'user-select' ? (
                  <select
                    className={`input-full${fieldError ? ' input-error' : ''}`}
                    value={form[f.key]}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  >
                    <option value="">— No Manager —</option>
                    {users.map((u: any) => (
                      <option key={u.id as string} value={u.id as string}>
                        {String(u.fullName || u.email || '')}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={`input-full${fieldError ? ' input-error' : ''}`}
                    maxLength={f.maxLength}
                    value={form[f.key]}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  />
                )}
                {fieldError && <span className="field-error-text">{fieldError}</span>}
              </div>
            );
          })}
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary">{submitLabel || 'Create'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
