import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { useState, useRef, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  useGetUserQuery, useUpdateUserMutation, useDeactivateUserMutation,
  useReactivateUserMutation, useAdminResetPasswordMutation,
  useAssignUserRoleMutation, useRemoveUserRoleMutation,
  useGetRolesQuery, useGetPositionsQuery,
  useGetPermissionsQuery, useAddPermissionOverrideMutation, useRemovePermissionOverrideMutation,
  useUploadAvatarMutation,
  type UserDetail,
} from '../../../store/api/usersApi';
import { useGetAuditLogsQuery } from '../../../store/api/authApi';
import { useConfirm } from '../../../components/DialogProvider';
import { useRefreshAuth } from '../../../hooks/useRefreshAuth';
import { useAppSelector } from '../../../store';
import { PermissionGuard, usePermission } from '../../../components/guards/PermissionGuard';
import {
  User,
  KeyRound,
  Shield,
  Activity,
  Lock,
  Unlock,
  Clock,
  CheckCircle2,
  XCircle,
  Ban,
  AlertTriangle,
  Camera,
  Loader2,
  LogOut,
  RefreshCw,
  Mail,
  Laptop,
  Link2,
  ShieldAlert,
  FileText,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { formatUserAgent, formatIpAddress } from '../../../utils/userAgent';
import { sortByMenuOrder, moduleLabel, moduleSection, moduleMenuTitle } from '../../../utils/permissionModules';
import toast from 'react-hot-toast';
import { formatLocalIsoDate } from '../../../utils/formatDate';

type Tab = 'profile' | 'roles' | 'security' | 'activity';

export default function UserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data, isLoading, refetch } = useGetUserQuery(id!);
  const user = data?.data;
  const [tab, setTab] = useState<Tab>('profile');
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const saveProfileRef = useRef<(() => Promise<void>) | null>(null);

  if (isLoading) {
    return (
      <div className="page-content ud-page">
        <TableSkeleton columns={5} rows={5} />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="page-content ud-page">
        <div className="info-card" style={{ textAlign: 'center', padding: 60 }}>
          <h3>User not found</h3>
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/admin/users')}>
            Close
          </button>
        </div>
      </div>
    );
  }

  const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email;

  return (
    <div className="page-content ud-page">
      {/* Top Action Bar — exact same title & Close button X/Y position as Users List */}
      <div className="page-header ud-top-bar">
        <div className="page-header-row" style={{ alignItems: 'center' }}>
          <div className="page-title-row" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>User Detail</h1>
            </div>
          </div>
          <div className="page-actions pms-action-bar">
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
              <PermissionGuard permission="users.update">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--accent-soft"
                  onClick={() => { setTab('profile'); setEditingProfile(true); }}
                >
                  Edit
                </button>
              </PermissionGuard>
            )}
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={() => navigate('/admin/users')}
            >
              Close
            </button>
          </div>
        </div>
      </div>

      {/* Unified Header + Tabs + Body Card */}
      <section className="ud-body ud-unified">
        <div className="ud-hero ud-unified-hero">
          <AvatarUpload user={user} onRefresh={refetch} />
          <div className="ud-info">
            <div className="ud-title-row">
              <h2 className="ud-name" title={fullName}>{fullName}</h2>
              <span className={`status-badge ${user.isActive ? 'active' : 'inactive'}`}>
                {user.isActive ? 'Active' : 'Inactive'}
              </span>
            </div>
            <div className="ud-meta">
              {user.email && (
                <span className="ud-email">{user.email}</span>
              )}
              {user.employeeId && <span className="ud-code" title="Employee ID">{user.employeeId}</span>}
              {user.jobTitle && <span className="role-chip">{user.jobTitle}</span>}
              {user.mfaEnabled && (
                <span className="status-badge active" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Lock size={11} /> MFA
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="ud-tabs">
          <button
            type="button"
            className={tab === 'profile' ? 'active' : ''}
            onClick={() => setTab('profile')}
          >
            <User size={13} /> Profile
          </button>
          <button
            type="button"
            className={tab === 'roles' ? 'active' : ''}
            onClick={() => { setTab('roles'); setEditingProfile(false); }}
          >
            <KeyRound size={13} /> Roles & Permissions
          </button>
          <button
            type="button"
            className={tab === 'security' ? 'active' : ''}
            onClick={() => { setTab('security'); setEditingProfile(false); }}
          >
            <Shield size={13} /> Security
          </button>
          <button
            type="button"
            className={tab === 'activity' ? 'active' : ''}
            onClick={() => { setTab('activity'); setEditingProfile(false); }}
          >
            <Activity size={13} /> Activity
          </button>
        </div>

        <div className="ud-content">
          {tab === 'profile' && (
            <ProfileTab
              user={user}
              onRefresh={refetch}
              editing={editingProfile}
              onEditingChange={setEditingProfile}
              onSavingChange={setSavingProfile}
              saveRef={saveProfileRef}
            />
          )}
          {tab === 'roles' && <RolesTab user={user} onRefresh={refetch} />}
          {tab === 'security' && <SecurityTab user={user} onRefresh={refetch} />}
          {tab === 'activity' && <ActivityTab userId={user.id} />}
        </div>
      </section>
    </div>
  );
}

/* ─── Profile Tab ──────────────────────────── */

function ProfileTab({
  user,
  onRefresh,
  editing,
  onEditingChange,
  onSavingChange,
  saveRef,
}: {
  user: UserDetail;
  onRefresh: () => void;
  editing: boolean;
  onEditingChange: (v: boolean) => void;
  onSavingChange: (v: boolean) => void;
  saveRef: React.MutableRefObject<(() => Promise<void>) | null>;
}) {
  const [updateUser, { isLoading }] = useUpdateUserMutation();
  const { data: posData } = useGetPositionsQuery();
  const positions = posData?.data || [];
  const [form, setForm] = useState({
    firstName: user.firstName || '',
    lastName: user.lastName || '',
    phone: user.phone || '',
    mobile: user.mobile || '',
    jobTitle: user.jobTitle || '',
    positionId: user.position?.id || '',
    employeeId: user.employeeId || '',
    timezone: user.timezone || 'UTC',
    locale: user.locale || 'en',
  });

  useEffect(() => {
    onSavingChange(isLoading);
  }, [isLoading, onSavingChange]);

  useEffect(() => {
    if (!editing) return;
    setForm({
      firstName: user.firstName || '',
      lastName: user.lastName || '',
      phone: user.phone || '',
      mobile: user.mobile || '',
      jobTitle: user.jobTitle || '',
      positionId: user.position?.id || '',
      employeeId: user.employeeId || '',
      timezone: user.timezone || 'UTC',
      locale: user.locale || 'en',
    });
  }, [editing, user]);

  const handleSave = async () => {
    try {
      const payload: Record<string, unknown> = {
        ...form,
        positionId: form.positionId || null,
        jobTitle: form.jobTitle || null,
      };
      await updateUser({ id: user.id, data: payload }).unwrap();
      toast.success('Profile updated');
      onEditingChange(false);
      onRefresh();
    } catch (err: unknown) {
      const e = err as { data?: { errors?: { message: string }[] } };
      toast.error(e.data?.errors?.[0]?.message || 'Update failed');
    }
  };

  saveRef.current = handleSave;

  if (!editing) {
    return (
      <div className="ud-profile-grid">
        <div className="ud-card">
          <h4>Personal & Contact</h4>
          <div className="ud-info-rows">
            <DetailRow label="First Name" value={user.firstName} />
            <DetailRow label="Last Name" value={user.lastName} />
            <DetailRow label="Email" value={user.email} />
            <DetailRow label="Phone" value={user.phone} />
            <DetailRow label="Mobile" value={user.mobile} />
          </div>
        </div>
        <div className="ud-card">
          <h4>Work & Account</h4>
          <div className="ud-info-rows">
            <DetailRow label="Employee ID" value={user.employeeId} />
            <DetailRow label="Job Title" value={user.jobTitle} />
            <DetailRow label="Division" value={user.department?.name} />
            <DetailRow label="Position" value={user.position?.name} />
            <DetailRow label="Timezone" value={user.timezone} />
            <DetailRow label="Locale" value={user.locale} />
            <DetailRow label="Date of Joining" value={user.dateOfJoining ? new Date(user.dateOfJoining).toLocaleDateString() : null} />
            <DetailRow label="Created" value={new Date(user.createdAt).toLocaleString()} />
            <DetailRow label="Last Login" value={user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Never'} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ud-profile-grid">
      <div className="ud-card">
        <h4>Personal & Contact</h4>
        <div className="ud-edit-grid">
          <div className="ud-edit-field">
            <label>First Name</label>
            <input value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
          </div>
          <div className="ud-edit-field">
            <label>Last Name</label>
            <input value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
          </div>
          <div className="ud-edit-field">
            <label>Phone</label>
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div className="ud-edit-field">
            <label>Mobile</label>
            <input value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />
          </div>
        </div>
      </div>

      <div className="ud-card">
        <h4>Work & Preferences</h4>
        <div className="ud-edit-grid">
          <div className="ud-edit-field">
            <label>Job Title</label>
            <select
              value={form.positionId}
              onChange={(e) => {
                const posId = e.target.value;
                const pos = positions.find((p) => p.id === posId);
                setForm({
                  ...form,
                  positionId: posId,
                  jobTitle: pos ? pos.name : '',
                });
              }}
            >
              <option value="">— Select Job Title —</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="ud-edit-field">
            <label>Employee ID</label>
            <input value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} />
          </div>
          <div className="ud-edit-field">
            <label>Timezone</label>
            <select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
              {['UTC', 'Asia/Yangon', 'Asia/Singapore', 'Asia/Tokyo', 'America/New_York', 'Europe/London'].map(tz =>
                <option key={tz} value={tz}>{tz}</option>
              )}
            </select>
          </div>
          <div className="ud-edit-field">
            <label>Locale</label>
            <select value={form.locale} onChange={(e) => setForm({ ...form, locale: e.target.value })}>
              <option value="en">English</option>
              <option value="my">Myanmar</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Roles Tab ────────────────────────────── */

function RolesTab({ user, onRefresh }: { user: UserDetail; onRefresh: () => void }) {
  const confirmDialog = useConfirm();
  const refreshAuth = useRefreshAuth();
  const { data: rolesData } = useGetRolesQuery();
  const { data: permsData } = useGetPermissionsQuery();
  const [assignRole] = useAssignUserRoleMutation();
  const [removeRole] = useRemoveUserRoleMutation();
  const [removeOverride] = useRemovePermissionOverrideMutation();
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [showOverrideModal, setShowOverrideModal] = useState(false);

  const isSuperAdmin = useAppSelector((s) => s.auth.user?.roles?.includes('Super Admin') ?? false);
  const allRoles = rolesData?.data ?? [];
  const assignedIds = new Set(user.roles.map(r => r.id));
  const availableRoles = allRoles.filter(
    (r) => !assignedIds.has(r.id) && (isSuperAdmin || (r.name !== 'Super Admin' && r.canAssign !== false)),
  );

  const handleAssign = async () => {
    if (!selectedRoleId) return;
    try {
      await assignRole({ userId: user.id, roleId: selectedRoleId }).unwrap();
      toast.success('Role assigned');
      setSelectedRoleId('');
      onRefresh();
      refreshAuth();
    } catch { toast.error('Failed to assign role'); }
  };

  const handleRemove = async (roleId: string, roleName: string) => {
    if (!(await confirmDialog(`Remove "${roleName}" role from this user?`, { danger: true, confirmText: 'Remove' }))) return;
    try {
      await removeRole({ userId: user.id, roleId }).unwrap();
      toast.success('Role removed');
      onRefresh();
      refreshAuth();
    } catch { toast.error('Failed to remove role'); }
  };

  const handleRemoveOverride = async (overrideId: string, permName: string) => {
    if (!(await confirmDialog(`Remove override for "${permName}"?`, { danger: true, confirmText: 'Remove' }))) return;
    try {
      await removeOverride({ userId: user.id, overrideId }).unwrap();
      toast.success('Override removed');
      onRefresh();
      refreshAuth();
    } catch { toast.error('Failed to remove override'); }
  };

  return (
    <div className="ud-roles-layout">
      {/* Top 2-Column Row: Assigned Roles | Permission Overrides */}
      <div className="ud-roles-top-grid">
        {/* Assigned Roles Card */}
        <div className="ud-card ud-roles-card">
          <div className="ud-card-head">
            <h4>Assigned Roles</h4>
            <span className="ud-count-pill">{user.roles.length}</span>
          </div>

          <div className="ud-role-list">
            {user.roles.map(r => (
              <div key={r.id} className="ud-role-item">
                <div className="ud-role-item-info">
                  <div className="ud-role-item-title">{r.name}</div>
                  {(r.scopedProperties.length > 0 || r.expiresAt) && (
                    <div className="ud-role-item-sub">
                      {r.scopedProperties.length > 0 && (
                        <span>Property: {r.scopedProperties.map(p => p.name).join(', ')}</span>
                      )}
                      {r.expiresAt && (
                        <span>Expires {new Date(r.expiresAt).toLocaleDateString()}</span>
                      )}
                    </div>
                  )}
                </div>
                <PermissionGuard permission="users.manage-roles">
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--danger"
                    onClick={() => handleRemove(r.id, r.name)}
                  >
                    Remove
                  </button>
                </PermissionGuard>
              </div>
            ))}
            {user.roles.length === 0 && (
              <p className="ud-empty-note">No roles assigned yet.</p>
            )}
          </div>

          {availableRoles.length > 0 && (
            <PermissionGuard permission="users.manage-roles">
              <div className="ud-role-add-row">
                <select
                  value={selectedRoleId}
                  onChange={(e) => setSelectedRoleId(e.target.value)}
                >
                  <option value="">Select role to assign…</option>
                  {availableRoles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  onClick={handleAssign}
                  disabled={!selectedRoleId}
                >
                  Assign
                </button>
              </div>
            </PermissionGuard>
          )}
        </div>

        {/* Permission Overrides Card */}
        <div className="ud-card ud-roles-card">
          <div className="ud-card-head">
            <div className="ud-card-head-left">
              <h4>Permission Overrides</h4>
              <span className="ud-count-pill">{user.permissionOverrides.length}</span>
            </div>
            <PermissionGuard permission="users.manage-permissions">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => setShowOverrideModal(true)}
              >
                New
              </button>
            </PermissionGuard>
          </div>

          <div className="ud-role-list">
            {user.permissionOverrides.map(o => (
              <div key={o.id} className="ud-role-item">
                <div className="ud-role-item-info">
                  <div className="ud-override-head">
                    <span className={`status-badge ${o.overrideType === 'grant' ? 'active' : 'danger'}`}>
                      {o.overrideType}
                    </span>
                    <span className="ud-role-item-title">{o.permissionName}</span>
                    <span className="ud-code">{moduleMenuTitle(o.module)}</span>
                  </div>
                  {(o.reason || o.expiresAt) && (
                    <div className="ud-role-item-sub">
                      {o.reason && <span>{o.reason}</span>}
                      {o.expiresAt && (
                        <span className="ud-expiry-text">
                          <Clock size={11} /> Expires {new Date(o.expiresAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <PermissionGuard permission="users.manage-permissions">
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--danger"
                    onClick={() => handleRemoveOverride(o.id, o.permissionName)}
                  >
                    Remove
                  </button>
                </PermissionGuard>
              </div>
            ))}
            {user.permissionOverrides.length === 0 && (
              <p className="ud-empty-note">No overrides — permissions come from assigned roles only.</p>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Full-Width Card: Effective Permissions */}
      <EffectivePermissionsGrouped user={user} />

      {/* Add Override Modal */}
      {showOverrideModal && (
        <AddOverrideModal
          userId={user.id}
          permsByModule={permsData?.data ?? {}}
          existingOverrides={user.permissionOverrides.map(o => o.permissionCode)}
          onClose={() => setShowOverrideModal(false)}
          onSuccess={() => { setShowOverrideModal(false); onRefresh(); refreshAuth(); }}
        />
      )}
    </div>
  );
}

/* ─── Add Override Modal ──────────────────── */

function AddOverrideModal({
  userId, permsByModule, existingOverrides, onClose, onSuccess,
}: {
  userId: string;
  permsByModule: Record<string, { code: string; name: string; action: string; description: string | null }[]>;
  existingOverrides: string[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [addOverride, { isLoading }] = useAddPermissionOverrideMutation();
  const [selectedPerm, setSelectedPerm] = useState('');
  const [overrideType, setOverrideType] = useState<'grant' | 'revoke'>('grant');
  const [reason, setReason] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [searchFilter, setSearchFilter] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPerm) return;
    try {
      await addOverride({
        userId,
        permissionCode: selectedPerm,
        overrideType,
        reason: reason || undefined,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : undefined,
      }).unwrap();
      toast.success(`Permission override added`);
      onSuccess();
    } catch (err: unknown) {
      const msg = (err as { data?: { errors?: { message: string }[] } })?.data?.errors?.[0]?.message;
      toast.error(msg || 'Failed to add override');
    }
  };

  // Filter permissions (by menu name, section, permission name, or code) & sort by menu order
  const existingSet = new Set(existingOverrides);
  const q = searchFilter.trim().toLowerCase();
  const orderedModuleKeys = sortByMenuOrder(Object.keys(permsByModule));
  const filteredModules = orderedModuleKeys
    .map((module) => {
      const menuTitle = moduleMenuTitle(module);
      const menuMatches = Boolean(q) && (menuTitle.toLowerCase().includes(q) || module.toLowerCase().includes(q));
      const perms = (permsByModule[module] ?? []).filter(
        (p) =>
          !existingSet.has(p.code) &&
          (!q ||
            menuMatches ||
            p.code.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q)),
      );
      return { module, menuTitle, perms };
    })
    .filter((m) => m.perms.length > 0);

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ud-ov-title">
        <div className="ud-modal-head">
          <div>
            <h2 id="ud-ov-title">Add Permission Override</h2>
            <p>Grant or revoke a specific permission for this user</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="ud-modal-form">
          <div className="ud-modal-body">
            {/* Override Type */}
            <div className="ud-ov-field">
              <label>Override Type</label>
              <div className="ud-ov-seg">
                <button
                  type="button"
                  className={`ud-ov-seg-btn ${overrideType === 'grant' ? 'is-grant' : ''}`}
                  onClick={() => setOverrideType('grant')}
                >
                  Grant
                </button>
                <button
                  type="button"
                  className={`ud-ov-seg-btn ${overrideType === 'revoke' ? 'is-revoke' : ''}`}
                  onClick={() => setOverrideType('revoke')}
                >
                  Revoke
                </button>
              </div>
              <span className="ud-ov-hint">
                {overrideType === 'grant'
                  ? 'Grant this permission even if it is not included in any assigned role.'
                  : 'Revoke this permission even if it is granted by an assigned role.'}
              </span>
            </div>

            {/* Permission Picker */}
            <div className="ud-ov-field">
              <div className="ud-ov-label-row">
                <label>Permission</label>
                {selectedPerm && (
                  <span className={`ud-ov-selected-chip ${overrideType === 'revoke' ? 'is-revoke' : ''}`}>
                    {selectedPerm}
                  </span>
                )}
              </div>
              <input
                type="text"
                className="ud-ov-input"
                placeholder="Search by menu, permission name, or code…"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
              />
              <div className="ud-ov-picker">
                {filteredModules.length === 0 ? (
                  <p className="ud-ov-empty">
                    {searchFilter ? 'No matching permissions found.' : 'All permissions are already overridden.'}
                  </p>
                ) : (
                  filteredModules.map(({ module, menuTitle, perms }) => (
                    <div key={module} className="ud-ov-group">
                      <div className="ud-ov-group-head">{menuTitle}</div>
                      {perms.map((p) => {
                        const isSel = selectedPerm === p.code;
                        return (
                          <label
                            key={p.code}
                            className={`ud-ov-option ${isSel ? 'is-selected' : ''} ${isSel && overrideType === 'revoke' ? 'is-revoke' : ''}`}
                          >
                            <input
                              type="radio"
                              name="permCode"
                              value={p.code}
                              checked={isSel}
                              onChange={() => setSelectedPerm(p.code)}
                            />
                            <span className="ud-ov-opt-name">{p.name}</span>
                            <span className="ud-ov-opt-code">{p.code}</span>
                          </label>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Reason & Expiry (2-Column) */}
            <div className="ud-ov-row">
              <div className="ud-ov-field">
                <label>Reason (optional)</label>
                <input
                  type="text"
                  className="ud-ov-input"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g., Temporary cover for leave"
                />
              </div>
              <div className="ud-ov-field">
                <label>Expires At (optional)</label>
                <input
                  type="date"
                  className="ud-ov-input"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  min={formatLocalIsoDate()}
                />
                <span className="ud-ov-hint">Leave empty for permanent override</span>
              </div>
            </div>
          </div>

          <div className="ud-modal-footer">
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose} disabled={isLoading}>
              Cancel
            </button>
            <button
              type="submit"
              className={`pms-act-btn ${overrideType === 'revoke' ? 'pms-act-btn--danger' : 'pms-act-btn--primary'}`}
              disabled={isLoading || !selectedPerm}
            >
              {isLoading ? 'Adding…' : overrideType === 'revoke' ? 'Revoke Permission' : 'Grant Permission'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ─── Effective Permissions Grouped ────────── */

// Kept in sync with the same hierarchy used in the Role editor (RolesPage.tsx):
// a Property has Floors, and each Floor has Units. Billing has Meters and Charge Categories.
const EFF_NESTED_MODULES: Record<string, string[]> = {
  properties: ['floor'],
  floor: ['unit'],
  billing: ['meter', 'charge-category'],
};
const EFF_CHILD_MODULES = new Set(Object.values(EFF_NESTED_MODULES).flat());

function EffectivePermissionsGrouped({ user }: { user: UserDetail }) {
  const [expandedModules, setExpandedModules] = useState<Set<string>>(new Set());
  const [permSearch, setPermSearch] = useState('');

  // Build override lookup by permission code
  const overrideMap = new Map(user.permissionOverrides.map(o => [o.permissionCode, o]));
  const roleNames = user.roles.map(r => r.name);

  type PermEntry = {
    code: string;
    action: string;
    source: string;
    isRevoked: boolean;
    expiresAt: string | null;
  };

  const moduleMap = new Map<string, PermEntry[]>();
  const q = permSearch.trim().toLowerCase();

  for (const code of user.effectivePermissions) {
    const dotIdx = code.indexOf('.');
    const module = dotIdx > 0 ? code.substring(0, dotIdx) : 'general';
    const action = dotIdx > 0 ? code.substring(dotIdx + 1) : code;
    const menuTitle = moduleMenuTitle(module);
    if (q && !code.toLowerCase().includes(q) && !module.toLowerCase().includes(q) && !action.toLowerCase().includes(q) && !menuTitle.toLowerCase().includes(q)) continue;

    const override = overrideMap.get(code);
    let source: string;
    if (override?.overrideType === 'grant') {
      source = 'override (grant)';
    } else {
      source = roleNames.length > 0 ? roleNames.join(', ') : 'inherited';
    }

    if (!moduleMap.has(module)) moduleMap.set(module, []);
    moduleMap.get(module)!.push({
      code,
      action,
      source,
      isRevoked: false,
      expiresAt: override?.expiresAt ?? null,
    });
  }

  for (const o of user.permissionOverrides) {
    if (o.overrideType === 'revoke') {
      const dotIdx = o.permissionCode.indexOf('.');
      const module = dotIdx > 0 ? o.permissionCode.substring(0, dotIdx) : 'general';
      const action = dotIdx > 0 ? o.permissionCode.substring(dotIdx + 1) : o.permissionCode;
      const menuTitle = moduleMenuTitle(module);
      if (q && !o.permissionCode.toLowerCase().includes(q) && !module.toLowerCase().includes(q) && !action.toLowerCase().includes(q) && !menuTitle.toLowerCase().includes(q)) continue;

      if (!moduleMap.has(module)) moduleMap.set(module, []);
      moduleMap.get(module)!.push({
        code: o.permissionCode,
        action,
        source: 'override (revoke)',
        isRevoked: true,
        expiresAt: o.expiresAt,
      });
    }
  }

  const sortedModuleKeys = sortByMenuOrder([...moduleMap.keys()]);
  const sortedModules: [string, PermEntry[]][] = sortedModuleKeys.map((k) => [k, moduleMap.get(k)!]);
  const topModules = sortedModules.filter(([module]) => !EFF_CHILD_MODULES.has(module));
  const allExpanded = sortedModules.length > 0 && sortedModules.every(([m]) => expandedModules.has(m));

  const toggleModule = (mod: string) => {
    setExpandedModules(prev => {
      const next = new Set(prev);
      if (next.has(mod)) next.delete(mod);
      else next.add(mod);
      return next;
    });
  };

  const toggleAll = () => {
    if (allExpanded) {
      setExpandedModules(new Set());
    } else {
      setExpandedModules(new Set(sortedModules.map(([m]) => m)));
    }
  };

  const renderModule = (module: string, perms: PermEntry[], depth = 0) => {
    const isExpanded = Boolean(q) || expandedModules.has(module);
    const grantedCount = perms.filter(p => !p.isRevoked).length;
    const revokedCount = perms.filter(p => p.isRevoked).length;
    const children = EFF_NESTED_MODULES[module] ?? [];
    const label = moduleLabel(module);
    const section = depth === 0 ? moduleSection(module) : undefined;
    const showSection = Boolean(section && section.toLowerCase() !== label.toLowerCase());

    return (
      <div key={module} className={depth > 0 ? 'ud-eff-submodule' : 'ud-eff-module'}>
        <button
          type="button"
          className="ud-eff-module-header"
          onClick={() => toggleModule(module)}
        >
          <span className="ud-eff-expand">{isExpanded ? '▾' : '▸'}</span>
          <span className="ud-eff-module-title">
            {showSection && (
              <>
                <span className="ud-eff-module-section">{section}</span>
                <span className="ud-eff-module-sep" aria-hidden="true">›</span>
              </>
            )}
            <span className="ud-eff-module-name">{label}</span>
          </span>
          <span className="ud-eff-module-count">
            {grantedCount}
            {revokedCount > 0 && <span className="revoked-count"> · {revokedCount} revoked</span>}
          </span>
        </button>
        {isExpanded && (
          <div className="ud-eff-module-body">
            <div className="ud-eff-perm-list">
              {perms.map(p => (
                <div
                  key={p.code}
                  className={`ud-eff-perm-row ${p.isRevoked ? 'is-revoked' : ''}`}
                >
                  <span className={`ud-eff-perm-action ${p.isRevoked ? 'strikethrough' : ''}`}>
                    {p.action}
                  </span>
                  <span className="ud-eff-perm-source">{p.source}</span>
                  {p.expiresAt && (
                    <span className="ud-expiry-text" title={`Expires ${new Date(p.expiresAt).toLocaleDateString()}`}>
                      <Clock size={11} /> {new Date(p.expiresAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
              ))}
            </div>
            {children.map((childModule) => {
              const childPerms = moduleMap.get(childModule);
              return childPerms ? renderModule(childModule, childPerms, depth + 1) : null;
            })}
          </div>
        )}
      </div>
    );
  };

  const hasAny = user.effectivePermissions.length > 0 || user.permissionOverrides.some(o => o.overrideType === 'revoke');

  return (
    <div className="ud-card ud-eff-card">
      <div className="ud-card-head ud-eff-head">
        <div className="ud-card-head-left">
          <h4>Effective Permissions</h4>
          <span className="ud-count-pill">{user.effectivePermissions.length}</span>
        </div>
        {hasAny && (
          <div className="ud-eff-tools">
            <input
              type="text"
              className="ud-eff-search"
              placeholder="Filter permissions…"
              value={permSearch}
              onChange={(e) => setPermSearch(e.target.value)}
            />
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={toggleAll}
            >
              {allExpanded ? 'Collapse All' : 'Expand All'}
            </button>
          </div>
        )}
      </div>

      {!hasAny ? (
        <p className="ud-empty-note">No effective permissions.</p>
      ) : topModules.length === 0 ? (
        <p className="ud-empty-note">No permissions matching “{permSearch}”.</p>
      ) : (
        <div className="ud-eff-grid">
          {topModules.map(([module, perms]) => renderModule(module, perms))}
        </div>
      )}
    </div>
  );
}

/* ─── Security Tab ─────────────────────────── */

function SecurityTab({ user, onRefresh }: { user: UserDetail; onRefresh: () => void }) {
  const confirmDialog = useConfirm();
  const [deactivateUser] = useDeactivateUserMutation();
  const [reactivateUser] = useReactivateUserMutation();
  const [adminResetPwd] = useAdminResetPasswordMutation();
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [deactivateReason, setDeactivateReason] = useState('');
  const [showDeactivate, setShowDeactivate] = useState(false);

  const handleResetPassword = async () => {
    if (!(await confirmDialog(`Reset password for ${user.email}? They will be forced to change it on next login.`))) return;
    try {
      const result = await adminResetPwd(user.id).unwrap();
      setTempPassword(result.data.temporaryPassword);
      toast.success('Password reset');
    } catch (err: unknown) {
      const e = err as { data?: { errors?: { message: string }[] } };
      toast.error(e.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const handleDeactivate = async () => {
    try {
      await deactivateUser({ id: user.id, reason: deactivateReason || 'Admin action' }).unwrap();
      toast.success('User deactivated');
      setShowDeactivate(false);
      onRefresh();
    } catch { toast.error('Failed'); }
  };

  const handleReactivate = async () => {
    if (!(await confirmDialog(`Reactivate ${user.email}?`))) return;
    try {
      await reactivateUser(user.id).unwrap();
      toast.success('User reactivated');
      onRefresh();
    } catch { toast.error('Failed'); }
  };

  return (
    <div className="ud-sec-grid">
      {/* Left Card: Security Actions */}
      <div className="ud-card ud-sec-card">
        <div className="ud-card-head">
          <h4>Account Actions</h4>
        </div>

        <div className="ud-sec-list">
          {/* Reset Password */}
          <div className="ud-sec-item">
            <div className="ud-sec-item-info">
              <div className="ud-sec-item-title">Reset Password</div>
              <p className="ud-sec-item-desc">
                Generate a temporary password. The user will be forced to change it on next login.
              </p>
            </div>
            <PermissionGuard permission="users.update">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--accent-soft"
                onClick={handleResetPassword}
              >
                Reset Password
              </button>
            </PermissionGuard>
          </div>

          {tempPassword && (
            <div className="ud-temp-pwd-box">
              <div className="ud-temp-pwd-head">
                <AlertTriangle size={14} />
                <span>Temporary Password</span>
              </div>
              <div className="ud-temp-pwd-row">
                <code className="ud-temp-pwd-code">{tempPassword}</code>
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  onClick={() => {
                    navigator.clipboard.writeText(tempPassword);
                    toast.success('Copied!');
                  }}
                >
                  Copy
                </button>
              </div>
              <p className="ud-temp-pwd-note">
                Copy this now — it will not be shown again. The user must change it on next login.
              </p>
            </div>
          )}

          {/* Deactivate / Reactivate */}
          <div className="ud-sec-item">
            <div className="ud-sec-item-info">
              <div className="ud-sec-item-title">
                {user.isActive ? 'Deactivate Account' : 'Reactivate Account'}
              </div>
              <p className="ud-sec-item-desc">
                {user.isActive
                  ? 'Prevent this user from logging in and revoke all active sessions.'
                  : 'Re-enable this user account so they can sign in again.'}
              </p>
            </div>
            <PermissionGuard permission="users.deactivate">
              {user.isActive ? (
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--danger"
                  onClick={() => setShowDeactivate(true)}
                >
                  Deactivate
                </button>
              ) : (
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  onClick={handleReactivate}
                >
                  Reactivate
                </button>
              )}
            </PermissionGuard>
          </div>
        </div>
      </div>

      {/* Right Card: Authentication & Account Info */}
      <div className="ud-card ud-sec-card">
        <div className="ud-card-head">
          <h4>Authentication & Account</h4>
        </div>
        <div className="ud-info-rows">
          <div className="detail-row">
            <span className="detail-label">Account Status</span>
            <span className="detail-value">
              <span className={`status-badge ${user.isActive ? 'active' : 'inactive'}`}>
                {user.isActive ? 'Active' : 'Inactive'}
              </span>
            </span>
          </div>
          <div className="detail-row">
            <span className="detail-label">Multi-Factor Auth</span>
            <span className="detail-value">
              <span className={`status-badge ${user.mfaEnabled ? 'active' : 'inactive'}`}>
                {user.mfaEnabled ? 'Enabled' : 'Disabled'}
              </span>
            </span>
          </div>
          <DetailRow label="Created" value={new Date(user.createdAt).toLocaleString()} />
          <DetailRow label="Last Login" value={user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Never'} />
        </div>
      </div>

      {/* Deactivate Account Modal */}
      {showDeactivate && (
        <div className="ud-modal-overlay" onClick={() => setShowDeactivate(false)}>
          <div
            className="ud-modal-box"
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="ud-deact-title"
          >
            <div className="ud-modal-head">
              <div>
                <h2 id="ud-deact-title">Deactivate Account</h2>
                <p>This will immediately block login and revoke all sessions for {user.email}.</p>
              </div>
              <button
                type="button"
                className="ud-modal-close"
                onClick={() => setShowDeactivate(false)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div className="ud-modal-body">
              <div className="ud-ov-field">
                <label>Reason for deactivation (optional)</label>
                <input
                  type="text"
                  className="ud-ov-input"
                  value={deactivateReason}
                  placeholder="e.g., Employee left the company"
                  onChange={(e) => setDeactivateReason(e.target.value)}
                  autoFocus
                />
              </div>
            </div>
            <div className="ud-modal-footer">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--outline"
                onClick={() => setShowDeactivate(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="pms-act-btn pms-act-btn--danger"
                onClick={handleDeactivate}
              >
                Deactivate
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Helpers ──────────────────────────────── */

function DetailRow({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="detail-row">
      <span className="detail-label">{label}</span>
      <span className="detail-value">{value || '—'}</span>
    </div>
  );
}

/* ─── Avatar Upload ────────────────────────── */

function AvatarUpload({ user, onRefresh }: { user: UserDetail; onRefresh: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadAvatar, { isLoading }] = useUploadAvatarMutation();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be less than 5MB');
      return;
    }

    try {
      await uploadAvatar({ userId: user.id, file }).unwrap();
      toast.success('Avatar updated');
      onRefresh();
    } catch {
      toast.error('Failed to upload avatar');
    }
    // Reset input so same file can be re-selected
    e.target.value = '';
  };

  const initial = (user.firstName || user.email).charAt(0).toUpperCase();
  const canEdit = usePermission('users.update');

  return (
    <div
      className={`user-avatar-lg clickable ${isLoading ? 'uploading' : ''}`}
      onClick={() => canEdit && fileRef.current?.click()}
      title={canEdit ? 'Click to change avatar' : 'Permission required'}
      style={canEdit ? undefined : { cursor: 'not-allowed' }}
    >
      {user.avatarUrl ? (
        <img src={user.avatarUrl} alt={user.firstName} className="avatar-img" />
      ) : (
        initial
      )}
      {canEdit && (
        <div className="avatar-overlay">
          {isLoading ? <Loader2 size={18} className="spin" /> : <Camera size={18} />}
        </div>
      )}
      {canEdit && (
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          style={{ display: 'none' }}
        />
      )}
    </div>
  );
}

/* ─── Activity Tab ─────────────────────────── */

const EVENT_LABELS: Record<string, { label: string; icon: React.ReactNode }> = {
  login_success: { label: 'Login', icon: <CheckCircle2 size={14} style={{ color: 'var(--accent)' }} /> },
  login_failure: { label: 'Failed Login', icon: <XCircle size={14} style={{ color: '#ef4444' }} /> },
  logout: { label: 'Logout', icon: <LogOut size={14} style={{ color: 'var(--text-secondary)' }} /> },
  token_refresh: { label: 'Token Refresh', icon: <RefreshCw size={14} style={{ color: 'var(--accent)' }} /> },
  mfa_enabled: { label: 'MFA Enabled', icon: <Lock size={14} style={{ color: 'var(--accent)' }} /> },
  mfa_disabled: { label: 'MFA Disabled', icon: <Unlock size={14} style={{ color: 'var(--warning)' }} /> },
  mfa_verify_success: { label: 'MFA Verified', icon: <CheckCircle2 size={14} style={{ color: 'var(--accent)' }} /> },
  mfa_verify_failure: { label: 'MFA Failed', icon: <XCircle size={14} style={{ color: '#ef4444' }} /> },
  password_change: { label: 'Password Changed', icon: <KeyRound size={14} style={{ color: 'var(--accent)' }} /> },
  password_reset_request: { label: 'Reset Requested', icon: <Mail size={14} style={{ color: 'var(--accent)' }} /> },
  password_reset_complete: { label: 'Reset Complete', icon: <KeyRound size={14} style={{ color: 'var(--accent)' }} /> },
  account_locked: { label: 'Account Locked', icon: <Lock size={14} style={{ color: '#ef4444' }} /> },
  account_unlocked: { label: 'Account Unlocked', icon: <Unlock size={14} style={{ color: 'var(--accent)' }} /> },
  device_trusted: { label: 'Device Trusted', icon: <Laptop size={14} style={{ color: 'var(--accent)' }} /> },
  device_revoked: { label: 'Device Revoked', icon: <Ban size={14} style={{ color: '#ef4444' }} /> },
  sso_login: { label: 'SSO Login', icon: <Link2 size={14} style={{ color: 'var(--accent)' }} /> },
  ip_blocked: { label: 'IP Blocked', icon: <ShieldAlert size={14} style={{ color: '#ef4444' }} /> },
  permission_override_expired: { label: 'Override Expired', icon: <Clock size={14} style={{ color: 'var(--warning)' }} /> },
};

function ActivityTab({ userId }: { userId: string }) {
  const [page, setPage] = useState(1);
  const limit = 25;
  const { data, isLoading } = useGetAuditLogsQuery({
    userId,
    page: String(page),
    limit: String(limit),
  });

  const logs = data?.data ?? [];
  const meta = data?.meta ?? { total: 0, page: 1, totalPages: 1 };
  const totalCount = meta.total ?? logs.length;
  const totalPages = Math.max(1, meta.totalPages || Math.ceil(totalCount / limit));
  const startItem = totalCount === 0 ? 0 : (page - 1) * limit + 1;
  const endItem = Math.min(page * limit, totalCount);

  return (
    <div className="user-detail-section">
      <div className="section-header">
        <h3>Auth Activity Log</h3>
        <span className="text-muted text-small">
          {totalCount} event{totalCount === 1 ? '' : 's'}
        </span>
      </div>

      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : (
        <div className="audit-table-container">
          <TableScrollWrapper>
            <table className="audit-table billing-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Status</th>
                  <th>IP Address</th>
                  <th>Device</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '40px' }} className="text-muted">
                      No activity recorded for this user
                    </td>
                  </tr>
                ) : (
                  logs.map((log: Record<string, unknown>) => {
                    const evtInfo = EVENT_LABELS[log.eventType as string] ?? {
                      label: String(log.eventType),
                      icon: <FileText size={14} style={{ color: 'var(--accent)' }} />,
                    };
                    const ua = String(log.userAgent || '');
                    const deviceLabel = formatUserAgent(ua);
                    return (
                      <tr key={log.id as string}>
                        <td data-label="Event">
                          <span className="activity-event">
                            <span style={{ display: 'inline-flex', alignItems: 'center' }}>{evtInfo.icon}</span>
                            <span>{evtInfo.label}</span>
                          </span>
                        </td>
                        <td data-label="Status">
                          <span className={`status-badge ${log.status === 'success' ? 'active' : 'danger'}`}>
                            {String(log.status)}
                          </span>
                        </td>
                        <td data-label="IP Address" className="text-mono text-small">{formatIpAddress(log.ipAddress)}</td>
                        <td data-label="Device" className="text-small text-muted" title={ua || undefined}>{deviceLabel}</td>
                        <td data-label="Time" className="text-small text-muted">
                          {new Date(log.createdAt as string).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </TableScrollWrapper>

          {totalCount > 25 && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {startItem}–{endItem} of {totalCount}
                </span>
              </div>

              <div className="page-btns">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  title="Next page"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
