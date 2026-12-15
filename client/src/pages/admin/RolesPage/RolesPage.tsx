import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { SortHeaderButton, getAriaSort, type SortOrder } from '../../../components/common/SortHeaderButton';
import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Plus, ChevronLeft, ChevronRight, Pencil, Trash2, Key } from 'lucide-react';
import {
  useGetRolesQuery, useCreateRoleMutation, useUpdateRoleMutation, useDeleteRoleMutation, type RoleItem,
} from '../../../store/api/usersApi';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { useConfirm } from '../../../components/DialogProvider';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import toast from 'react-hot-toast';

export default function RolesPage() {
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetRolesQuery({ includePermissions: false });
  const [deleteRole] = useDeleteRoleMutation();
  const [showCreate, setShowCreate] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleItem | null>(null);
  const [search, setSearch] = useState('');
  const [roleSortOrder, setRoleSortOrder] = useState<SortOrder | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const handleToggleRoleSort = () => {
    setRoleSortOrder((prev) => (prev === null ? 'asc' : prev === 'asc' ? 'desc' : null));
    setPage(1);
  };

  // System roles (e.g. Super Admin) surface first by default; explicit Role sort orders all roles by name.
  const roles = useMemo(() => {
    const list = [...(data?.data ?? [])];
    if (roleSortOrder) {
      const mult = roleSortOrder === 'asc' ? 1 : -1;
      return list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * mult);
    }
    return list.sort((a, b) => {
      if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [data?.data, roleSortOrder]);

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
          <div className="header-actions" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <PermissionGuard permission="roles.create">
              <button className="btn btn-primary" onClick={() => setShowCreate(true)}><Plus size={14} /> New</button>
            </PermissionGuard>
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
                  <th style={{ minWidth: 200 }} aria-sort={getAriaSort(roleSortOrder)}>
                    <SortHeaderButton
                      label="Role"
                      order={roleSortOrder}
                      onClick={handleToggleRoleSort}
                    />
                  </th>
                  <th style={{ minWidth: 260 }}>Description</th>
                  <th style={{ width: 110 }}>Users</th>
                  <th style={{ width: 130 }}>Permissions</th>
                  <th style={{ width: 80, textAlign: 'center' }}></th>
                </tr>
              </thead>
              <tbody>
                {pagedRoles.map((role) => (
                  <tr key={role.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Link
                          to={`/admin/roles/assign-permission?roleId=${role.id}`}
                          className="user-cell-name user-name-link"
                        >
                          {role.name}
                        </Link>
                        {role.isSystem && <span className="role-chip system">System</span>}
                      </div>
                    </td>
                    <td className="text-secondary text-small">{role.description || 'No description'}</td>
                    <td className="text-muted text-small">{role.userCount}</td>
                    <td className="text-muted text-small">{role.permissionCount ?? 0}</td>
                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                        {!role.isSystem && (
                          <PermissionGuard permission="roles.manage">
                            <button
                              className="btn-icon"
                              title="Edit"
                              onClick={(e) => { e.stopPropagation(); setEditingRole(role); }}
                            >
                              <Pencil size={14} />
                            </button>
                          </PermissionGuard>
                        )}
                        {!role.isSystem && (
                          <PermissionGuard permission="roles.manage">
                            <button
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
                    <td colSpan={5} style={{ textAlign: 'center', padding: '36px 16px' }} className="text-muted">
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
    <div className="modal-overlay">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Create Role</h2>
          <button className="btn-icon" onClick={onClose}>✕</button>
        </div>
        <form onSubmit={handleSubmit} className="modal-body" noValidate>
          <div className="form-group">
            <label>Role Name *</label>
            <input
              className={`input-full${nameError ? ' input-error' : ''}`}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {nameError && <span className="field-error-text">{nameError}</span>}
          </div>
          <div className="form-group">
            <label>Description</label>
            <input className="input-full" value={description}
              onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={creating}>Create Role</button>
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
    <div className="modal-overlay">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{isSystem ? role.name : `Edit: ${name}`}</h2>
          <button className="btn-icon" onClick={onClose}>✕</button>
        </div>
        <form onSubmit={handleSubmit} className="modal-body" noValidate>
          <div className="form-group">
            <label>Role Name *</label>
            <input
              className={`input-full${nameError ? ' input-error' : ''}`}
              value={name}
              disabled={isSystem}
              onChange={(e) => setName(e.target.value)}
            />
            {nameError && <span className="field-error-text">{nameError}</span>}
          </div>
          <div className="form-group">
            <label>Description</label>
            <input className="input-full" value={description} disabled={isSystem}
              onChange={(e) => setDescription(e.target.value)} />
          </div>

          {!isSystem && (
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={updating}>Update Role</button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
