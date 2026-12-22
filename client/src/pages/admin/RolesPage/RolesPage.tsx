import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { SortHeaderButton, getAriaSort, type SortOrder } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Pencil, Trash2, Key, X } from 'lucide-react';
import {
  useGetRolesQuery, useCreateRoleMutation, useUpdateRoleMutation, useDeleteRoleMutation, type RoleItem,
} from '../../../store/api/usersApi';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { useConfirm } from '../../../components/DialogProvider';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import toast from 'react-hot-toast';

type RoleColKey = 'role' | 'description' | 'users' | 'permissions';
const ROLE_COLUMNS: TableColumnDef[] = [
  { key: 'role', label: 'Role', required: true },
  { key: 'description', label: 'Description' },
  { key: 'users', label: 'Users' },
  { key: 'permissions', label: 'Permissions' },
];

export default function RolesPage() {
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetRolesQuery({ includePermissions: false });
  const [deleteRole] = useDeleteRoleMutation();
  const [showCreate, setShowCreate] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleItem | null>(null);
  const [search, setSearch] = useState('');
  const [roleSortKey, setRoleSortKey] = useState<'role' | 'users' | 'permissions' | null>(null);
  const [roleSortOrder, setRoleSortOrder] = useState<SortOrder | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const tableSettings = useTableSettings('roles.list', ROLE_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as RoleColKey[];

  const handleToggleRoleSort = (key: 'role' | 'users' | 'permissions') => {
    if (roleSortKey !== key) {
      setRoleSortKey(key);
      setRoleSortOrder('asc');
    } else if (roleSortOrder === 'asc') {
      setRoleSortOrder('desc');
    } else {
      setRoleSortKey(null);
      setRoleSortOrder(null);
    }
    setPage(1);
  };

  // System roles (e.g. Super Admin) surface first by default; explicit sort orders all roles.
  const roles = useMemo(() => {
    const list = [...(data?.data ?? [])];
    if (roleSortKey && roleSortOrder) {
      const mult = roleSortOrder === 'asc' ? 1 : -1;
      return list.sort((a, b) => {
        if (roleSortKey === 'users') return (a.userCount - b.userCount) * mult;
        if (roleSortKey === 'permissions') return ((a.permissionCount ?? 0) - (b.permissionCount ?? 0)) * mult;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * mult;
      });
    }
    return list.sort((a, b) => {
      if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [data?.data, roleSortKey, roleSortOrder]);

  const filteredRoles = roles.filter((r) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase().trim();
    return (
      r.name.toLowerCase().includes(q) ||
      (r.description || '').toLowerCase().includes(q) ||
      (r.isSystem && 'system'.includes(q))
    );
  });

  const totalPages = Math.max(1, Math.ceil(filteredRoles.length / pageSize));

  useEffect(() => {
    setPage(1);
  }, [search, pageSize]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedRoles = filteredRoles.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const handleDelete = async (id: string, name: string) => {
    if (!(await confirmDialog(`Delete role "${name}"?`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deleteRole(id).unwrap();
      toast.success('Role deleted');
    } catch (err: unknown) {
      const apiErr = err as { data?: { errors?: { message: string }[] } };
      toast.error(apiErr.data?.errors?.[0]?.message || 'Cannot delete role');
    }
  };

  const renderPagination = () => {
    if (filteredRoles.length <= 25) return null;
    return (
      <div className="roles-pagination positions-pagination billing-pagination">
        <div className="pagination-left">
          <span className="page-info">{(currentPage - 1) * 25 + 1}–{Math.min(currentPage * 25, filteredRoles.length)} of {filteredRoles.length}</span>
        </div>

        <div className="page-btns">
          <button
            disabled={currentPage === 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            title="Previous page"
          >
            <ChevronLeft size={15} />
          </button>
          <span className="page-num-display">
            Page {currentPage} of {totalPages}
          </span>
          <button
            disabled={currentPage >= totalPages}
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            title="Next page"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    );
  };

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
              <Key size={22} />
            </div>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Roles & Permissions</h1>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
                {isLoading ? <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} /> : `${filteredRoles.length} total`}
              </p>
            </div>
          </div>
          <div className="page-actions pms-action-bar">
            <PermissionGuard permission="roles.create">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => setShowCreate(true)}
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
      </div>

      {/* Users-style Toolbar with Search Bar */}
      <div className="users-toolbar">
        <SearchInput
          id="role-search"
          value={search}
          onChange={(val) => { setSearch(val); setPage(1); }}
        />
      </div>

      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : (
        <div className="roles-table-wrap positions-table-wrap billing-table-wrap">
          <TableScrollWrapper className="roles-table-scroll positions-table-scroll">
            <table className="audit-table billing-table positions-table roles-table" id="roles-table">
              <thead>
                <tr>
                  {visibleCols.map((col) => {
                    if (col === 'role') {
                      const ord = roleSortKey === 'role' ? roleSortOrder : null;
                      return (
                        <th key={col} style={{ minWidth: 200 }} aria-sort={getAriaSort(ord)}>
                          <SortHeaderButton label="Role" order={ord} onClick={() => handleToggleRoleSort('role')} />
                        </th>
                      );
                    }
                    if (col === 'description') return <th key={col} style={{ minWidth: 260 }}>Description</th>;
                    if (col === 'users') {
                      const ord = roleSortKey === 'users' ? roleSortOrder : null;
                      return (
                        <th key={col} style={{ width: 110 }} aria-sort={getAriaSort(ord)}>
                          <SortHeaderButton label="Users" order={ord} onClick={() => handleToggleRoleSort('users')} />
                        </th>
                      );
                    }
                    const ord = roleSortKey === 'permissions' ? roleSortOrder : null;
                    return (
                      <th key={col} style={{ width: 130 }} aria-sort={getAriaSort(ord)}>
                        <SortHeaderButton label="Permissions" order={ord} onClick={() => handleToggleRoleSort('permissions')} />
                      </th>
                    );
                  })}
                  <th style={{ width: 80, textAlign: 'center' }}></th>
                </tr>
              </thead>
              <tbody>
                {pagedRoles.map((role) => (
                  <tr key={role.id}>
                    {visibleCols.map((col) => {
                      if (col === 'role') {
                        return (
                          <td key={col}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <Link
                                to={`/admin/roles/assign-permission?roleId=${role.id}`}
                                className="user-cell-name user-name-link"
                              >
                                {role.name}
                              </Link>
                              {role.isSystem && <span className="role-chip system">System</span>}
                              {!role.isSystem && role.isOwnRole && (
                                <span className="role-chip" title="Assigned to your account — managed by Super Admin">Your Role</span>
                              )}
                              {!role.isSystem && !role.isOwnRole && role.canManage === false && (
                                <span className="role-chip" title="Contains permissions beyond your role">Locked</span>
                              )}
                            </div>
                          </td>
                        );
                      }
                      if (col === 'description') {
                        return <td key={col} className="text-secondary text-small">{role.description || '—'}</td>;
                      }
                      if (col === 'users') {
                        return <td key={col} className="text-muted text-small">{role.userCount}</td>;
                      }
                      return <td key={col} className="text-muted text-small">{role.permissionCount ?? 0}</td>;
                    })}
                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                        {!role.isSystem && role.canManage !== false && (
                          <PermissionGuard permission="roles.manage">
                            <button
                              type="button"
                              className="btn-icon"
                              title="Edit"
                              onClick={(e) => { e.stopPropagation(); setEditingRole(role); }}
                            >
                              <Pencil size={14} />
                            </button>
                          </PermissionGuard>
                        )}
                        {!role.isSystem && role.canManage !== false && (
                          <PermissionGuard permission="roles.manage">
                            <button
                              type="button"
                              className="btn-icon"
                              title="Delete"
                              style={{ color: 'var(--text-muted)' }}
                              onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = '#f87171'; (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)'; }}
                              onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                              onClick={(e) => { e.stopPropagation(); handleDelete(role.id, role.name); }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </PermissionGuard>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {pagedRoles.length === 0 && (
                  <tr>
                    <td colSpan={visibleCols.length + 1} style={{ textAlign: 'center', padding: '36px 16px' }} className="text-muted">
                      {search.trim() ? 'No roles match your search' : 'No roles found'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableScrollWrapper>

          {renderPagination()}
        </div>
      )}

      {showCreate && <CreateRoleModal onClose={() => setShowCreate(false)} />}
      {editingRole && <EditRoleModal role={editingRole} onClose={() => setEditingRole(null)} />}
    </div>
  );
}

function CreateRoleModal({ onClose }: { onClose: () => void }) {
  const [createRole, { isLoading: creating }] = useCreateRoleMutation();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const nameError = hasAttemptedSubmit && !name.trim() ? 'Role name is required' : '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    const trimmedName = name.trim();
    if (!trimmedName) {
      return;
    }
    try {
      await createRole({ name: trimmedName, description: description.trim(), permissionCodes: [] }).unwrap();
      toast.success('Role created');
      onClose();
    } catch (err: unknown) {
      const apiErr = err as { data?: { errors?: { message: string }[] } };
      toast.error(apiErr.data?.errors?.[0]?.message || 'Failed to create role');
    }
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="role-create-title">
        <div className="ud-modal-head">
          <div>
            <h2 id="role-create-title">Create Role</h2>
            <p>Add a new role and assign permissions afterwards</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="ud-modal-form" noValidate>
          <div className="ud-modal-body">
            <div className="ud-ov-field">
              <label>Role Name *</label>
              <input
                className={`ud-ov-input${nameError ? ' input-error' : ''}`}
                value={name}
                placeholder="e.g., Leasing Manager"
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
              {nameError && <span className="field-error-text">{nameError}</span>}
            </div>
            <div className="ud-ov-field">
              <label>Description</label>
              <input
                className="ud-ov-input"
                value={description}
                placeholder="Brief summary of this role's responsibilities"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
          <div className="ud-modal-footer">
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose} disabled={creating}>
              Cancel
            </button>
            <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={creating}>
              {creating ? 'Creating…' : 'Create Role'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditRoleModal({ role, onClose }: { role: RoleItem; onClose: () => void }) {
  const [updateRole, { isLoading: updating }] = useUpdateRoleMutation();
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? '');
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const isSystem = role.isSystem;

  const nameError = hasAttemptedSubmit && !name.trim() ? 'Role name is required' : '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    const trimmedName = name.trim();
    if (!trimmedName) {
      return;
    }
    try {
      await updateRole({ id: role.id, data: { name: trimmedName, description: description.trim() } }).unwrap();
      toast.success('Role updated');
      onClose();
    } catch (err: unknown) {
      const apiErr = err as { data?: { errors?: { message: string }[] } };
      toast.error(apiErr.data?.errors?.[0]?.message || 'Failed to update role');
    }
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="role-edit-title">
        <div className="ud-modal-head">
          <div>
            <h2 id="role-edit-title">{isSystem ? role.name : 'Edit Role'}</h2>
            <p>{isSystem ? 'System role details are read-only' : 'Update role name and description'}</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="ud-modal-form" noValidate>
          <div className="ud-modal-body">
            <div className="ud-ov-field">
              <label>Role Name *</label>
              <input
                className={`ud-ov-input${nameError ? ' input-error' : ''}`}
                value={name}
                disabled={isSystem}
                onChange={(e) => setName(e.target.value)}
                autoFocus={!isSystem}
              />
              {nameError && <span className="field-error-text">{nameError}</span>}
            </div>
            <div className="ud-ov-field">
              <label>Description</label>
              <input
                className="ud-ov-input"
                value={description}
                disabled={isSystem}
                placeholder="Brief summary of this role's responsibilities"
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>
          <div className="ud-modal-footer">
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose} disabled={updating}>
              {isSystem ? 'Close' : 'Cancel'}
            </button>
            {!isSystem && (
              <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={updating}>
                {updating ? 'Saving…' : 'Save'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
