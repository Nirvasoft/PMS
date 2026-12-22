import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, getAriaSort, type SortOrder } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef, type TableSettingsApi } from '../../../components/common/TableSettings';
import { useState, useEffect, useMemo } from 'react';
import {
  useGetUsersQuery,
  useCreateUserMutation,
  useGetInvitationsQuery,
  useSendInvitationMutation,
  useRevokeInvitationMutation,
  useGetRolesQuery,
  useGetPositionsQuery,
  useGetDepartmentTreeQuery,
  type DepartmentNode,
} from '../../../store/api/usersApi';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { useConfirm } from '../../../components/DialogProvider';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAppSelector } from '../../../store';
import toast from 'react-hot-toast';
import { Undo2, Users, ChevronLeft, ChevronRight, X, Copy, Check } from 'lucide-react';
import { BulkImportTab } from './BulkImportTab';

type UserColKey = 'user' | 'email' | 'phone' | 'status' | 'lastLogin' | 'employeeId' | 'roles';
const USER_COLUMNS: TableColumnDef[] = [
  { key: 'user', label: 'User', required: true },
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'status', label: 'Status' },
  { key: 'lastLogin', label: 'Last Login' },
  { key: 'employeeId', label: 'Employee ID', defaultHidden: true },
  { key: 'roles', label: 'Roles', defaultHidden: true },
];

type InviteColKey = 'email' | 'role' | 'status' | 'expires' | 'invitedBy';
const INVITE_COLUMNS: TableColumnDef[] = [
  { key: 'email', label: 'Email', required: true },
  { key: 'role', label: 'Role' },
  { key: 'status', label: 'Status' },
  { key: 'expires', label: 'Expires' },
  { key: 'invitedBy', label: 'Invited By' },
];

function flattenDepartments(nodes: DepartmentNode[], depth = 0): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  for (const n of nodes) {
    out.push({ value: n.id, label: depth > 0 ? `${'— '.repeat(depth)}${n.name}` : n.name });
    if (n.children?.length) {
      out.push(...flattenDepartments(n.children, depth + 1));
    }
  }
  return out;
}

export default function UsersPage() {
  const navigate = useNavigate();
  const isSuperAdmin = useAppSelector((s) => s.auth.user?.roles?.includes('Super Admin') ?? false);
  const [searchParams] = useSearchParams();
  const urlSearch = searchParams.get('search') || '';
  const [tab, setTab] = useState<'users' | 'invitations' | 'import'>('users');
  const [search, setSearch] = useState(urlSearch);
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (urlSearch) {
      setTab('users');
      setSearch(urlSearch);
      setPage(1);
    }
  }, [urlSearch]);
  const pageSize = 25;
  const [userSortKey, setUserSortKey] = useState<'employeeId' | 'fullName' | 'email' | 'phone' | null>(null);
  const [userSortOrder, setUserSortOrder] = useState<SortOrder | null>(null);
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'true' | 'false'>('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [lastInvite, setLastInvite] = useState<{ url: string; email: string } | null>(null);

  const handleToggleUserSort = (key: 'employeeId' | 'fullName' | 'email' | 'phone') => {
    if (userSortKey !== key) {
      setUserSortKey(key);
      setUserSortOrder('asc');
    } else if (userSortOrder === 'asc') {
      setUserSortOrder('desc');
    } else {
      setUserSortKey(null);
      setUserSortOrder(null);
    }
    setPage(1);
  };

  const queryParams: Record<string, string> = {
    search,
    page: String(page),
    limit: String(pageSize),
    ...(roleFilter ? { roleId: roleFilter } : {}),
    ...(statusFilter ? { isActive: statusFilter } : {}),
    ...(departmentFilter ? { departmentId: departmentFilter } : {}),
    ...(userSortKey && userSortOrder ? { sort: userSortKey, order: userSortOrder } : {}),
  };

  const { data, isLoading } = useGetUsersQuery(queryParams);
  const { data: rolesListData } = useGetRolesQuery(undefined, { skip: tab !== 'users' });
  const { data: deptTreeData } = useGetDepartmentTreeQuery(undefined, { skip: tab !== 'users' });
  const { data: invitesData, isLoading: invitesLoading } = useGetInvitationsQuery(undefined, {
    skip: tab !== 'invitations',
  });
  const users = data?.data ?? [];
  const roleOptions = useMemo(() => {
    const all = rolesListData?.data ?? [];
    return isSuperAdmin ? all : all.filter((r) => r.name !== 'Super Admin');
  }, [rolesListData?.data, isSuperAdmin]);
  const divisionOptions = useMemo(
    () => flattenDepartments(deptTreeData?.data ?? []),
    [deptTreeData?.data],
  );
  const userFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'roleId',
      label: 'Role',
      options: roleOptions.map((r) => ({ value: r.id, label: r.name })),
    },
    {
      key: 'isActive',
      label: 'Status',
      options: [
        { value: 'true', label: 'Active' },
        { value: 'false', label: 'Inactive' },
      ],
    },
    ...(divisionOptions.length > 0
      ? [{ key: 'departmentId', label: 'Division', options: divisionOptions }]
      : []),
  ], [roleOptions, divisionOptions]);
  const meta = data?.meta;
  const invitationsCount = invitesData?.data?.length;
  const userTableSettings = useTableSettings('users.list', USER_COLUMNS);
  const inviteTableSettings = useTableSettings('users.invitations', INVITE_COLUMNS);
  const visibleUserCols = userTableSettings.visibleKeys as UserColKey[];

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
              <Users size={22} />
            </div>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>User Management</h1>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
                {tab === 'invitations' ? (
                  invitesLoading && invitationsCount === undefined
                    ? <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />
                    : `${invitationsCount ?? 0} total`
                ) : (
                  meta
                    ? `${meta.total} total`
                    : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />
                )}
              </p>
            </div>
          </div>
          <div className="page-actions pms-action-bar">
            {tab !== 'import' && (
              <PermissionGuard permission="users.create">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--primary"
                  onClick={() => (tab === 'invitations' ? setShowInviteModal(true) : setShowCreate(true))}
                  id={tab === 'invitations' ? 'invite-user-btn' : 'create-user-btn'}
                >
                  New
                </button>
              </PermissionGuard>
            )}
            {tab === 'users' && <TableSettingsButton settings={userTableSettings} />}
            {tab === 'invitations' && <TableSettingsButton settings={inviteTableSettings} />}
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={() => navigate('/dashboard')}
              title="Close and return to Dashboard"
            >
              Close
            </button>
          </div>
        </div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>
          Users
        </button>
        <button className={`tab ${tab === 'invitations' ? 'active' : ''}`} onClick={() => setTab('invitations')}>
          Invitations
        </button>
        <button className={`tab ${tab === 'import' ? 'active' : ''}`} onClick={() => setTab('import')}>
          Bulk Import
        </button>
      </div>

      {tab === 'invitations' && (
        <InvitationsTab
          lastInvite={lastInvite}
          onDismissLastInvite={() => setLastInvite(null)}
          tableSettings={inviteTableSettings}
        />
      )}
      {tab === 'import' && <BulkImportTab onViewUsers={() => { setSearch(''); setPage(1); setTab('users'); }} />}
      {tab === 'users' && (
        <>
        {/* Toolbar Row */}
        <div className="users-toolbar">
          <SearchInput
            id="user-search"
            value={search}
            onChange={(val) => { setSearch(val); setPage(1); }}
          />
          <AddFilterBar
            fields={userFilterFields}
            values={{
              roleId: roleFilter,
              isActive: statusFilter,
              departmentId: departmentFilter,
            }}
            onChange={(key, value) => {
              if (key === 'roleId') setRoleFilter(value);
              else if (key === 'isActive') setStatusFilter(value as '' | 'true' | 'false');
              else if (key === 'departmentId') setDepartmentFilter(value);
              setPage(1);
            }}
            onClearAll={() => {
              setRoleFilter('');
              setStatusFilter('');
              setDepartmentFilter('');
              setPage(1);
            }}
          />
        </div>

        {/* Users Table */}
        {isLoading ? (
          <TableSkeleton columns={Math.max(visibleUserCols.length, 1)} rows={5} />
        ) : (
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="users-table">
                <thead>
                  <tr>
                    {visibleUserCols.map((col) => {
                      if (col === 'employeeId') {
                        const ord = userSortKey === 'employeeId' ? userSortOrder : null;
                        return (
                          <th key={col} style={{ width: 130 }} aria-sort={getAriaSort(ord)}>
                            <SortHeaderButton label="Employee ID" order={ord} onClick={() => handleToggleUserSort('employeeId')} />
                          </th>
                        );
                      }
                      if (col === 'user') {
                        const ord = userSortKey === 'fullName' ? userSortOrder : null;
                        return (
                          <th key={col} style={{ minWidth: 180 }} aria-sort={getAriaSort(ord)}>
                            <SortHeaderButton label="User" order={ord} onClick={() => handleToggleUserSort('fullName')} />
                          </th>
                        );
                      }
                      if (col === 'email') {
                        const ord = userSortKey === 'email' ? userSortOrder : null;
                        return (
                          <th key={col} style={{ minWidth: 200 }} aria-sort={getAriaSort(ord)}>
                            <SortHeaderButton label="Email" order={ord} onClick={() => handleToggleUserSort('email')} />
                          </th>
                        );
                      }
                      if (col === 'phone') {
                        const ord = userSortKey === 'phone' ? userSortOrder : null;
                        return (
                          <th key={col} style={{ width: 140 }} aria-sort={getAriaSort(ord)}>
                            <SortHeaderButton label="Phone" order={ord} onClick={() => handleToggleUserSort('phone')} />
                          </th>
                        );
                      }
                      if (col === 'roles') return <th key={col} style={{ minWidth: 200 }}>Roles</th>;
                      if (col === 'status') return <th key={col} style={{ width: 110 }}>Status</th>;
                      return <th key={col} style={{ width: 130 }}>Last Login</th>;
                    })}
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={user.id}>
                      {visibleUserCols.map((col) => {
                        if (col === 'employeeId') {
                          return (
                            <td key={col} data-label="Employee ID">
                              {user.employeeId ? <span className="ud-code">{user.employeeId}</span> : <span className="text-muted">—</span>}
                            </td>
                          );
                        }
                        if (col === 'user') {
                          return (
                            <td key={col} data-label="User">
                              <Link to={`/admin/users/${user.id}`} className="user-cell-name user-name-link">
                                {user.fullName}
                              </Link>
                            </td>
                          );
                        }
                        if (col === 'email') {
                          return (
                            <td key={col} data-label="Email" className="text-muted text-small">
                              {user.email || '—'}
                            </td>
                          );
                        }
                        if (col === 'phone') {
                          return (
                            <td key={col} data-label="Phone" className="text-muted text-small">
                              {user.phone || user.mobile || '—'}
                            </td>
                          );
                        }
                        if (col === 'roles') {
                          return (
                            <td key={col} data-label="Roles">
                              <div className="role-chips">
                                {user.roles.map((r) => (
                                  <span key={r.id} className="role-chip">{r.name}</span>
                                ))}
                              </div>
                            </td>
                          );
                        }
                        if (col === 'status') {
                          return (
                            <td key={col} data-label="Status">
                              <span className={`status-badge ${user.isActive ? 'active' : 'inactive'}`}>
                                {user.isActive ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                          );
                        }
                        return (
                          <td key={col} data-label="Last Login" className="text-muted text-small">
                            {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleDateString() : 'Never'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {users.length === 0 && (
                    <tr><td colSpan={Math.max(visibleUserCols.length, 1)} style={{ textAlign: 'center', padding: '40px' }} className="text-muted">No users found</td></tr>
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>

            {/* Pagination Toolbar */}
            {meta && meta.total > 25 && (
              <div className="users-pagination positions-pagination billing-pagination">
                <div className="pagination-left">
                  <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
                </div>

                <div className="page-btns">
                  <button
                    disabled={page === 1}
                    onClick={() => setPage((p) => p - 1)}
                    title="Previous page"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="page-num-display">
                    Page {page} of {meta.totalPages}
                  </span>
                  <button
                    disabled={page >= meta.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    title="Next page"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        </>
      )}

      {/* Create User Modal */}
      {showCreate && <CreateUserModal onClose={() => setShowCreate(false)} />}

      {/* Invite User Modal */}
      {showInviteModal && (
        <InviteUserModal
          onClose={() => setShowInviteModal(false)}
          onInvited={(url, email) => {
            setLastInvite({ url, email });
            setShowInviteModal(false);
          }}
        />
      )}
    </div>
  );
}

function CreateUserModal({ onClose }: { onClose: () => void }) {
  const isSuperAdmin = useAppSelector((s) => s.auth.user?.roles?.includes('Super Admin') ?? false);
  const [createUser, { isLoading }] = useCreateUserMutation();
  const { data: rolesData } = useGetRolesQuery();
  const assignableRoles = useMemo(() => {
    const all = rolesData?.data ?? [];
    return isSuperAdmin ? all : all.filter((r) => r.name !== 'Super Admin' && r.canAssign !== false);
  }, [rolesData?.data, isSuperAdmin]);
  const { data: positionsData } = useGetPositionsQuery();
  const positions = positionsData?.data || [];
  const [form, setForm] = useState({
    email: '',
    firstName: '',
    lastName: '',
    jobTitle: '',
    positionId: '',
    roleIds: [] as string[],
  });
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [emailServerError, setEmailServerError] = useState('');

  const emailTrimmed = form.email.trim();
  const isFirstNameInvalid = hasAttemptedSubmit && !form.firstName.trim();
  const isLastNameInvalid = hasAttemptedSubmit && !form.lastName.trim();
  const isEmailEmpty = hasAttemptedSubmit && !emailTrimmed;
  const isEmailFormatInvalid = hasAttemptedSubmit && !!emailTrimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrimmed);
  const isEmailInvalid = isEmailEmpty || isEmailFormatInvalid || !!emailServerError;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    setEmailServerError('');

    const missingFirst = !form.firstName.trim();
    const missingLast = !form.lastName.trim();
    const missingEmail = !emailTrimmed;
    const badEmail = !!emailTrimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrimmed);

    if (missingFirst || missingLast || missingEmail) {
      toast.error('Please fill in all required fields');
      return;
    }
    if (badEmail) {
      toast.error('Please enter a valid email address');
      return;
    }

    try {
      await createUser({
        email: emailTrimmed,
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        jobTitle: form.jobTitle || undefined,
        positionId: form.positionId || undefined,
        roleIds: form.roleIds,
      }).unwrap();
      toast.success('User created successfully');
      onClose();
    } catch (err: unknown) {
      const apiErr = err as { data?: { errors?: { message: string; code?: string }[] } };
      const errMsg = apiErr.data?.errors?.[0]?.message || 'Failed to create user';
      const errCode = apiErr.data?.errors?.[0]?.code;
      if (errCode === 'EMAIL_ALREADY_EXISTS' || errMsg.toLowerCase().includes('email')) {
        setEmailServerError(errMsg);
      }
      toast.error(errMsg);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-card">
        <div className="modal-header">
          <h2>Create User</h2>
          <button className="btn-icon" onClick={onClose}>✕</button>
        </div>
        <form onSubmit={handleSubmit} className="modal-body" noValidate>
          <div className="form-row-2">
            <div className="form-group">
              <label>First Name *</label>
              <input
                className={`input-full${isFirstNameInvalid ? ' input-error' : ''}`}
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              />
              {isFirstNameInvalid && <span className="field-error-text">First name is required</span>}
            </div>
            <div className="form-group">
              <label>Last Name *</label>
              <input
                className={`input-full${isLastNameInvalid ? ' input-error' : ''}`}
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              />
              {isLastNameInvalid && <span className="field-error-text">Last name is required</span>}
            </div>
          </div>
          <div className="form-group">
            <label>Email *</label>
            <input
              className={`input-full${isEmailInvalid ? ' input-error' : ''}`}
              type="email"
              value={form.email}
              onChange={(e) => {
                setForm({ ...form, email: e.target.value });
                if (emailServerError) setEmailServerError('');
              }}
            />
            {isEmailEmpty && <span className="field-error-text">Email is required</span>}
            {!isEmailEmpty && isEmailFormatInvalid && <span className="field-error-text">Please enter a valid email address</span>}
            {!isEmailEmpty && !isEmailFormatInvalid && emailServerError && <span className="field-error-text">{emailServerError}</span>}
          </div>
          <div className="form-group">
            <label>Job Title</label>
            <select
              className="input-full"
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
          <div className="form-group">
            <label>Role</label>
            <select className="input-full" value={form.roleIds[0] || ''}
              onChange={(e) => setForm({ ...form, roleIds: e.target.value ? [e.target.value] : [] })}>
              <option value="">— Select Role —</option>
              {assignableRoles.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={isLoading}>
              {isLoading ? 'Creating...' : 'Create User'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}


/* ─── Invite User Modal ────────────────────── */

function InviteUserModal({
  onClose,
  onInvited,
}: {
  onClose: () => void;
  onInvited: (inviteUrl: string, email: string) => void;
}) {
  const isSuperAdmin = useAppSelector((s) => s.auth.user?.roles?.includes('Super Admin') ?? false);
  const { data: rolesData } = useGetRolesQuery({});
  const [sendInvite, { isLoading: sending }] = useSendInvitationMutation();
  const roles = useMemo(() => {
    const all = rolesData?.data || [];
    return isSuperAdmin ? all : all.filter((r) => r.name !== 'Super Admin' && r.canAssign !== false);
  }, [rolesData?.data, isSuperAdmin]);

  const [form, setForm] = useState({ email: '', roleId: '', message: '' });
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const emailTrimmed = form.email.trim();
  const isEmailEmpty = hasAttemptedSubmit && !emailTrimmed;
  const isEmailInvalid = hasAttemptedSubmit && !!emailTrimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrimmed);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    if (!emailTrimmed) {
      toast.error('Please fill in all required fields');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrimmed)) {
      toast.error('Please enter a valid email address');
      return;
    }
    try {
      const res = await sendInvite({
        email: emailTrimmed,
        roleId: form.roleId || undefined,
        message: form.message.trim() || undefined,
      }).unwrap();
      toast.success(`Invitation sent to ${emailTrimmed}`);
      onInvited(res.data.inviteUrl, emailTrimmed);
    } catch (err: unknown) {
      const apiErr = err as { data?: { errors?: { message: string }[] } };
      toast.error(apiErr.data?.errors?.[0]?.message || 'Failed to send invitation');
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-card">
        <div className="modal-header">
          <h2>Invite User</h2>
          <button type="button" className="btn-icon" onClick={onClose}>✕</button>
        </div>
        <form onSubmit={handleSubmit} className="modal-body" noValidate>
          <div className="form-group">
            <label>Email Address *</label>
            <input
              className={`input-full${(isEmailEmpty || isEmailInvalid) ? ' input-error' : ''}`}
              type="email"
              value={form.email}
              placeholder="user@example.com"
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              autoFocus
            />
            {isEmailEmpty && <span className="field-error-text">Email is required</span>}
            {!isEmailEmpty && isEmailInvalid && <span className="field-error-text">Please enter a valid email address</span>}
          </div>

          <div className="form-group">
            <label>Role</label>
            <select
              className="input-full"
              value={form.roleId}
              onChange={(e) => setForm({ ...form, roleId: e.target.value })}
            >
              <option value="">— Select Role —</option>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>

          <div className="form-group">
            <label>Personal Message</label>
            <textarea
              className="input-full"
              rows={3}
              value={form.message}
              placeholder="Welcome to our team!"
              onChange={(e) => setForm({ ...form, message: e.target.value })}
              style={{ resize: 'vertical', minHeight: 74 }}
            />
          </div>

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={sending}>
              {sending ? 'Sending...' : 'Send Invitation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}


/* ─── Invitations Tab ──────────────────────── */

function InvitationsTab({
  lastInvite,
  onDismissLastInvite,
  tableSettings,
}: {
  lastInvite: { url: string; email: string } | null;
  onDismissLastInvite: () => void;
  tableSettings: TableSettingsApi;
}) {
  const visibleCols = tableSettings.visibleKeys as InviteColKey[];
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetInvitationsQuery();
  const [revokeInvite] = useRevokeInvitationMutation();
  const invitations = data?.data || [];

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'pending' | 'accepted' | 'expired'>('');
  const [emailSortOrder, setEmailSortOrder] = useState<SortOrder | null>(null);
  const [copied, setCopied] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const handleToggleEmailSort = () => {
    setEmailSortOrder((prev) => (prev === null ? 'asc' : prev === 'asc' ? 'desc' : null));
    setPage(1);
  };

  const inviteFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'status',
      label: 'Status',
      options: [
        { value: 'pending', label: 'Pending' },
        { value: 'accepted', label: 'Accepted' },
        { value: 'expired', label: 'Expired' },
      ],
    },
  ], []);

  const getStatusKey = (inv: (typeof invitations)[number]): 'accepted' | 'expired' | 'pending' => {
    if (inv.acceptedAt) return 'accepted';
    if (new Date(inv.expiresAt) < new Date()) return 'expired';
    return 'pending';
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = invitations.filter((inv) => {
      if (statusFilter && getStatusKey(inv) !== statusFilter) return false;
      if (!q) return true;
      return (
        inv.email.toLowerCase().includes(q) ||
        (inv.role?.name || '').toLowerCase().includes(q) ||
        (inv.inviter?.email || '').toLowerCase().includes(q)
      );
    });
    if (!emailSortOrder) return list;
    const mult = emailSortOrder === 'asc' ? 1 : -1;
    return [...list].sort(
      (a, b) => (a.email || '').localeCompare(b.email || '', undefined, { sensitivity: 'base' }) * mult,
    );
  }, [invitations, search, statusFilter, emailSortOrder]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const activeFilterCount = statusFilter ? 1 : 0;
  const hasFilters = !!search.trim() || activeFilterCount > 0;

  const handleCopyLink = () => {
    if (!lastInvite) return;
    navigator.clipboard.writeText(lastInvite.url);
    setCopied(true);
    toast.success('Invite link copied');
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      {/* Dismissible Invite URL Banner after send */}
      {lastInvite && (
        <div
          className="info-card"
          style={{
            borderLeft: '3px solid var(--accent)',
            padding: '12px 16px',
            marginBottom: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
              Invitation sent to <span style={{ color: 'var(--accent)' }}>{lastInvite.email}</span> — share this link:
            </span>
            <button
              type="button"
              className="btn-icon"
              onClick={onDismissLastInvite}
              title="Dismiss"
              aria-label="Dismiss"
              style={{ width: 26, height: 26, background: 'transparent', border: 'none', color: 'var(--text-muted)' }}
            >
              <X size={15} />
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              className="input-full"
              value={lastInvite.url}
              readOnly
              style={{ fontFamily: 'monospace', fontSize: 12, height: 34 }}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCopyLink}
              style={{ height: 34, padding: '0 12px', display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

      {/* Standard Toolbar Row */}
      <div className="users-toolbar">
        <SearchInput
          id="invitations-search"
          value={search}
          onChange={(val) => { setSearch(val); setPage(1); }}
        />
        <AddFilterBar
          fields={inviteFilterFields}
          values={{ status: statusFilter }}
          onChange={(key, value) => {
            if (key === 'status') setStatusFilter(value as '' | 'pending' | 'accepted' | 'expired');
            setPage(1);
          }}
          onClearAll={() => {
            setStatusFilter('');
            setPage(1);
          }}
        />
      </div>

      {/* Standard Invitations Table */}
      {isLoading ? (
        <TableSkeleton columns={visibleCols.length + 1} rows={5} />
      ) : (
        <div className="users-table-wrap billing-table-wrap">
          <TableScrollWrapper>
            <table className="audit-table billing-table users-table">
              <thead>
                <tr>
                  {visibleCols.map((col) => {
                    if (col === 'email') {
                      return (
                        <th key={col} style={{ minWidth: 220 }} aria-sort={getAriaSort(emailSortOrder)}>
                          <SortHeaderButton
                            label="Email"
                            order={emailSortOrder}
                            onClick={handleToggleEmailSort}
                          />
                        </th>
                      );
                    }
                    if (col === 'role') return <th key={col} style={{ minWidth: 140 }}>Role</th>;
                    if (col === 'status') return <th key={col} style={{ width: 120 }}>Status</th>;
                    if (col === 'expires') return <th key={col} style={{ width: 130 }}>Expires</th>;
                    return <th key={col} style={{ minWidth: 200 }}>Invited By</th>;
                  })}
                  <th className="text-center" style={{ width: 64 }}></th>
                </tr>
              </thead>
              <tbody>
                {paged.length === 0 ? (
                  <tr>
                    <td colSpan={visibleCols.length + 1}>
                      <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)', fontSize: 13 }}>
                        {hasFilters
                          ? 'No invitations match your filters.'
                          : 'No invitations yet. Click "New" to invite a user.'}
                      </div>
                    </td>
                  </tr>
                ) : (
                  paged.map((inv) => {
                    const statusKey = getStatusKey(inv);
                    return (
                      <tr key={inv.id}>
                        {visibleCols.map((col) => {
                          if (col === 'email') return <td key={col} style={{ fontWeight: 500 }}>{inv.email}</td>;
                          if (col === 'role') {
                            return (
                              <td key={col}>
                                {inv.role?.name ? <span className="role-chip">{inv.role.name}</span> : <span className="text-muted">—</span>}
                              </td>
                            );
                          }
                          if (col === 'status') {
                            return (
                              <td key={col}>
                                {statusKey === 'accepted' ? (
                                  <span className="status-badge active">Accepted</span>
                                ) : statusKey === 'expired' ? (
                                  <span className="status-badge inactive">Expired</span>
                                ) : (
                                  <span className="status-badge pending">Pending</span>
                                )}
                              </td>
                            );
                          }
                          if (col === 'expires') {
                            return <td key={col} className="text-small">{new Date(inv.expiresAt).toLocaleDateString()}</td>;
                          }
                          return <td key={col} className="text-small text-muted">{inv.inviter?.email || '—'}</td>;
                        })}
                        <td className="text-center">
                          {!inv.acceptedAt && (
                            <button
                              type="button"
                              className="btn-icon"
                              title="Revoke invitation"
                              style={{ background: 'transparent', border: 'none', boxShadow: 'none', color: 'var(--text-secondary)' }}
                              onClick={async () => {
                                if (!(await confirmDialog(`Revoke invitation for ${inv.email}?`, { danger: true, confirmText: 'Revoke' }))) return;
                                try {
                                  await revokeInvite(inv.id).unwrap();
                                  toast.success('Invitation revoked');
                                } catch {
                                  toast.error('Failed to revoke');
                                }
                              }}
                            >
                              <Undo2 size={16} strokeWidth={2.2} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </TableScrollWrapper>

          {filtered.length > 25 && (
            <div className="users-pagination positions-pagination billing-pagination">
              <div className="pagination-left">
                <span className="page-info">{(currentPage - 1) * 25 + 1}–{Math.min(currentPage * 25, filtered.length)} of {filtered.length}</span>
              </div>

              <div className="page-btns">
                <button
                  disabled={currentPage === 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  disabled={currentPage >= totalPages}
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
    </>
  );
}
