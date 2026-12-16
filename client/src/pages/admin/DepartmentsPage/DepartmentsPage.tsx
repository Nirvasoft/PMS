import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  GitBranch,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Pencil,
  ArrowUpDown,
  Trash2,
  X,
  ChevronsDownUp,
  ChevronsUpDown,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { useConfirm } from '../../../components/DialogProvider';
import {
  useGetDepartmentTreeQuery,
  useCreateDepartmentMutation,
  useUpdateDepartmentMutation,
  useDeleteDepartmentMutation,
  useMoveDepartmentMutation,
  useGetUsersQuery,
} from '../../../store/api/usersApi';
import type { DepartmentNode } from '../../../store/api/usersApi';
import './DepartmentsPage.css';

interface FlatDeptRow {
  node: DepartmentNode;
  depth: number;
  hasChildren: boolean;
  descendantCount: number;
  ancestorPath: string[];
  isLastAtDepth: boolean[];
}

function countDepartments(nodes: DepartmentNode[]): number {
  return nodes.reduce((sum, node) => sum + 1 + countDepartments(node.children), 0);
}

function countDescendants(node: DepartmentNode): number {
  return node.children.reduce((sum, child) => sum + 1 + countDescendants(child), 0);
}

function collectParentIds(nodes: DepartmentNode[]): string[] {
  const ids: string[] = [];
  for (const node of nodes) {
    if (node.children.length > 0) {
      ids.push(node.id);
      ids.push(...collectParentIds(node.children));
    }
  }
  return ids;
}

function flattenTreeVisible(
  nodes: DepartmentNode[],
  collapsedIds: Set<string>,
  depth = 0,
  ancestorPath: string[] = [],
  parentLastFlags: boolean[] = [],
): FlatDeptRow[] {
  const rows: FlatDeptRow[] = [];
  nodes.forEach((node, index) => {
    const isLast = index === nodes.length - 1;
    const hasChildren = node.children.length > 0;
    const isLastAtDepth = depth === 0 ? [] : [...parentLastFlags, isLast];

    rows.push({
      node,
      depth,
      hasChildren,
      descendantCount: hasChildren ? countDescendants(node) : 0,
      ancestorPath,
      isLastAtDepth,
    });

    if (hasChildren && !collapsedIds.has(node.id)) {
      rows.push(
        ...flattenTreeVisible(
          node.children,
          collapsedIds,
          depth + 1,
          [...ancestorPath, node.name],
          isLastAtDepth,
        ),
      );
    }
  });
  return rows;
}

function flattenAllNodes(
  nodes: DepartmentNode[],
  depth = 0,
  ancestorPath: string[] = [],
): FlatDeptRow[] {
  const rows: FlatDeptRow[] = [];
  for (const node of nodes) {
    const hasChildren = node.children.length > 0;
    rows.push({
      node,
      depth,
      hasChildren,
      descendantCount: hasChildren ? countDescendants(node) : 0,
      ancestorPath,
      isLastAtDepth: [],
    });
    if (hasChildren) {
      rows.push(...flattenAllNodes(node.children, depth + 1, [...ancestorPath, node.name]));
    }
  }
  return rows;
}

function flattenParentOptions(
  nodes: DepartmentNode[],
  depth = 0,
  excludeId?: string,
): { id: string; name: string; depth: number }[] {
  const result: { id: string; name: string; depth: number }[] = [];
  for (const node of nodes) {
    if (excludeId && node.id === excludeId) continue;
    result.push({ id: node.id, name: node.name, depth });
    result.push(...flattenParentOptions(node.children, depth + 1, excludeId));
  }
  return result;
}

function extractApiError(err: unknown, fallback: string): string {
  const apiErr = err as { data?: { errors?: { message: string }[]; message?: string } };
  return apiErr?.data?.errors?.[0]?.message || apiErr?.data?.message || fallback;
}

const FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'level',
    label: 'Level',
    options: [
      { value: 'root', label: 'Root Division' },
      { value: 'sub', label: 'Sub-division' },
    ],
  },
  {
    key: 'manager',
    label: 'Manager',
    options: [
      { value: 'assigned', label: 'Assigned' },
      { value: 'unassigned', label: 'Unassigned' },
    ],
  },
];

type DeptColKey = 'division' | 'code' | 'manager' | 'users';
const DEPT_COLUMNS: TableColumnDef[] = [
  { key: 'division', label: 'Division', required: true },
  { key: 'code', label: 'Code' },
  { key: 'manager', label: 'Manager' },
  { key: 'users', label: 'Users' },
];

export default function DepartmentsPage() {
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetDepartmentTreeQuery();
  const [createDepartment, { isLoading: isCreating }] = useCreateDepartmentMutation();
  const [updateDepartment, { isLoading: isUpdating }] = useUpdateDepartmentMutation();
  const [deleteDepartment] = useDeleteDepartmentMutation();

  const [search, setSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState<'' | 'root' | 'sub'>('');
  const [managerFilter, setManagerFilter] = useState<'' | 'assigned' | 'unassigned'>('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const tableSettings = useTableSettings('departments.list', DEPT_COLUMNS);
  const visibleCols = tableSettings.visibleKeys as DeptColKey[];

  const [formModal, setFormModal] = useState<
    | { mode: 'create'; parentId?: string }
    | { mode: 'edit'; dept: DepartmentNode }
    | null
  >(null);
  const [movingDept, setMovingDept] = useState<DepartmentNode | null>(null);

  const tree = useMemo(() => data?.data ?? [], [data?.data]);
  const totalDepartments = useMemo(() => countDepartments(tree), [tree]);
  const allParentIds = useMemo(() => collectParentIds(tree), [tree]);

  const trimmedSearch = search.trim().toLowerCase();
  const isFiltering = Boolean(trimmedSearch || levelFilter || managerFilter);

  const visibleRows = useMemo<FlatDeptRow[]>(() => {
    if (!isFiltering) {
      return flattenTreeVisible(tree, collapsedIds);
    }

    return flattenAllNodes(tree).filter(({ node, depth }) => {
      if (levelFilter === 'root' && depth !== 0) return false;
      if (levelFilter === 'sub' && depth === 0) return false;
      if (managerFilter === 'assigned' && !node.manager) return false;
      if (managerFilter === 'unassigned' && node.manager) return false;

      if (trimmedSearch) {
        const matchName = node.name.toLowerCase().includes(trimmedSearch);
        const matchCode = node.code?.toLowerCase().includes(trimmedSearch) ?? false;
        const matchManager = node.manager?.fullName.toLowerCase().includes(trimmedSearch) ?? false;
        if (!matchName && !matchCode && !matchManager) return false;
      }

      return true;
    });
  }, [tree, collapsedIds, isFiltering, trimmedSearch, levelFilter, managerFilter]);

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / pageSize));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedRows = visibleRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const hasAnyCollapsed = allParentIds.some((id) => collapsedIds.has(id));

  const toggleExpand = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleExpandAll = () => {
    if (hasAnyCollapsed) {
      setCollapsedIds(new Set());
    } else {
      setCollapsedIds(new Set(allParentIds));
    }
    setPage(1);
  };

  const handleClearFilters = () => {
    setSearch('');
    setLevelFilter('');
    setManagerFilter('');
    setPage(1);
  };

  const handleSaveDept = async (payload: {
    name: string;
    code: string;
    parentId?: string;
    managerId: string;
  }) => {
    if (!formModal) return;
    try {
      if (formModal.mode === 'create') {
        await createDepartment({
          name: payload.name,
          code: payload.code || undefined,
          parentId: payload.parentId || undefined,
          managerId: payload.managerId || undefined,
        }).unwrap();
        if (payload.parentId) {
          setCollapsedIds((prev) => {
            if (!prev.has(payload.parentId!)) return prev;
            const next = new Set(prev);
            next.delete(payload.parentId!);
            return next;
          });
        }
        toast.success('Division created');
      } else {
        await updateDepartment({
          id: formModal.dept.id,
          data: {
            name: payload.name,
            code: payload.code || null,
            managerId: payload.managerId || null,
          },
        }).unwrap();
        toast.success('Division updated');
      }
      setFormModal(null);
    } catch (err: unknown) {
      toast.error(
        extractApiError(
          err,
          formModal.mode === 'create' ? 'Failed to create division' : 'Failed to update division',
        ),
      );
    }
  };

  const handleDelete = async (dept: DepartmentNode) => {
    if (
      !(await confirmDialog(`Delete division "${dept.name}"?`, {
        danger: true,
        confirmText: 'Delete',
      }))
    ) {
      return;
    }
    try {
      await deleteDepartment(dept.id).unwrap();
      toast.success('Division deleted');
    } catch (err: unknown) {
      toast.error(extractApiError(err, 'Cannot delete division'));
    }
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
              <GitBranch size={22} />
            </div>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Divisions</h1>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
                {isLoading ? (
                  <span
                    className="pms-skeleton-line"
                    style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                  />
                ) : (
                  `${totalDepartments} total`
                )}
              </p>
            </div>
          </div>
          <div className="page-actions pms-action-bar">
            <PermissionGuard permission="departments.create">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={() => setFormModal({ mode: 'create' })}
                id="create-division-btn"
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

      {/* Toolbar Row */}
      <div className="users-toolbar">
        <SearchInput
          id="divisions-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={FILTER_FIELDS}
          values={{
            level: levelFilter,
            manager: managerFilter,
          }}
          onChange={(key, value) => {
            if (key === 'level') setLevelFilter(value as '' | 'root' | 'sub');
            else if (key === 'manager') setManagerFilter(value as '' | 'assigned' | 'unassigned');
            setPage(1);
          }}
          onClearAll={() => {
            setLevelFilter('');
            setManagerFilter('');
            setPage(1);
          }}
        />
        {!isLoading && !isFiltering && allParentIds.length > 0 && (
          <div className="dept-toolbar-actions">
            <button
              type="button"
              className="dept-expand-all-btn"
              onClick={handleToggleExpandAll}
              title={hasAnyCollapsed ? 'Expand all divisions' : 'Collapse all divisions'}
            >
              {hasAnyCollapsed ? (
                <>
                  <ChevronsUpDown size={14} />
                  <span>Expand All</span>
                </>
              ) : (
                <>
                  <ChevronsDownUp size={14} />
                  <span>Collapse All</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Expandable Tree Table */}
      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table dept-table" id="divisions-table">
                <thead>
                  <tr>
                    {visibleCols.map((col) => {
                      if (col === 'division') return <th key={col} style={{ minWidth: 260 }}>Division</th>;
                      if (col === 'code') return <th key={col} style={{ width: 130 }}>Code</th>;
                      if (col === 'manager') return <th key={col} style={{ minWidth: 180 }}>Manager</th>;
                      return <th key={col} style={{ width: 96, textAlign: 'right' }}>Users</th>;
                    })}
                    <th style={{ width: 156, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.length === 0 ? (
                    <tr>
                      <td colSpan={visibleCols.length + 1} className="dept-empty-cell">
                        {tree.length === 0 ? (
                          <span>No divisions yet. Create your first division to get started.</span>
                        ) : (
                          <>
                            <span>No divisions match your search or filters.</span>
                            <div className="dept-empty-actions">
                              <button
                                type="button"
                                className="pms-act-btn pms-act-btn--outline"
                                onClick={handleClearFilters}
                              >
                                Clear filters
                              </button>
                            </div>
                          </>
                        )}
                      </td>
                    </tr>
                  ) : (
                    pagedRows.map((row) => {
                      const { node, depth, hasChildren, descendantCount, ancestorPath, isLastAtDepth } = row;
                      const isCollapsed = collapsedIds.has(node.id);

                      return (
                        <tr key={node.id}>
                          {visibleCols.map((col) => {
                            if (col === 'division') {
                              return (
                                <td key={col}>
                                  <div className="dept-name-cell">
                                    {!isFiltering && depth > 0 && (
                                      <span className="dept-tree-guides" aria-hidden="true">
                                        {isLastAtDepth.map((isLast, idx) => {
                                          const isDirectBranch = idx === depth - 1;
                                          const classes = [
                                            'dept-tree-indent',
                                            isDirectBranch
                                              ? isLast
                                                ? 'is-branch is-last'
                                                : 'is-branch'
                                              : isLast
                                                ? 'is-empty'
                                                : '',
                                          ]
                                            .filter(Boolean)
                                            .join(' ');
                                          return <span key={idx} className={classes} />;
                                        })}
                                      </span>
                                    )}

                                    {!isFiltering && (
                                      hasChildren ? (
                                        <button
                                          type="button"
                                          className="dept-toggle-btn"
                                          onClick={() => toggleExpand(node.id)}
                                          aria-expanded={!isCollapsed}
                                          aria-label={isCollapsed ? `Expand ${node.name}` : `Collapse ${node.name}`}
                                          title={isCollapsed ? 'Expand' : 'Collapse'}
                                        >
                                          {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                                        </button>
                                      ) : (
                                        <span className="dept-leaf-spacer" aria-hidden="true">
                                          <span className="dept-leaf-dot" />
                                        </span>
                                      )
                                    )}

                                    <div className="dept-name-stack">
                                      <div className="dept-name-line">
                                        <span className={`dept-row-name${depth > 0 ? ' is-child' : ''}`}>
                                          {node.name}
                                        </span>
                                        {!isFiltering && hasChildren && isCollapsed && (
                                          <span
                                            className="dept-collapsed-count"
                                            title={`${descendantCount} sub-division${descendantCount === 1 ? '' : 's'}`}
                                          >
                                            +{descendantCount}
                                          </span>
                                        )}
                                      </div>
                                      {isFiltering && ancestorPath.length > 0 && (
                                        <span className="dept-parent-trail">
                                          {ancestorPath.join(' › ')}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              );
                            }
                            if (col === 'code') {
                              return (
                                <td key={col}>
                                  {node.code ? (
                                    <span className="dept-code-pill">{node.code}</span>
                                  ) : (
                                    <span className="text-muted">—</span>
                                  )}
                                </td>
                              );
                            }
                            if (col === 'manager') {
                              return (
                                <td key={col}>
                                  {node.manager ? (
                                    <span>{node.manager.fullName}</span>
                                  ) : (
                                    <span className="text-muted">—</span>
                                  )}
                                </td>
                              );
                            }
                            return (
                              <td key={col} style={{ textAlign: 'right' }}>
                                <span className={`dept-users-count${node.userCount === 0 ? ' is-zero' : ''}`}>
                                  {node.userCount}
                                </span>
                              </td>
                            );
                          })}

                          <td style={{ textAlign: 'right' }}>
                            <div className="dept-row-actions">
                              <PermissionGuard permission="departments.create">
                                <button
                                  type="button"
                                  className="dept-action-btn"
                                  onClick={() => setFormModal({ mode: 'create', parentId: node.id })}
                                  title="Add sub-division"
                                  aria-label={`Add sub-division under ${node.name}`}
                                >
                                  <Plus size={15} />
                                </button>
                              </PermissionGuard>
                              <PermissionGuard permission="departments.update">
                                <button
                                  type="button"
                                  className="dept-action-btn"
                                  onClick={() => setFormModal({ mode: 'edit', dept: node })}
                                  title="Edit division"
                                  aria-label={`Edit ${node.name}`}
                                >
                                  <Pencil size={14} />
                                </button>
                              </PermissionGuard>
                              <PermissionGuard permission="departments.update">
                                <button
                                  type="button"
                                  className="dept-action-btn"
                                  onClick={() => setMovingDept(node)}
                                  title="Move division"
                                  aria-label={`Move ${node.name}`}
                                >
                                  <ArrowUpDown size={14} />
                                </button>
                              </PermissionGuard>
                              <PermissionGuard permission="departments.delete">
                                <button
                                  type="button"
                                  className="dept-action-btn is-danger"
                                  onClick={() => handleDelete(node)}
                                  title="Delete division"
                                  aria-label={`Delete ${node.name}`}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </PermissionGuard>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {visibleRows.length > pageSize && (
            <div className="departments-pagination positions-pagination billing-pagination roles-grid-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, visibleRows.length)} of{' '}
                  {visibleRows.length}
                </span>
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
        </>
      )}

      {formModal && (
        <DeptFormModal
          mode={formModal.mode}
          initialParentId={formModal.mode === 'create' ? formModal.parentId : undefined}
          dept={formModal.mode === 'edit' ? formModal.dept : undefined}
          tree={tree}
          isSubmitting={isCreating || isUpdating}
          onClose={() => setFormModal(null)}
          onSave={handleSaveDept}
        />
      )}

      {movingDept && (
        <MoveDeptModal
          dept={movingDept}
          tree={tree}
          onClose={() => setMovingDept(null)}
        />
      )}
    </div>
  );
}

/* ─── Create / Edit Division Modal ─────────────── */

function DeptFormModal({
  mode,
  initialParentId,
  dept,
  tree,
  isSubmitting,
  onClose,
  onSave,
}: {
  mode: 'create' | 'edit';
  initialParentId?: string;
  dept?: DepartmentNode;
  tree: DepartmentNode[];
  isSubmitting: boolean;
  onClose: () => void;
  onSave: (payload: { name: string; code: string; parentId?: string; managerId: string }) => void;
}) {
  const [name, setName] = useState(dept?.name ?? '');
  const [code, setCode] = useState(dept?.code ?? '');
  const [parentId, setParentId] = useState(initialParentId ?? '');
  const [managerId, setManagerId] = useState(dept?.manager?.id ?? '');
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const { data: usersData } = useGetUsersQuery({ limit: '200', isActive: 'true' });
  const activeUsers = usersData?.data ?? [];

  const parentOptions = useMemo(() => flattenParentOptions(tree, 0), [tree]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const nameError = hasAttemptedSubmit && !name.trim() ? 'Division name is required' : '';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    const trimmedName = name.trim();
    if (!trimmedName) return;
    onSave({
      name: trimmedName,
      code: code.trim(),
      parentId: mode === 'create' ? parentId || undefined : undefined,
      managerId,
    });
  };

  const title =
    mode === 'edit'
      ? 'Edit Division'
      : initialParentId
        ? 'Add Sub-Division'
        : 'Create Division';

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="dept-form-title">
        <div className="ud-modal-head">
          <div>
            <h2 id="dept-form-title">{title}</h2>
            <p>{mode === 'edit' ? 'Update division name, code, or manager' : 'Create a new organizational division'}</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="ud-modal-form" noValidate>
          <div className="ud-modal-body">
            <div className="ud-ov-field">
              <label>Division Name *</label>
              <input
                className={`ud-ov-input${nameError ? ' input-error' : ''}`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Finance, Operations"
                maxLength={150}
                autoFocus
              />
              {nameError && <span className="field-error-text">{nameError}</span>}
            </div>

            <div className="ud-ov-field">
              <label>Code</label>
              <input
                className="ud-ov-input"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="e.g. FIN, OPS"
                maxLength={20}
              />
            </div>

            {mode === 'create' && (
              <div className="ud-ov-field">
                <label>Parent Division</label>
                <select
                  className="ud-ov-input"
                  value={parentId}
                  onChange={(e) => setParentId(e.target.value)}
                >
                  <option value="">— Root level (no parent) —</option>
                  {parentOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.depth > 0 ? `${'\u00A0\u00A0'.repeat(opt.depth)}└ ` : ''}
                      {opt.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="ud-ov-field">
              <label>Manager</label>
              <select
                className="ud-ov-input"
                value={managerId}
                onChange={(e) => setManagerId(e.target.value)}
              >
                <option value="">— No manager —</option>
                {dept?.manager && !activeUsers.some((u) => u.id === dept.manager?.id) && (
                  <option value={dept.manager.id}>{dept.manager.fullName}</option>
                )}
                {activeUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.email})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="ud-modal-footer">
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </button>
            <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={isSubmitting}>
              {isSubmitting
                ? mode === 'edit'
                  ? 'Saving…'
                  : 'Creating…'
                : mode === 'edit'
                  ? 'Save'
                  : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ─── Move Division Modal ──────────────────── */

function MoveDeptModal({
  dept,
  tree,
  onClose,
}: {
  dept: DepartmentNode;
  tree: DepartmentNode[];
  onClose: () => void;
}) {
  const [moveDepartment, { isLoading }] = useMoveDepartmentMutation();
  const initialParent = dept.parentId ?? '__root__';
  const [selectedParentId, setSelectedParentId] = useState<string>(initialParent);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const options = useMemo(() => flattenParentOptions(tree, 0, dept.id), [tree, dept.id]);
  const isUnchanged = selectedParentId === initialParent;

  const handleMove = async () => {
    const newParentId = selectedParentId === '__root__' ? null : selectedParentId;
    try {
      await moveDepartment({ id: dept.id, newParentId }).unwrap();
      toast.success(`"${dept.name}" moved successfully`);
      onClose();
    } catch (err: unknown) {
      toast.error(extractApiError(err, 'Failed to move division'));
    }
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="dept-move-title">
        <div className="ud-modal-head">
          <div>
            <h2 id="dept-move-title">Move Division</h2>
            <p>Select a new parent for &ldquo;{dept.name}&rdquo;</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ud-modal-body">
          <div className="ud-ov-field">
            <label>New Parent</label>
            <select
              className="ud-ov-input"
              value={selectedParentId}
              onChange={(e) => setSelectedParentId(e.target.value)}
            >
              <option value="__root__">— Root level (no parent) —</option>
              {options.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.depth > 0 ? `${'\u00A0\u00A0'.repeat(opt.depth)}└ ` : ''}
                  {opt.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose} disabled={isLoading}>
            Cancel
          </button>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--primary"
            onClick={handleMove}
            disabled={isLoading || isUnchanged}
          >
            {isLoading ? 'Moving…' : 'Move Division'}
          </button>
        </div>
      </div>
    </div>
  );
}
