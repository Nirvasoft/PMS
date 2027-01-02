import { useState, useRef, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  useGetTenantQuery, useUpdateTenantMutation, useBlacklistTenantMutation, useDeleteTenantMutation,
  useWhitelistTenantMutation, useGetBlacklistHistoryQuery,
  useGetEmergencyContactsQuery, useAddEmergencyContactMutation,
  useUpdateEmergencyContactMutation, useDeleteEmergencyContactMutation,
  useGetTenantNotesQuery,
  useAddTenantNoteMutation, useUpdateTenantNoteMutation,
  useDeleteTenantNoteMutation, useGetTenantKycQuery, useUploadAvatarMutation,
  useReviewKycDocumentMutation, useSubmitKycDocumentMutation, useGetLeaseHistoryQuery,
  useGetTenantPortalAccessQuery, useEnableTenantPortalAccessMutation, useDisableTenantPortalAccessMutation,
  type TenantNote, type EmergencyContact, type KycDocumentItem, type LeaseHistoryItem,
  type EnableTenantPortalAccessResult,
} from '../../../store/api/tenantsApi';
import { useGetCurrencyRatesQuery } from '../../../store/api/billingApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import {
  User,
  Building2,
  Shield,
  ShieldOff,
  Phone,
  Mail,
  Plus,
  Trash2,
  Pin,
  PinOff,
  CheckCircle,
  XCircle,
  Clock,
  AlertCircle,
  FileText,
  Edit2,
  X,
  FolderOpen,
  Upload,
  Download,
  Camera,
  Pencil,
  CalendarClock,
  Globe,
  Copy,
  KeyRound,
} from 'lucide-react';
import { useGetDocumentsQuery, useUploadDocumentMutation, useDeleteDocumentMutation, type DocumentItem } from '../../../store/api/documentsApi';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import {
  formatFullAmount as formatRentDetail,
  formatCompactAmount as formatCompactRent,
} from '../../../utils/formatCurrency';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import toast from 'react-hot-toast';
import './TenantDetailPage.css';

type Tab = 'profile' | 'kyc' | 'leases' | 'documents' | 'notes';

const KYC_COLORS: Record<string, string> = {
  pending: '#95a5a6', in_review: '#f39c12', verified: '#2ecc71', rejected: '#e74c3c', expired: '#9b59b6',
};

export default function TenantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('profile');
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const saveProfileRef = useRef<(() => Promise<void>) | null>(null);

  const { data, isLoading } = useGetTenantQuery(id!);
  const [uploadAvatar] = useUploadAvatarMutation();
  const [deleteTenant, { isLoading: deleting }] = useDeleteTenantMutation();
  const confirmDialog = useConfirm();
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const canEditAvatar = usePermission('tenants.update');
  const { data: portalStatusRes } = useGetTenantPortalAccessQuery(id!, { skip: !id });
  const portalEnabled = Boolean(portalStatusRes?.data?.enabled);

  const tenant = data?.data;

  const handleClose = () => navigate('/admin/tenants');

  const handleDeleteTenant = async () => {
    if (!tenant || !id) return;
    if (!(await confirmDialog(`Delete tenant "${tenant.displayName}"? This cannot be undone.`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteTenant(id).unwrap();
      toast.success('Tenant deleted');
      navigate('/admin/tenants');
    } catch {
      toast.error('Cannot delete — tenant may have active leases');
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !id) return;
    try {
      await uploadAvatar({ id, file }).unwrap();
      toast.success('Avatar updated successfully');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to upload avatar');
    }
  };

  if (isLoading) return <div className="td-loading"><div className="td-spinner" /></div>;
  if (!tenant) return (
    <div className="td-not-found">
      <AlertCircle size={48} />
      <h3>Tenant not found</h3>
      <button onClick={() => navigate('/admin/tenants')}>Back to Tenants</button>
    </div>
  );

  const kycColor = KYC_COLORS[tenant.kycStatus] || '#95a5a6';
  const isCompanyTenant = tenant.tenantType === 'company' || tenant.tenantType === 'corporate';
  const heroName = (isCompanyTenant ? tenant.companyName : tenant.lastName) || tenant.displayName;
  const heroCode = tenant.code || (!isCompanyTenant ? tenant.firstName : null);
  const heroInitials = heroName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('') || '?';

  return (
    <div className="tenant-detail-page">
      {/* Top Action Bar — Title left + Action Bar right (matching Lease / Property / User Detail) */}
      <div className="page-header td-top-bar">
        <div className="page-title-row">
          <h1>Tenant Detail</h1>
        </div>
        {/* V7-style action bar: Edit/Save · Blacklist/Whitelist · Delete · Close */}
        <div className="pms-action-bar td-action-bar">
          {editingProfile ? (
            <>
              <button
                type="button"
                className="pms-act-btn pms-act-btn--outline"
                onClick={() => setEditingProfile(false)}
                disabled={savingProfile}
              >
                Cancel
              </button>
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => saveProfileRef.current?.()}
                disabled={savingProfile}
              >
                {savingProfile ? 'Saving…' : 'Save'}
              </button>
            </>
          ) : (
            <>
              <PermissionGuard permission="tenants.delete">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--danger"
                  onClick={handleDeleteTenant}
                  disabled={deleting}
                >
                  {deleting ? 'Deleting…' : 'Delete'}
                </button>
              </PermissionGuard>
              {tenant.isBlacklisted
                ? <WhitelistButton tenantId={id!} />
                : <BlacklistButton tenantId={id!} />
              }
              <PermissionGuard permission="tenants.update">
                <PortalAccessButton tenantId={id!} tenantEmail={tenant.email || tenant.contactPersonEmail || ''} />
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--accent-soft"
                  onClick={() => { setTab('profile'); setEditingProfile(true); }}
                >
                  Edit
                </button>
              </PermissionGuard>
            </>
          )}
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={handleClose}>
            Close
          </button>
        </div>
      </div>

      {/* Unified Standard Frame: Header + KYC Strip + Tabs + Content */}
      <section className="td-body td-unified">
        <div className="td-unified-header">
          {/* Header */}
          <div className="td-header">
            <div className="td-hero">
              <div
                className="td-avatar-wrapper"
                onClick={() => canEditAvatar && avatarInputRef.current?.click()}
                title={canEditAvatar ? undefined : 'Permission required'}
                style={canEditAvatar ? undefined : { cursor: 'not-allowed' }}
              >
                <div className={`td-avatar${tenant.isBlacklisted ? ' is-blacklisted' : ''}`}>
                  {tenant.avatarUrl ? <img src={tenant.avatarUrl} alt="" /> : heroInitials}
                </div>
                {canEditAvatar && (
                  <div className="td-avatar-overlay">
                    <Camera size={20} />
                  </div>
                )}
                {canEditAvatar && (
                  <input type="file" ref={avatarInputRef} style={{ display: 'none' }} accept="image/*" onChange={handleAvatarUpload} />
                )}
              </div>
              <div className="td-info">
                <h2 className="td-name" title={heroName}>{heroName}</h2>
                <div className="td-meta">
                  {heroCode && <span className="td-code" title="Tenant Code">{heroCode}</span>}
                  <span className={`type-badge ${isCompanyTenant ? 'company' : 'individual'}`}>
                    {isCompanyTenant ? <Building2 size={11} /> : <User size={11} />}
                    {isCompanyTenant ? 'company' : 'individual'}
                  </span>
                  <span className="kyc-badge" style={{ color: kycColor, background: kycColor + '18', borderColor: kycColor + '40' }}>
                    {tenant.kycStatus.replace(/_/g, ' ')}
                  </span>
                  {portalEnabled && (
                    <span
                      className="kyc-badge"
                      title="Tenant Portal login is enabled"
                      style={{
                        color: '#10b981',
                        background: 'rgba(16, 185, 129, 0.14)',
                        borderColor: 'rgba(16, 185, 129, 0.38)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                      }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: '#10b981',
                          boxShadow: '0 0 6px rgba(16, 185, 129, 0.85)',
                          display: 'inline-block',
                        }}
                      />
                      Portal Active
                    </span>
                  )}
                  {tenant.isBlacklisted && (
                    <span className="bl-badge"><ShieldOff size={10} /> Blacklisted</span>
                  )}
                  {tenant.source && <span className="source-badge">{tenant.source.replace(/_/g, ' ')}</span>}
                  {tenant.kycExpiryDate && (() => {
                    const days = Math.ceil((new Date(tenant.kycExpiryDate).getTime() - Date.now()) / 86400000);
                    const isExpiringSoon = days >= 0 && days <= 30;
                    const isExpired = days < 0;
                    return (
                      <span className={`kyc-expiry-badge ${isExpired ? 'expired' : isExpiringSoon ? 'warning' : ''}`}>
                        <CalendarClock size={10} />
                        {isExpired ? 'KYC Expired' : `KYC expires ${new Date(tenant.kycExpiryDate).toLocaleDateString()}`}
                      </span>
                    );
                  })()}
                </div>
                {tenant.email && (
                  <div className="td-contacts">
                    <span><Mail size={12} />{tenant.email}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* KYC progress strip */}
          <KycProgressStrip summary={tenant.kycSummary} />
        </div>

        {/* Tabs */}
      <div className="td-tabs">
        {(['profile', 'kyc', 'leases', 'documents', 'notes'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => { setTab(t); if (t !== 'profile') setEditingProfile(false); }}>
            {t === 'profile' ? <User size={13} /> : t === 'kyc' ? <Shield size={13} /> : t === 'leases' ? <FileText size={13} /> : t === 'documents' ? <FolderOpen size={13} /> : <Edit2 size={13} />}
            {t.charAt(0).toUpperCase() + t.slice(1)}
            {t === 'notes' && tenant._count.tenantNotes > 0 && (
              <span className="tab-count">{tenant._count.tenantNotes}</span>
            )}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div className="td-content">
        {tab === 'profile' && (
          <ProfileTab
            tenant={tenant}
            tenantId={id!}
            editing={editingProfile}
            onEditingChange={setEditingProfile}
            onSavingChange={setSavingProfile}
            saveRef={saveProfileRef}
          />
        )}
        {tab === 'kyc'     && <KycTab tenantId={id!} />}
        {tab === 'leases'  && <LeasesTab tenantId={id!} />}
        {tab === 'documents' && <DocumentsTab tenantId={id!} />}
        {tab === 'notes'   && <NotesTab tenantId={id!} />}
      </div>
      </section>
    </div>
  );
}

// ── KYC Progress Strip ────────────────────────
function KycProgressStrip({ summary }: { summary: { status: string; submitted: number; approved: number; pending: number; rejected: number } }) {
  return (
    <div className="kyc-strip">
      <div className="kyc-stat approved"><CheckCircle size={13} />{summary.approved} Approved</div>
      <div className="kyc-stat pending"><Clock size={13} />{summary.pending} Pending</div>
      <div className="kyc-stat rejected"><XCircle size={13} />{summary.rejected} Rejected</div>
      <div className="kyc-stat total">{summary.submitted} / {summary.approved + summary.pending + summary.rejected} Submitted</div>
    </div>
  );
}

// ── Blacklist/Whitelist buttons ────────────────
function BlacklistButton({ tenantId }: { tenantId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState<'company' | 'property'>('company');
  const [notes, setNotes] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [blacklist, { isLoading }] = useBlacklistTenantMutation();

  const closeModal = () => {
    setOpen(false);
    setAttempted(false);
  };

  const handleSubmit = async () => {
    setAttempted(true);
    if (!reason.trim()) return;
    try {
      await blacklist({ id: tenantId, reason: reason.trim(), scope, notes: notes.trim() || undefined }).unwrap();
      toast.success('Tenant blacklisted');
      setOpen(false); setReason(''); setNotes(''); setAttempted(false);
    } catch { toast.error('Failed to blacklist tenant'); }
  };

  return (
    <>
      <PermissionGuard permission="tenants.blacklist">
        <button type="button" className="pms-act-btn pms-act-btn--warning" onClick={() => setOpen(true)}>Blacklist</button>
      </PermissionGuard>
      {open && (
        <div className="modal-overlay td-modal-overlay" onClick={closeModal}>
          <div className="td-modal-box" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="td-bl-title">
            <div className="td-modal-header">
              <div className="td-modal-title-group">
                <div className="td-modal-icon is-danger"><ShieldOff size={18} /></div>
                <div>
                  <h3 id="td-bl-title">Blacklist Tenant</h3>
                  <p>Restrict this tenant from future leases and bookings</p>
                </div>
              </div>
              <button type="button" className="td-modal-close" onClick={closeModal} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="td-modal-body">
              <div className="td-modal-field">
                <label>Reason <span className="req-star">*</span></label>
                <textarea
                  rows={3}
                  className={attempted && !reason.trim() ? 'input-error' : ''}
                  placeholder="Enter reason for blacklisting…"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  autoFocus
                />
                {attempted && !reason.trim() && (
                  <span className="td-modal-error">Reason is required</span>
                )}
              </div>

              <div className="td-modal-field">
                <label>Scope</label>
                <div className="scope-toggle">
                  <button type="button" className={scope === 'company' ? 'active' : ''} onClick={() => setScope('company')}>
                    Company-wide
                  </button>
                  <button type="button" className={scope === 'property' ? 'active' : ''} onClick={() => setScope('property')}>
                    Property only
                  </button>
                </div>
              </div>

              <div className="td-modal-field">
                <label>Internal Notes <span className="opt-tag">(optional)</span></label>
                <textarea
                  rows={2}
                  placeholder="Additional notes for internal reference…"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>
            <div className="td-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeModal} disabled={isLoading}>
                Cancel
              </button>
              <button type="button" className="pms-act-btn td-btn-danger-solid" onClick={handleSubmit} disabled={isLoading}>
                {isLoading ? 'Processing…' : 'Confirm Blacklist'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function WhitelistButton({ tenantId }: { tenantId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [whitelist, { isLoading }] = useWhitelistTenantMutation();

  const closeModal = () => {
    setOpen(false);
    setAttempted(false);
  };

  const handleSubmit = async () => {
    setAttempted(true);
    if (!reason.trim()) return;
    try {
      await whitelist({ id: tenantId, reason: reason.trim() }).unwrap();
      toast.success('Tenant whitelisted');
      setOpen(false); setReason(''); setAttempted(false);
    } catch { toast.error('Failed to whitelist tenant'); }
  };

  return (
    <>
      <PermissionGuard permission="tenants.blacklist">
        <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => setOpen(true)}>Whitelist</button>
      </PermissionGuard>
      {open && (
        <div className="modal-overlay td-modal-overlay" onClick={closeModal}>
          <div className="td-modal-box" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="td-wl-title">
            <div className="td-modal-header">
              <div className="td-modal-title-group">
                <div className="td-modal-icon is-success"><Shield size={18} /></div>
                <div>
                  <h3 id="td-wl-title">Remove from Blacklist</h3>
                  <p>Restore this tenant to active standing</p>
                </div>
              </div>
              <button type="button" className="td-modal-close" onClick={closeModal} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="td-modal-body">
              <div className="td-modal-field">
                <label>Reason <span className="req-star">*</span></label>
                <textarea
                  rows={3}
                  className={attempted && !reason.trim() ? 'input-error' : ''}
                  placeholder="Enter reason for removing from blacklist…"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  autoFocus
                />
                {attempted && !reason.trim() && (
                  <span className="td-modal-error">Reason is required</span>
                )}
              </div>
            </div>
            <div className="td-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeModal} disabled={isLoading}>
                Cancel
              </button>
              <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit} disabled={isLoading}>
                {isLoading ? 'Processing…' : 'Confirm Whitelist'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Tenant Portal Access Button & Modal ──────
function PortalAccessButton({ tenantId, tenantEmail }: { tenantId: string; tenantEmail: string }) {
  const confirmDialog = useConfirm();
  const [open, setOpen] = useState(false);
  const { data: statusRes, isFetching } = useGetTenantPortalAccessQuery(tenantId);
  const [enablePortal, { isLoading: enabling }] = useEnableTenantPortalAccessMutation();
  const [disablePortal, { isLoading: disabling }] = useDisableTenantPortalAccessMutation();

  const status = statusRes?.data;
  const [email, setEmail] = useState(tenantEmail);
  const [password, setPassword] = useState('');
  const [issuedResult, setIssuedResult] = useState<EnableTenantPortalAccessResult | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (open && status?.email) {
      setEmail(status.email);
    } else if (open && !email && tenantEmail) {
      setEmail(tenantEmail);
    }
  }, [open, status?.email, tenantEmail]);

  const closeModal = () => {
    setOpen(false);
    setPassword('');
    setSubmitted(false);
    setIssuedResult(null);
  };

  const handleEnable = async () => {
    setSubmitted(true);
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) return;
    if (password.trim() && password.trim().length < 8) return;
    try {
      const res = await enablePortal({
        tenantId,
        email: trimmedEmail,
        password: password.trim() || undefined,
      }).unwrap();
      setIssuedResult(res.data);
      setPassword('');
      toast.success(status?.enabled ? 'Tenant Portal access updated' : 'Tenant Portal access enabled');
    } catch (err: unknown) {
      const e = err as { data?: { errors?: Array<{ message: string }>; message?: string } };
      toast.error(e?.data?.errors?.[0]?.message || e?.data?.message || 'Failed to enable portal access');
    }
  };

  const handleDisable = async () => {
    if (
      !(await confirmDialog('Disable Tenant Portal access for this tenant? They will no longer be able to view portal data.', {
        confirmText: 'Disable',
      }))
    ) {
      return;
    }
    try {
      await disablePortal(tenantId).unwrap();
      setIssuedResult(null);
      toast.success('Tenant Portal access disabled');
    } catch {
      toast.error('Failed to disable portal access');
    }
  };

  const buildPortalInstallUrl = (code?: string | null, loginEmail?: string | null) => {
    const qs = new URLSearchParams();
    if (code?.trim()) qs.set('code', code.trim().toUpperCase());
    if (loginEmail?.trim()) qs.set('email', loginEmail.trim().toLowerCase());
    const str = qs.toString();
    return `${window.location.origin}/portal/install${str ? `?${str}` : ''}`;
  };

  const activeInstallUrl =
    status?.enabled || issuedResult
      ? buildPortalInstallUrl(
          issuedResult?.companyCode || status?.companyCode,
          issuedResult?.email || status?.email || email,
        )
      : '';

  const copyInstallLink = () => {
    if (!activeInstallUrl) return;
    navigator.clipboard.writeText(activeInstallUrl);
    toast.success('App install link copied');
  };

  const copyCredentials = () => {
    if (!issuedResult) return;
    const installUrl = buildPortalInstallUrl(issuedResult.companyCode, issuedResult.email);
    const lines = [
      `Install Tenant Portal App: ${installUrl}`,
      `Company Code: ${issuedResult.companyCode}`,
      `Email: ${issuedResult.email}`,
      ...(issuedResult.temporaryPassword ? [`Password: ${issuedResult.temporaryPassword}`] : []),
    ];
    navigator.clipboard.writeText(lines.join('\n'));
    toast.success('Portal install link & login details copied');
  };

  return (
    <>
      <button
        type="button"
        className={`pms-act-btn ${status?.enabled ? 'pms-act-btn--accent-soft' : 'pms-act-btn--outline'}`}
        onClick={() => setOpen(true)}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
      >
        {status?.enabled ? (
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: '#10b981',
              boxShadow: '0 0 6px rgba(16, 185, 129, 0.85)',
              display: 'inline-block',
            }}
          />
        ) : (
          <Globe size={14} />
        )}
        <span>{status?.enabled ? 'Portal Active' : 'Portal Access'}</span>
      </button>

      {open && (
        <div className="modal-overlay td-modal-overlay" onClick={closeModal}>
          <div
            className="td-modal-box"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="td-portal-title"
            style={{
              maxWidth: 480,
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div className="td-modal-header" style={{ flexShrink: 0 }}>
              <div className="td-modal-title-group">
                <div className="td-modal-icon is-success"><KeyRound size={18} /></div>
                <div>
                  <h3 id="td-portal-title">Tenant Portal Access</h3>
                  <p>
                    {status?.enabled
                      ? 'Portal login is active for this tenant'
                      : 'Create or link a Tenant Portal login account'}
                  </p>
                </div>
              </div>
              <button type="button" className="td-modal-close" onClick={closeModal} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <div className="td-modal-body" style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>
              {isFetching && !status ? (
                <div className="td-modal-hint" style={{ padding: '14px 0', textAlign: 'center' }}>
                  Loading portal status…
                </div>
              ) : (
                <>
                  {status && !status.hasEligibleLease && (
                    <div className="td-portal-warning">
                      <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>
                        This tenant needs an active lease &amp; unit before Tenant Portal access can be enabled.
                      </span>
                    </div>
                  )}

                  {status?.unitNumber && (
                    <div className="td-portal-summary">
                      <div className="td-portal-summary-left">
                        <div className="td-portal-summary-icon">
                          <Building2 size={16} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="td-portal-summary-title">
                            {status.propertyName || 'Property'} · Unit {status.unitNumber}
                          </div>
                          <div className="td-portal-summary-sub">
                            {status.leaseNumber ? `Lease ${status.leaseNumber}` : 'Active Unit'}
                            {status.companyCode ? ` · Code: ${status.companyCode}` : ''}
                          </div>
                        </div>
                      </div>
                      <span className={`status-badge ${status.enabled ? 'active' : 'inactive'}`}>
                        {status.enabled ? 'Enabled' : 'Not Enabled'}
                      </span>
                    </div>
                  )}

                  {activeInstallUrl && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 14,
                        padding: '12px 14px',
                        borderRadius: 12,
                        background: 'rgba(16, 185, 129, 0.06)',
                        border: '1px solid rgba(16, 185, 129, 0.24)',
                        marginBottom: 14,
                      }}
                    >
                      <div
                        style={{
                          width: 82,
                          height: 82,
                          borderRadius: 10,
                          background: '#ffffff',
                          padding: 5,
                          flexShrink: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <img
                          src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=4&data=${encodeURIComponent(activeInstallUrl)}`}
                          alt="Tenant Portal App Install QR"
                          style={{ width: '100%', height: '100%', display: 'block', borderRadius: 6 }}
                        />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '0.84rem', fontWeight: 700, marginBottom: 3 }}>
                          Direct App Install QR &amp; Link
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 8, lineHeight: 1.4 }}>
                          Tenant scans QR or opens link → sees only the Install App screen with Code &amp; Email auto-filled.
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--accent-soft"
                            onClick={copyInstallLink}
                            style={{ height: 28, padding: '0 10px', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                          >
                            <Copy size={12} /> Copy Install Link
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {issuedResult && (
                    <div className="td-portal-creds">
                      <div className="td-portal-creds-head">
                        <span className="td-portal-creds-title">
                          <CheckCircle size={15} /> Portal Login Ready
                        </span>
                        <button
                          type="button"
                          className="pms-act-btn pms-act-btn--outline"
                          onClick={copyCredentials}
                          style={{ height: 28, padding: '0 10px', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                        >
                          <Copy size={12} /> Copy Credentials
                        </button>
                      </div>
                      <div className="td-portal-creds-grid">
                        <span className="td-portal-creds-label">Login URL</span>
                        <span className="td-portal-creds-val">{window.location.origin}/login</span>

                        <span className="td-portal-creds-label">Company Code</span>
                        <span className="td-portal-creds-val">
                          <span className="td-portal-code">{issuedResult.companyCode}</span>
                        </span>

                        <span className="td-portal-creds-label">Email</span>
                        <span className="td-portal-creds-val">{issuedResult.email}</span>

                        <span className="td-portal-creds-label">Password</span>
                        <span className="td-portal-creds-val">
                          {issuedResult.temporaryPassword ? (
                            <span className="td-portal-code">{issuedResult.temporaryPassword}</span>
                          ) : (
                            <span className="td-modal-hint">Existing account password unchanged</span>
                          )}
                        </span>
                      </div>
                    </div>
                  )}

                  {(() => {
                    const isEmailLocked = Boolean(tenantEmail?.trim() || status?.email);
                    return (
                      <div className="td-modal-field">
                        <label>
                          Portal Login Email <span className="req-star">*</span>
                        </label>
                        <input
                          type="email"
                          className={submitted && (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) ? 'input-error' : ''}
                          placeholder="tenant@example.com"
                          value={email}
                          disabled={isEmailLocked}
                          style={isEmailLocked ? { opacity: 0.72, cursor: 'not-allowed' } : undefined}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                        <span className="td-modal-hint">
                          {isEmailLocked
                            ? 'Synced from tenant contact details.'
                            : 'No email in Contact Details yet — this email will also be saved to Contact Details.'}
                        </span>
                        {submitted && (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) && (
                          <span className="td-modal-error">Please enter a valid email address</span>
                        )}
                      </div>
                    );
                  })()}

                  <div className="td-modal-field">
                    <label>
                      {status?.enabled ? (
                        <>Reset Password <span className="opt-tag">(optional)</span></>
                      ) : (
                        <>Password <span className="opt-tag">(optional)</span></>
                      )}
                    </label>
                    <input
                      type="text"
                      className={submitted && password.trim() && password.trim().length < 8 ? 'input-error' : ''}
                      placeholder="Min 8 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    {submitted && password.trim() && password.trim().length < 8 ? (
                      <span className="td-modal-error">Password must be at least 8 characters</span>
                    ) : (
                      <span className="td-modal-hint">
                        {status?.enabled
                          ? 'Leave empty to keep the current password.'
                          : 'Leave empty to automatically generate a strong password.'}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className={`td-modal-footer${status?.enabled ? ' is-split' : ''}`}>
              {status?.enabled && (
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--danger"
                  onClick={handleDisable}
                  disabled={disabling || enabling}
                >
                  {disabling ? 'Disabling…' : 'Disable Access'}
                </button>
              )}
              <div className="td-modal-footer-right">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={closeModal}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  onClick={handleEnable}
                  disabled={enabling || disabling || (status ? !status.hasEligibleLease : false)}
                >
                  {enabling
                    ? 'Saving…'
                    : status?.enabled
                      ? 'Update Portal Access'
                      : 'Enable Portal Access'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Profile Tab ───────────────────────────────
function ProfileTab({
  tenant,
  tenantId,
  editing,
  onEditingChange,
  onSavingChange,
  saveRef,
}: {
  tenant: any;
  tenantId: string;
  editing: boolean;
  onEditingChange: (v: boolean) => void;
  onSavingChange: (v: boolean) => void;
  saveRef: React.MutableRefObject<(() => Promise<void>) | null>;
}) {
  const { data: historyData } = useGetBlacklistHistoryQuery(tenantId);
  const history = historyData?.data || [];
  const [updateTenant, { isLoading: saving }] = useUpdateTenantMutation();
  const activePropertyId = useSelectedPropertyId();
  const { data: currencyRatesData } = useGetCurrencyRatesQuery({ propertyId: activePropertyId });
  const currencyOptions = currencyRatesData?.data || [];
  const [form, setForm] = useState<Record<string, string>>({}); // populated when entering edit mode
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);

  useEffect(() => {
    onSavingChange(saving);
  }, [saving, onSavingChange]);

  useEffect(() => {
    if (!editing) return;
    const f: Record<string, string> = {};
    if (tenant.tenantType === 'individual') {
      f.firstName = tenant.firstName || ''; f.lastName = tenant.lastName || '';
      f.fatherName = tenant.fatherName || ''; f.fatherNrc = tenant.fatherNrc || '';
      f.dateOfBirth = (tenant.dateOfBirth || '').split('T')[0]; f.gender = tenant.gender || '';
      f.maritalStatus = tenant.maritalStatus || '';
      f.nationality = tenant.nationality || ''; f.idType = tenant.idType || '';
      f.idNumber = tenant.idNumber || ''; f.idExpiryDate = (tenant.idExpiryDate || '').split('T')[0];
    } else {
      f.companyName = tenant.companyName || ''; f.companyRegNo = tenant.companyRegNo || '';
      f.companyType = tenant.companyType || ''; f.gstRegNo = tenant.gstRegNo || '';
      f.contactPersonName = tenant.contactPersonName || ''; f.contactPersonRole = tenant.contactPersonRole || '';
      f.contactPersonPhone = tenant.contactPersonPhone || ''; f.contactPersonEmail = tenant.contactPersonEmail || '';
    }
    f.email = tenant.email || ''; f.phone = tenant.phone || ''; f.mobile = tenant.mobile || '';
    f.addressLine1 = tenant.addressLine1 || ''; f.addressLine2 = tenant.addressLine2 || '';
    f.city = tenant.city || ''; f.state = tenant.state || ''; f.postalCode = tenant.postalCode || '';
    f.country = tenant.country || ''; f.source = tenant.source || ''; f.notes = tenant.notes || '';
    f.currency = tenant.currency || '';
    setForm(f);
    setTags([...(tenant.tags || [])]);
  }, [editing, tenant]);

  const set = (k: string, v: string) => setForm((prev) => ({ ...prev, [k]: v }));

  const handleSave = async () => {
    const payload: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(form)) {
      payload[k] = v || null;
    }
    // Currency is locked once saved — the field is disabled in the UI when tenant.currency
    // is already set, and the server ignores changes to it anyway (defense in depth).
    if (tenant.currency) delete payload.currency;
    payload.tags = tags;
    try {
      await updateTenant({ id: tenantId, data: payload }).unwrap();
      toast.success('Profile updated');
      onEditingChange(false);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string; code?: string }> } };
      const err = _eObj.data?.errors?.[0];
      if (err?.code === 'DUPLICATE_TENANT') {
        toast.error(err?.message || 'Duplicate code — another tenant already uses this code');
      } else {
        toast.error(err?.message || 'Failed to update profile');
      }
    }
  };

  saveRef.current = handleSave;

  // ── Editing mode ──
  if (editing) {
    return (
      <div className="profile-tab profile-tab--editing">
        <div className="edit-col">
          <div className="info-card">
            <h4>{tenant.tenantType === 'individual' ? 'Personal Info' : 'Company Info'}</h4>

            <div className="edit-grid">
              {tenant.tenantType === 'individual' ? (
                <>
                  <EditField
                    label="Code"
                    value={form.firstName}
                    onChange={(v) => set('firstName', v)}
                  />
                  <EditField
                    label="Name"
                    value={form.lastName}
                    onChange={(v) => set('lastName', v)}
                  />
                  <EditField label="Father's Name" value={form.fatherName} onChange={(v) => set('fatherName', v)} />
                  <EditField label="Father's NRC" value={form.fatherNrc} onChange={(v) => set('fatherNrc', v)} />
                  <EditField label="Date of Birth" value={form.dateOfBirth} onChange={(v) => set('dateOfBirth', v)} type="date" />
                  <EditSelect label="Gender" value={form.gender} onChange={(v) => set('gender', v)}
                    options={[['','—'],['male','Male'],['female','Female'],['other','Other'],['prefer_not_to_say','Prefer not to say']]} />
                  <EditSelect label="Marital Status" value={form.maritalStatus} onChange={(v) => set('maritalStatus', v)}
                    options={[['','—'],['single','Single'],['married','Married']]} />
                  <EditField label="Nationality" value={form.nationality} onChange={(v) => set('nationality', v)} />
                  <EditSelect label="ID Type" value={form.idType} onChange={(v) => set('idType', v)}
                    options={[['','—'],['nric','NRC'],['passport','Passport'],['fin','FIN'],['driving_license','Driving License']]} />
                  <EditField label="ID Number" value={form.idNumber} onChange={(v) => set('idNumber', v)} />
                  <EditField label="ID Expiry" value={form.idExpiryDate} onChange={(v) => set('idExpiryDate', v)} type="date" />
                </>
              ) : (
                <>
                  <EditField
                    label="Company Name"
                    value={form.companyName}
                    onChange={(v) => set('companyName', v)}
                    span={2}
                  />
                  <EditField
                    label="Reg. No."
                    value={form.companyRegNo}
                    onChange={(v) => set('companyRegNo', v)}
                  />
                  <EditSelect label="Company Type" value={form.companyType} onChange={(v) => set('companyType', v)}
                    options={[['','—'],['private_limited','Private Limited'],['partnership','Partnership'],['sole_prop','Sole Proprietor'],['public','Public Listed']]} />
                  <EditField label="GST No." value={form.gstRegNo} onChange={(v) => set('gstRegNo', v)} />
                  <div />
                  <EditField label="Contact Person" value={form.contactPersonName} onChange={(v) => set('contactPersonName', v)} />
                  <EditField label="Role" value={form.contactPersonRole} onChange={(v) => set('contactPersonRole', v)} />
                  <EditField label="Contact Phone" value={form.contactPersonPhone} onChange={(v) => set('contactPersonPhone', v)} />
                  <EditField label="Contact Email" value={form.contactPersonEmail} onChange={(v) => set('contactPersonEmail', v)} type="email" />
                </>
              )}
            </div>
          </div>

          {/* Notes */}
          <div className="info-card">
            <h4>Internal Notes</h4>
            <textarea className="edit-notes" rows={3} placeholder="Internal notes…" value={form.notes} onChange={(e) => set('notes', e.target.value)} />
          </div>
        </div>

        <div className="edit-col">
          {/* Contact */}
          <div className="info-card">
            <h4>Contact Details</h4>
            <div className="edit-grid">
              <EditField label="Email" value={form.email} onChange={(v) => set('email', v)} type="email" />
              <EditField label="Phone" value={form.phone} onChange={(v) => set('phone', v)} />
              <EditField label="Mobile" value={form.mobile} onChange={(v) => set('mobile', v)} />
              <EditSelect label="Source" value={form.source} onChange={(v) => set('source', v)}
                options={[['','—'],['walk_in','Walk-in'],['referral','Referral'],['online','Online'],['agent','Agent']]} />
              <EditSelect label="Currency" value={form.currency} onChange={(v) => set('currency', v)}
                disabled={!!tenant.currency}
                title={tenant.currency ? 'Currency is locked once saved and cannot be changed' : ''}
                options={[['','— Select —'], ...currencyOptions.map((c) => [c.currency, c.currency] as [string, string])]} />
            </div>
          </div>

          {/* Address */}
          <div className="info-card">
            <h4>Address</h4>
            <div className="edit-grid">
              <EditField label="Address Line 1" value={form.addressLine1} onChange={(v) => set('addressLine1', v)} span={2} />
              <EditField label="Address Line 2" value={form.addressLine2} onChange={(v) => set('addressLine2', v)} span={2} />
              <EditField label="City" value={form.city} onChange={(v) => set('city', v)} />
              <EditField label="State" value={form.state} onChange={(v) => set('state', v)} />
              <EditField label="Postal Code" value={form.postalCode} onChange={(v) => set('postalCode', v)} />
              <EditField label="Country" value={form.country} onChange={(v) => set('country', v.toUpperCase())} maxLen={2} />
            </div>
          </div>

          {/* Tags */}
          <div className="info-card">
            <h4>Tags</h4>
            <div className="edit-tags">
              {tags.map((t) => (
                <span key={t} className="edit-tag">{t.replace(/_/g, ' ')}<button type="button" onClick={() => setTags(tags.filter((x) => x !== t))}>×</button></span>
              ))}
              <input
                className="tag-input-inline"
                placeholder="Add tag & press Enter…"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value.toLowerCase().replace(/\s+/g, '_'))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && tagInput && !tags.includes(tagInput)) {
                    e.preventDefault();
                    setTags([...tags, tagInput]); setTagInput('');
                  }
                }}
              />
            </div>
          </div>
        </div>

        <div className="edit-full">
          <EmergencyContactsSection tenantId={tenantId} />
        </div>
      </div>
    );
  }

  // ── Read-only mode ──
  return (
    <div className="profile-tab">
      {/* Identity */}
      <div className="info-card">
        <h4>{tenant.tenantType === 'individual' ? 'Personal Info' : 'Company Info'}</h4>
        <div className="info-rows">
          {tenant.tenantType === 'individual' ? (
            <>
              {tenant.firstName     && <InfoRow label="Code"          value={tenant.firstName} />}
              {tenant.lastName      && <InfoRow label="Name"          value={tenant.lastName} />}
              {tenant.fatherName    && <InfoRow label="Father's Name" value={tenant.fatherName} />}
              {tenant.fatherNrc     && <InfoRow label="Father's NRC"  value={tenant.fatherNrc} />}
              {tenant.dateOfBirth   && <InfoRow label="Date of Birth" value={tenant.dateOfBirth.split('T')[0]} />}
              {tenant.gender        && <InfoRow label="Gender"        value={tenant.gender} />}
              {tenant.maritalStatus && <InfoRow label="Marital Status" value={tenant.maritalStatus.charAt(0).toUpperCase() + tenant.maritalStatus.slice(1)} />}
              {tenant.nationality   && <InfoRow label="Nationality"   value={tenant.nationality} />}
              {tenant.idType        && <InfoRow label="ID Type"       value={tenant.idType.replace(/_/g,' ')} />}
              {tenant.idNumber      && <InfoRow label="ID Number"     value={tenant.idNumber} />}
              {tenant.idExpiryDate  && <InfoRow label="ID Expiry"     value={tenant.idExpiryDate.split('T')[0]} />}
            </>
          ) : (
            <>
              {tenant.companyRegNo        && <InfoRow label="Reg. No."       value={tenant.companyRegNo} />}
              {tenant.companyType         && <InfoRow label="Company Type"   value={tenant.companyType.replace(/_/g,' ')} />}
              {tenant.gstRegNo            && <InfoRow label="GST No."        value={tenant.gstRegNo} />}
              {tenant.contactPersonName   && <InfoRow label="Contact Person" value={tenant.contactPersonName} />}
              {tenant.contactPersonRole   && <InfoRow label="Role"           value={tenant.contactPersonRole} />}
              {tenant.contactPersonPhone  && <InfoRow label="Contact Phone"  value={tenant.contactPersonPhone} />}
              {tenant.contactPersonEmail  && <InfoRow label="Contact Email"  value={tenant.contactPersonEmail} noTransform />}
            </>
          )}
        </div>
      </div>

      {/* Contact details */}
      {(tenant.email || tenant.phone || tenant.mobile || tenant.source || tenant.currency) && (
        <div className="info-card">
          <h4>Contact Details</h4>
          <div className="info-rows">
            {tenant.email         && <InfoRow label="Email"           value={tenant.email} noTransform />}
            {tenant.phone         && <InfoRow label="Phone"           value={tenant.phone} />}
            {tenant.mobile        && <InfoRow label="Mobile"          value={tenant.mobile} />}
            {tenant.source        && <InfoRow label="Source"          value={tenant.source.replace(/_/g, ' ')} />}
            {tenant.currency      && <InfoRow label="Currency"        value={tenant.currency} />}
          </div>
        </div>
      )}


      {/* Address */}
      {(tenant.addressLine1 || tenant.city || tenant.country) && (
        <div className="info-card">
          <h4>Address</h4>
          <div className="address-block">
            {[tenant.addressLine1, tenant.addressLine2, [tenant.city, tenant.state, tenant.postalCode].filter(Boolean).join(', '), tenant.country]
              .filter(Boolean).map((line, i) => <div key={i}>{line}</div>)}
          </div>
        </div>
      )}

      {/* Tags */}
      {tenant.tags.length > 0 && (
        <div className="info-card">
          <h4>Tags</h4>
          <div className="tag-list">
            {tenant.tags.map((t: string) => <span key={t} className="tenant-tag">{t.replace(/_/g,' ')}</span>)}
          </div>
        </div>
      )}

      {/* Notes */}
      {tenant.notes && (
        <div className="info-card">
          <h4>Internal Notes</h4>
          <div className="address-block">{tenant.notes}</div>
        </div>
      )}

      {/* Emergency contacts */}
      <EmergencyContactsSection tenantId={tenantId} />

      {/* Blacklist history */}
      {history.length > 0 && (
        <div className="info-card">
          <h4>Blacklist History</h4>
          <div className="bl-history">
            {history.map((h: any) => (
              <div key={h.id} className={`bl-entry ${h.action}`}>
                <div className="bl-action">{h.action === 'blacklist' ? <ShieldOff size={13} /> : <Shield size={13} />} {h.action}</div>
                <div className="bl-reason">{h.reason}</div>
                <div className="bl-meta">
                  {h.actionedByUser?.profile ? `${h.actionedByUser.profile.firstName} ${h.actionedByUser.profile.lastName}` : h.actionedByUser?.email}
                  · {new Date(h.actionedAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function EditField({ label, value, onChange, type = 'text', span, maxLen, disabled, title }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; span?: number; maxLen?: number;
  disabled?: boolean; title?: string;
}) {
  return (
    <div className="edit-field" style={{ gridColumn: span ? `span ${span}` : undefined }}>
      <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span>{label}</span>
        {disabled && <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 400 }}>🔒 Managed by V6 ERP</span>}
      </label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={maxLen}
        disabled={disabled}
        title={title}
        style={disabled ? { background: 'var(--bg-tertiary, rgba(255,255,255,0.04))', color: 'var(--text-muted, #94a3b8)', cursor: 'not-allowed', border: '1px dashed var(--border-color, rgba(255,255,255,0.15))' } : undefined}
      />
    </div>
  );
}

function EditSelect({ label, value, onChange, options, disabled, title }: {
  label: string; value: string; onChange: (v: string) => void; options: [string, string][];
  disabled?: boolean; title?: string;
}) {
  return (
    <div className="edit-field">
      <label>{label}</label>
      <select
        value={value}
        disabled={disabled}
        title={title}
        style={disabled ? { background: 'var(--bg-tertiary)', color: 'var(--text-muted)', cursor: 'not-allowed' } : undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );
}

function InfoRow({ label, value, noTransform }: { label: string; value: string; noTransform?: boolean }) {
  return (
    <div className="info-row">
      <span className="info-label">{label}</span>
      <span className={`info-value ${noTransform ? 'no-transform' : 'capitalize'}`}>{value}</span>
    </div>
  );
}

// ── Emergency Contacts ────────────────────────
function EmergencyContactsSection({ tenantId }: { tenantId: string }) {
  const { data } = useGetEmergencyContactsQuery(tenantId);
  const [add] = useAddEmergencyContactMutation();
  const [update] = useUpdateEmergencyContactMutation();
  const [del] = useDeleteEmergencyContactMutation();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', relationship: 'spouse', phone: '', email: '', isPrimary: false });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: '', relationship: 'spouse', phone: '', email: '', isPrimary: false });

  const contacts = data?.data || [];

  const handleAdd = async () => {
    if (!form.name || !form.phone) return;
    try {
      await add({ tenantId, data: form }).unwrap();
      toast.success('Contact added');
      setShowForm(false);
      setForm({ name: '', relationship: 'spouse', phone: '', email: '', isPrimary: false });
    } catch { toast.error('Failed'); }
  };

  const startEdit = (c: EmergencyContact) => {
    setEditingId(c.id);
    setEditForm({ name: c.name, relationship: c.relationship, phone: c.phone, email: c.email || '', isPrimary: c.isPrimary });
  };

  const handleEditSave = async () => {
    if (!editingId || !editForm.name || !editForm.phone) return;
    try {
      await update({ tenantId, contactId: editingId, data: editForm }).unwrap();
      toast.success('Contact updated');
      setEditingId(null);
    } catch { toast.error('Failed to update'); }
  };

  return (
    <div className="info-card">
      <div className="card-header-row">
        <h4>Emergency Contacts</h4>
        <PermissionGuard permission="tenants.update">
          <button className="btn-add-sm" onClick={() => setShowForm(!showForm)}><Plus size={12} /></button>
        </PermissionGuard>
      </div>

      {showForm && (
        <div className="ec-form">
          <div className="form-row-2">
            <input placeholder="Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <select value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })}>
              {['spouse','parent','sibling','colleague','other'].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div className="form-row-2">
            <input placeholder="Phone *" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="form-actions-sm">
            <label><input type="checkbox" checked={form.isPrimary} onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })} /> Primary</label>
            <button className="btn-ghost-sm" onClick={() => setShowForm(false)}>Cancel</button>
            <button className="btn-primary-sm" onClick={handleAdd}>Save</button>
          </div>
        </div>
      )}

      {contacts.length === 0 ? <div className="empty-sm">No emergency contacts</div> : (
        contacts.map((c: EmergencyContact) => (
          <div key={c.id} className="ec-card">
            {editingId === c.id ? (
              <div className="ec-edit-inline">
                <div className="form-row-2">
                  <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} placeholder="Name *" />
                  <select value={editForm.relationship} onChange={(e) => setEditForm({ ...editForm, relationship: e.target.value })}>
                    {['spouse','parent','sibling','colleague','other'].map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div className="form-row-2">
                  <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} placeholder="Phone *" />
                  <input value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} placeholder="Email" />
                </div>
                <div className="form-actions-sm">
                  <label><input type="checkbox" checked={editForm.isPrimary} onChange={(e) => setEditForm({ ...editForm, isPrimary: e.target.checked })} /> Primary</label>
                  <button className="btn-ghost-sm" onClick={() => setEditingId(null)}>Cancel</button>
                  <button className="btn-primary-sm" onClick={handleEditSave}>Save</button>
                </div>
              </div>
            ) : (
              <>
                {c.isPrimary && <span className="primary-dot" title="Primary" />}
                <div className="ec-info">
                  <div className="ec-name">{c.name} <span className="ec-rel">({c.relationship})</span></div>
                  <div className="ec-contact"><Phone size={11} />{c.phone}</div>
                  {c.email && <div className="ec-contact"><Mail size={11} />{c.email}</div>}
                </div>
                <PermissionGuard permission="tenants.update">
                  <div className="ec-actions">
                    <button className="ec-edit" onClick={() => startEdit(c)} title="Edit"><Pencil size={12} /></button>
                    <button className="ec-del" onClick={async () => {
                      try { await del({ tenantId, contactId: c.id }).unwrap(); toast.success('Removed'); }
                      catch { toast.error('Failed'); }
                    }}><Trash2 size={12} /></button>
                  </div>
                </PermissionGuard>
              </>
            )}
          </div>
        ))
      )}
    </div>
  );
}

// ── KYC Tab ───────────────────────────────────
function KycTab({ tenantId }: { tenantId: string }) {
  const { data, isLoading } = useGetTenantKycQuery(tenantId);
  const { data: docsData } = useGetDocumentsQuery({ entityType: 'tenant', entityId: tenantId });
  const [review, { isLoading: reviewing }] = useReviewKycDocumentMutation();
  const [reviewModal, setReviewModal] = useState<KycDocumentItem | null>(null);
  const [submitModal, setSubmitModal] = useState<{ reqId: string; name: string } | null>(null);
  const [rejReason, setRejReason] = useState('');
  const [rejError, setRejError] = useState(false);

  const kyc = data?.data;
  const tenantDocs: DocumentItem[] = docsData?.data || [];

  const handleReview = async (decision: 'approved' | 'rejected') => {
    if (!reviewModal) return;
    if (decision === 'rejected' && !rejReason.trim()) {
      setRejError(true);
      return;
    }
    try {
      await review({
        tenantId,
        kycDocId: reviewModal.id,
        decision,
        rejectionReason: decision === 'rejected' ? rejReason.trim() : undefined,
      }).unwrap();
      toast.success(`Document ${decision}`);
      setReviewModal(null);
      setRejReason('');
      setRejError(false);
    } catch {
      toast.error('Failed to review document');
    }
  };

  if (isLoading) return <div className="tab-loading">Loading KYC…</div>;

  const linkedReviewDoc = reviewModal?.documentId
    ? tenantDocs.find((d) => d.id === reviewModal.documentId)
    : undefined;

  return (
    <div className="kyc-tab">
      <div className="kyc-overall">
        <div>Overall KYC Status: <strong style={{ color: KYC_COLORS[kyc?.status || 'pending'] }}>{kyc?.status?.replace(/_/g,' ')}</strong></div>
        {kyc?.verifiedAt && <div>Verified: {new Date(kyc.verifiedAt).toLocaleDateString()}</div>}
      </div>

      <div className="kyc-docs">
        {(kyc?.documents || []).map((doc: KycDocumentItem) => (
          <div key={doc.id} className={`kyc-doc-card ${doc.status}`}>
            <div className="kyc-doc-left">
              {doc.status === 'approved' ? <CheckCircle size={18} color="#2ecc71" />
               : doc.status === 'rejected' ? <XCircle size={18} color="#e74c3c" />
               : <Clock size={18} color="#f39c12" />}
            </div>
            <div className="kyc-doc-body">
              <div className="kyc-doc-name">
                {doc.name || doc.docType.replace(/_/g,' ')}
                {doc.isRequired && <span className="req-badge">Required</span>}
              </div>
              <div className="kyc-doc-status" style={{ color: { approved: '#2ecc71', rejected: '#e74c3c', pending: '#f39c12' }[doc.status] }}>
                {doc.status}
              </div>
              {doc.rejectionReason && <div className="kyc-reject-reason">⚠ {doc.rejectionReason}</div>}
              {doc.expiryDate && (() => {
                const days = Math.ceil((new Date(doc.expiryDate).getTime() - Date.now()) / 86400000);
                return (
                  <div className={`kyc-doc-expiry ${days < 0 ? 'expired' : days <= 30 ? 'warning' : ''}`}>
                    <CalendarClock size={11} />
                    {days < 0 ? 'Expired' : `Expires ${new Date(doc.expiryDate).toLocaleDateString()}`}
                    {days >= 0 && days <= 30 && <span> ({days}d left)</span>}
                  </div>
                );
              })()}
              {doc.reviewedAt && <div className="kyc-reviewed-by">
                Reviewed by {doc.reviewedBy?.profile ? `${doc.reviewedBy.profile.firstName} ${doc.reviewedBy.profile.lastName}` : doc.reviewedBy?.email}
              </div>}
            </div>
            <div className="kyc-doc-actions">
              {doc.documentId && doc.status !== 'approved' && (
                <PermissionGuard permission="tenants.kyc">
                  <button
                    className="btn-kyc-review"
                    onClick={() => {
                      setReviewModal(doc);
                      setRejReason(doc.rejectionReason || '');
                      setRejError(false);
                    }}
                  >
                    Review
                  </button>
                </PermissionGuard>
              )}
              {(!doc.documentId || doc.status === 'rejected') && (
                <PermissionGuard permission="tenants.kyc">
                  <button className="btn-kyc-submit btn-primary-sm" onClick={() => setSubmitModal({ reqId: doc.requirementId, name: doc.name || doc.docType })}>
                    Submit
                  </button>
                </PermissionGuard>
              )}
            </div>
          </div>
        ))}
      </div>

      {reviewModal && (
        <div className="modal-overlay" onClick={() => { setReviewModal(null); setRejReason(''); setRejError(false); }}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Review KYC Document</h3>
              <button onClick={() => { setReviewModal(null); setRejReason(''); setRejError(false); }}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body" style={{ gap: 14 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 10,
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <FileText size={18} style={{ color: 'var(--accent, #10b981)', flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span>{reviewModal.name || reviewModal.docType.replace(/_/g, ' ')}</span>
                      {reviewModal.isRequired && <span className="req-badge">Required</span>}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                      {linkedReviewDoc
                        ? `${linkedReviewDoc.name} (${linkedReviewDoc.fileSizeFormatted})`
                        : reviewModal.submittedAt
                          ? `Submitted ${new Date(reviewModal.submittedAt).toLocaleDateString()}`
                          : 'Submitted for verification'}
                    </div>
                  </div>
                </div>
                {reviewModal.documentId && (
                  <a
                    href={`/api/v1/documents/${reviewModal.documentId}/download`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-ghost"
                    style={{ padding: '6px 10px', fontSize: '0.75rem', textDecoration: 'none', flexShrink: 0 }}
                    title="Download / View Document"
                  >
                    <Download size={13} /> View File
                  </a>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label>
                  Rejection Reason{' '}
                  <span style={{ fontWeight: 400, textTransform: 'none', opacity: 0.7 }}>
                    (required if rejecting)
                  </span>
                </label>
                <textarea
                  rows={3}
                  placeholder="Enter reason if rejecting this document…"
                  value={rejReason}
                  style={rejError ? { borderColor: '#ef4444' } : undefined}
                  onChange={(e) => {
                    setRejReason(e.target.value);
                    if (rejError) setRejError(false);
                  }}
                />
                {rejError && (
                  <span style={{ color: '#ef4444', fontSize: '0.75rem' }}>
                    Please enter a rejection reason before rejecting.
                  </span>
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button
                className="btn-ghost"
                onClick={() => {
                  setReviewModal(null);
                  setRejReason('');
                  setRejError(false);
                }}
                disabled={reviewing}
              >
                Cancel
              </button>
              <button
                className="btn-danger"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={() => handleReview('rejected')}
                disabled={reviewing}
              >
                <XCircle size={14} /> Reject
              </button>
              <button
                className="btn-primary"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={() => handleReview('approved')}
                disabled={reviewing}
              >
                <CheckCircle size={14} /> Approve
              </button>
            </div>
          </div>
        </div>
      )}

      {submitModal && (
        <SubmitDocumentModal 
          tenantId={tenantId}
          requirementId={submitModal.reqId}
          requirementName={submitModal.name}
          onClose={() => setSubmitModal(null)} 
        />
      )}
    </div>
  );
}

function SubmitDocumentModal({ tenantId, requirementId, requirementName, onClose }: { tenantId: string, requirementId: string, requirementName: string, onClose: () => void }) {
  const { data, isLoading } = useGetDocumentsQuery({ entityType: 'tenant', entityId: tenantId });
  const [submitKyc] = useSubmitKycDocumentMutation();
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);

  const documents = data?.data || [];

  const handleSubmit = async () => {
    if (!selectedDocId) return;
    try {
      await submitKyc({ tenantId, requirementId, documentId: selectedDocId }).unwrap();
      toast.success('Document submitted for KYC');
      onClose();
    } catch {
      toast.error('Failed to submit document');
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Submit: {requirementName}</h3>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        <div className="modal-body">
          <p>Select a document from the vault to satisfy this KYC requirement.</p>
          {isLoading ? <p>Loading documents...</p> : documents.length === 0 ? (
            <p className="empty-sm">No documents found. Please upload one in the Documents tab first.</p>
          ) : (
            <div className="doc-select-list" style={{ maxHeight: 200, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {documents.map((doc: DocumentItem) => (
                <div 
                  key={doc.id} 
                  className={`doc-card-sm ${selectedDocId === doc.id ? 'selected' : ''}`}
                  onClick={() => setSelectedDocId(doc.id)}
                  style={{ cursor: 'pointer', border: selectedDocId === doc.id ? '1px solid #6c5ce7' : '' }}
                >
                  <div className="doc-info">
                    <FileText size={16} className="doc-icon" />
                    <div>
                      <div className="doc-name">{doc.name}</div>
                      <div className="doc-meta">{doc.fileSizeFormatted} · {new Date(doc.createdAt).toLocaleDateString()}</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!selectedDocId} onClick={handleSubmit}>Submit</button>
        </div>
      </div>
    </div>
  );
}

// ── Leases Tab ────────────────────────────────
const LEASE_STATUS_COLORS: Record<string, string> = {
  draft: '#95a5a6', pending_approval: '#f39c12', approved: '#3498db',
  active: '#2ecc71', expired: '#9b59b6', terminated: '#e74c3c',
  renewed: '#1abc9c', cancelled: '#7f8c8d',
};

function LeasesTab({ tenantId }: { tenantId: string }) {
  const navigate = useNavigate();
  const { data, isLoading } = useGetLeaseHistoryQuery(tenantId);
  const leases = data?.data || [];

  if (isLoading) return <div className="tab-loading">Loading leases…</div>;

  if (leases.length === 0) return (
    <div className="leases-tab">
      <div className="coming-soon">
        <FileText size={36} />
        <h3>No Leases</h3>
        <p>This tenant has no lease history yet.</p>
      </div>
    </div>
  );

  const active = leases.filter((l: LeaseHistoryItem) => l.status === 'active').length;

  return (
    <div className="leases-tab">
      <div className="leases-summary">
        <span className="lease-stat">{leases.length} total leases</span>
        {active > 0 && <span className="lease-stat active">{active} active</span>}
      </div>
      <div className="tenant-leases-table-wrap">
        <TableScrollWrapper className="tenant-leases-scroll">
          <table className="tenant-leases-table">
            <thead>
              <tr>
                <th className="col-tl-num">Lease #</th>
                <th className="col-tl-prop">Property</th>
                <th className="col-tl-unit">Unit</th>
                <th className="col-tl-period">Period</th>
                <th className="col-tl-rent text-right">Rent</th>
                <th className="col-tl-status">Status</th>
              </tr>
            </thead>
            <tbody>
              {leases.map((l: LeaseHistoryItem) => {
                const sc = LEASE_STATUS_COLORS[l.status] || '#95a5a6';
                const cycleShort = l.billingCycle.replace('ly', '');
                const fullRentLabel = `${l.currency} ${formatRentDetail(l.rentAmount)} /${cycleShort}`;
                return (
                  <tr
                    key={l.id}
                    className="tenant-lease-tr"
                    onClick={() => navigate(`/admin/leases/${l.id}`)}
                  >
                    <td className="col-tl-num">
                      <span
                        className="lease-num"
                        role="button"
                        tabIndex={0}
                        style={{ cursor: 'pointer', textDecoration: 'underline' }}
                        onClick={(e) => { e.stopPropagation(); navigate(`/admin/leases/${l.id}`); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/admin/leases/${l.id}`); }}
                      >
                        {l.leaseNumber}
                      </span>
                    </td>
                    <td className="col-tl-prop" title={l.propertyName}>
                      <span className="lease-prop">{l.propertyName}</span>
                    </td>
                    <td className="col-tl-unit" title={l.unitNumber}>
                      <span className="lease-unit">{l.unitNumber}</span>
                    </td>
                    <td className="col-tl-period">
                      <span className="lease-period">
                        {new Date(l.startDate).toLocaleDateString()} — {new Date(l.endDate).toLocaleDateString()}
                      </span>
                    </td>
                    <td className="col-tl-rent text-right">
                      <span className="lease-rent" title={fullRentLabel}>
                        {l.currency} {formatCompactRent(l.rentAmount)}
                        <span className="rent-cycle">/{cycleShort}</span>
                      </span>
                    </td>
                    <td className="col-tl-status">
                      <span className="lease-status" style={{ color: sc, background: sc + '18', borderColor: sc + '40' }}>
                        {l.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>
    </div>
  );
}

// ── Documents Tab ─────────────────────────────
function DocumentsTab({ tenantId }: { tenantId: string }) {
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetDocumentsQuery({ entityType: 'tenant', entityId: tenantId });
  const [uploadDoc, { isLoading: uploading }] = useUploadDocumentMutation();
  const [deleteDoc] = useDeleteDocumentMutation();
  const fileRef = useRef<HTMLInputElement>(null);

  const documents = data?.data || [];

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);
    formData.append('name', file.name.replace(/\.[^.]+$/, ''));
    formData.append('entityType', 'tenant');
    formData.append('entityId', tenantId);

    try {
      await uploadDoc(formData).unwrap();
      toast.success('Document uploaded');
    } catch { toast.error('Failed to upload document'); }
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleDelete = async (id: string) => {
    if (!(await confirmDialog('Are you sure you want to delete this document?', { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteDoc(id).unwrap();
      toast.success('Document deleted');
    } catch { toast.error('Failed to delete document'); }
  };

  if (isLoading) return <div className="tab-loading">Loading documents…</div>;

  return (
    <div className="documents-tab">
      <div className="card-header-row">
        <h4>Tenant Documents</h4>
        <div>
          <input ref={fileRef} type="file" style={{ display: 'none' }} onChange={handleUpload} />
          <PermissionGuard permission={['tenants.update', 'tenants.kyc', 'documents.write']}>
            <button className="btn-primary-sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
              <Upload size={13} /> {uploading ? 'Uploading…' : 'Upload Document'}
            </button>
          </PermissionGuard>
        </div>
      </div>
      
      {documents.length === 0 ? (
        <div className="empty-sm">No documents found</div>
      ) : (
        <div className="doc-list">
          {documents.map((doc: DocumentItem) => (
            <div key={doc.id} className="doc-card-sm">
              <div className="doc-info">
                <FileText size={16} className="doc-icon" />
                <div>
                  <div className="doc-name">{doc.name}</div>
                  <div className="doc-meta">{doc.fileSizeFormatted} · {new Date(doc.createdAt).toLocaleDateString()}</div>
                </div>
              </div>
              <div className="doc-actions">
                <a href={`/api/v1/documents/${doc.id}/download`} target="_blank" rel="noreferrer" title="Download">
                  <Download size={14} />
                </a>
                <PermissionGuard permission={['tenants.update', 'tenants.kyc', 'documents.write']}>
                  <button
                    className="btn-icon"
                    title="Delete"
                    style={{ color: 'var(--text-muted)' }}
                    onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = '#f87171'; (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)'; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                    onClick={() => handleDelete(doc.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </PermissionGuard>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Notes Tab ─────────────────────────────────
function NotesTab({ tenantId }: { tenantId: string }) {
  const { data } = useGetTenantNotesQuery(tenantId);
  const [addNote] = useAddTenantNoteMutation();
  const [updateNote] = useUpdateTenantNoteMutation();
  const [deleteNote] = useDeleteTenantNoteMutation();
  const [content, setContent] = useState('');
  const [isPinned, setIsPinned] = useState(false);

  const notes = data?.data || [];
  const pinned   = notes.filter((n: TenantNote) => n.isPinned);
  const unpinned = notes.filter((n: TenantNote) => !n.isPinned);

  const handleAdd = async () => {
    if (!content.trim()) return;
    try {
      await addNote({ tenantId, content, isPinned }).unwrap();
      toast.success('Note added');
      setContent(''); setIsPinned(false);
    } catch { toast.error('Failed'); }
  };

  return (
    <div className="notes-tab">
      {/* Compose */}
      <div className="note-compose">
        <textarea placeholder="Write a note…" value={content} onChange={(e) => setContent(e.target.value)} rows={3} />
        <div className="note-compose-footer">
          <label className="pin-toggle">
            <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} />
            <Pin size={12} /> Pin note
          </label>
          <PermissionGuard permission="tenants.update">
            <button className="btn-primary-sm" onClick={handleAdd} disabled={!content.trim()}>Add Note</button>
          </PermissionGuard>
        </div>
      </div>

      {/* Pinned */}
      {pinned.length > 0 && (
        <div className="notes-section">
          <div className="notes-section-label"><Pin size={11} /> Pinned</div>
          {pinned.map((n: TenantNote) => (
            <NoteCard key={n.id} note={n} tenantId={tenantId} onTogglePin={() => updateNote({ tenantId, noteId: n.id, isPinned: !n.isPinned }).unwrap()} onDelete={() => deleteNote({ tenantId, noteId: n.id }).unwrap()} />
          ))}
        </div>
      )}

      {/* All notes */}
      <div className="notes-list">
        {unpinned.map((n: TenantNote) => (
          <NoteCard key={n.id} note={n} tenantId={tenantId} onTogglePin={() => updateNote({ tenantId, noteId: n.id, isPinned: !n.isPinned }).unwrap()} onDelete={() => deleteNote({ tenantId, noteId: n.id }).unwrap()} />
        ))}
        {notes.length === 0 && <div className="empty-sm">No notes yet</div>}
      </div>
    </div>
  );
}

function NoteCard({ note, tenantId: _tenantId, onTogglePin, onDelete }: {
  note: TenantNote; tenantId: string; onTogglePin: () => void; onDelete: () => void;
}) {
  return (
    <div className={`note-card ${note.isPinned ? 'pinned' : ''}`}>
      <p className="note-content">{note.content}</p>
      <div className="note-meta">
        <span>{note.author?.profile ? `${note.author.profile.firstName} ${note.author.profile.lastName}` : note.author?.email}</span>
        <span>·</span>
        <span>{new Date(note.createdAt).toLocaleString()}</span>
      </div>
      <div className="note-actions">
        <PermissionGuard permission="tenants.update">
          <button onClick={onTogglePin} title={note.isPinned ? 'Unpin' : 'Pin'}>
            {note.isPinned ? <PinOff size={12} /> : <Pin size={12} />}
          </button>
          <button onClick={async () => { try { await onDelete(); toast.success('Deleted'); } catch { toast.error('Failed'); } }} title="Delete">
            <Trash2 size={12} />
          </button>
        </PermissionGuard>
      </div>
    </div>
  );
}
