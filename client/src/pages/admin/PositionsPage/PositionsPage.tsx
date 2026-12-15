import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useState, useEffect, useMemo } from 'react';
import { useGetPositionsQuery, useCreatePositionMutation, useDeletePositionMutation, useGetDepartmentTreeQuery } from '../../../store/api/usersApi';
import { Plus, Briefcase, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';

export default function PositionsPage() {
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetPositionsQuery();
  const { data: deptData } = useGetDepartmentTreeQuery();
  const [createPosition] = useCreatePositionMutation();
  const [deletePosition] = useDeletePositionMutation();
  const positions = data?.data || [];
  const departments = deptData?.data || [];

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: '', level: 1, departmentId: '', canApprove: false, approvalLimit: '' });
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);

  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [approvalFilter, setApprovalFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [sortState, setSortState] = useState<SortState<'name' | 'approval'> | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const handleToggleSort = (field: 'name' | 'approval') => {
    setSortState((prev) => cycleSortState(prev, field));
    setPage(1);
  };

  const nameError = hasAttemptedSubmit && !form.name.trim() ? 'Position name is required' : '';

  const openForm = () => {
    setHasAttemptedSubmit(false);
    setShowForm(true);
  };

  const closeForm = () => {
    setHasAttemptedSubmit(false);
    setShowForm(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    const trimmedName = form.name.trim();
    if (!trimmedName) return;
    try {
      await createPosition({
        name: trimmedName,
        level: form.level,
        ...(form.departmentId ? { departmentId: form.departmentId } : {}),
        canApprove: form.canApprove,
        ...(form.approvalLimit ? { approvalLimit: parseFloat(form.approvalLimit) } : {}),
      }).unwrap();
      toast.success('Position created!');
      setForm({ name: '', level: 1, departmentId: '', canApprove: false, approvalLimit: '' });
      setHasAttemptedSubmit(false);
      setShowForm(false);
    } catch { toast.error('Failed to create position'); }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!(await confirmDialog(`Delete position "${name}"?`, { danger: true, confirmText: 'Delete' }))) return;
    try {
      await deletePosition(id).unwrap();
      toast.success('Position deleted');
    } catch { toast.error('Cannot delete — position may be in use'); }
  };

  // Flatten departments for select
  const flatDepts: { id: string; name: string; depth: number }[] = [];
  const flatten = (nodes: typeof departments, depth = 0) => {
    for (const n of nodes) {
      flatDepts.push({ id: n.id, name: n.name, depth });
      if (n.children) flatten(n.children, depth + 1);
    }
  };
  flatten(departments);

  const availableLevels = useMemo(
    () => Array.from(new Set(positions.map(p => p.level))).sort((a, b) => a - b),
    [positions],
  );

  const filterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'departmentId',
      label: 'Division',
      options: [
        { value: '__unassigned__', label: 'All (Global / No Division)' },
        ...flatDepts.map(d => ({
          value: d.id,
          label: d.depth > 0 ? `${'— '.repeat(d.depth)}${d.name}` : d.name,
        })),
      ],
    },
    {
      key: 'approval',
      label: 'Approval',
      options: [
        { value: 'can_approve', label: 'Can Approve' },
        { value: 'cannot_approve', label: 'Cannot Approve' },
      ],
    },
    {
      key: 'level',
      label: 'Level',
      options: availableLevels.map(lvl => ({ value: String(lvl), label: `Level ${lvl}` })),
    },
  ], [flatDepts, availableLevels]);

  const resetFilters = () => {
    setDepartmentFilter('');
    setApprovalFilter('');
    setLevelFilter('');
    setPage(1);
  };

  const filteredPositions = positions.filter((p) => {
    if (departmentFilter) {
      if (departmentFilter === '__unassigned__') {
        if (p.departmentId) return false;
      } else if (p.departmentId !== departmentFilter) {
        return false;
      }
    }
    if (approvalFilter) {
      const canApprove = Boolean((p as any).canApprove);
      if (approvalFilter === 'can_approve' && !canApprove) return false;
      if (approvalFilter === 'cannot_approve' && canApprove) return false;
    }
    if (levelFilter && String(p.level) !== levelFilter) {
      return false;
    }
    if (!search.trim()) return true;
    const q = search.toLowerCase().trim();
    const deptName = p.departmentId ? (flatDepts.find(d => d.id === p.departmentId)?.name || '') : 'All';
    return (
      p.name.toLowerCase().includes(q) ||
      deptName.toLowerCase().includes(q) ||
      `level ${p.level}`.toLowerCase().includes(q) ||
      String(p.level).includes(q)
    );
  });

  const sortedPositions = useMemo(() => {
    if (!sortState) return filteredPositions;
    const mult = sortState.order === 'asc' ? 1 : -1;
    const getApprovalRank = (pos: (typeof filteredPositions)[number]) => {
      const canApprove = Boolean((pos as any).canApprove);
      if (!canApprove) return -1;
      const limit = (pos as any).approvalLimit;
      if (limit != null && String(limit).trim() !== '' && Number(limit) > 0) {
        return Number(limit);
      }
      return Number.POSITIVE_INFINITY;
    };
    return [...filteredPositions].sort((a, b) => {
      if (sortState.field === 'name') {
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * mult;
      }
      const rankA = getApprovalRank(a);
      const rankB = getApprovalRank(b);
      if (rankA !== rankB) {
        return (rankA < rankB ? -1 : 1) * mult;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }, [filteredPositions, sortState]);

  const totalPages = Math.max(1, Math.ceil(sortedPositions.length / pageSize));
  useEffect(() => {
    setPage(1);
  }, [search, departmentFilter, approvalFilter, levelFilter, pageSize]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pagedPositions = sortedPositions.slice((page - 1) * pageSize, page * pageSize);

  if (isLoading) return <div className="page-content"><TableSkeleton columns={5} rows={5} /></div>;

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
              <Briefcase size={22} />
            </div>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Positions</h1>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
                {`${filteredPositions.length} total`}
              </p>
            </div>
          </div>
          <div className="header-actions" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <PermissionGuard permission="positions.create">
              <button className="btn btn-primary" onClick={openForm} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Plus size={14} /> New</button>
            </PermissionGuard>
          </div>
        </div>
      </div>

      {/* Users-style Toolbar with Search Bar and Filters */}
      <div className="users-toolbar">
        <SearchInput
          id="position-search"
          value={search}
          onChange={(val) => { setSearch(val); setPage(1); }}
        />
        <AddFilterBar
          fields={filterFields}
          values={{
            departmentId: departmentFilter,
            approval: approvalFilter,
            level: levelFilter,
          }}
          onChange={(key, value) => {
            if (key === 'departmentId') setDepartmentFilter(value);
            else if (key === 'approval') setApprovalFilter(value);
            else if (key === 'level') setLevelFilter(value);
            setPage(1);
          }}
          onClearAll={resetFilters}
        />
      </div>

      {showForm && (
        <div className="modal-overlay">
          <div className="modal-card">
            <div className="modal-header">
              <h2>New Position</h2>
              <button className="btn-icon" onClick={closeForm}>✕</button>
            </div>
            <form onSubmit={handleCreate} className="modal-body" noValidate>
              <div className="form-group">
                <label>Position Name *</label>
                <input
                  className={`input-full${nameError ? ' input-error' : ''}`}
                  value={form.name}
                  placeholder="e.g. Senior Manager"
                  onChange={e => setForm({ ...form, name: e.target.value })}
                />
                {nameError && <span className="field-error-text">{nameError}</span>}
              </div>
              <div className="form-group">
                <label>Level</label>
                <input type="number" className="input-full no-spinner" min={1} max={20} value={form.level}
                  onChange={e => setForm({ ...form, level: +e.target.value })} />
              </div>
              <div className="form-group">
                <label>Division (optional)</label>
                <select className="input-full" value={form.departmentId}
                  onChange={e => setForm({ ...form, departmentId: e.target.value })}>
                  <option value="">— All Divisions —</option>
                  {flatDepts.map(d => (
                    <option key={d.id} value={d.id}>{'  '.repeat(d.depth) + d.name}</option>
                  ))}
                </select>
              </div>
              {form.canApprove && (
                <div className="form-group">
                  <label>Approval Limit</label>
                  <input type="number" className="input-full no-spinner" min={0} step="0.01" placeholder="No limit"
                    value={form.approvalLimit}
                    onChange={e => setForm({ ...form, approvalLimit: e.target.value })} />
                </div>
              )}
              <div className="form-group" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <button type="button" className={`toggle-switch ${form.canApprove ? 'on' : ''}`}
                  onClick={() => setForm({ ...form, canApprove: !form.canApprove })}>
                  <span className="toggle-knob" />
                </button>
                <label style={{ margin: 0 }}>Can Approve</label>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={closeForm}>Cancel</button>
                <button type="submit" className="btn btn-primary">Create</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {positions.length === 0 ? (
        <div className="info-card" style={{ textAlign: 'center', padding: 40 }}>
          <Briefcase size={40} style={{ opacity: 0.3, marginBottom: 12 }} />
          <p className="text-muted">No positions defined yet. Click "New Position" to create one.</p>
        </div>
      ) : (
        <div className="positions-table-wrap billing-table-wrap">
          <TableScrollWrapper className="positions-table-scroll">
            <table className="audit-table billing-table positions-table" id="positions-table">
              <thead>
                <tr>
                  <th
                    style={{ minWidth: 200 }}
                    aria-sort={getAriaSort(sortState?.field === 'name' ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label="Position Name"
                      order={sortState?.field === 'name' ? sortState.order : null}
                      onClick={() => handleToggleSort('name')}
                    />
                  </th>
                  <th style={{ width: 120 }}>Level</th>
                  <th style={{ minWidth: 180 }}>Division</th>
                  <th
                    style={{ width: 160 }}
                    aria-sort={getAriaSort(sortState?.field === 'approval' ? sortState.order : null)}
                  >
                    <SortHeaderButton
                      label="Approval"
                      order={sortState?.field === 'approval' ? sortState.order : null}
                      onClick={() => handleToggleSort('approval')}
                      kind="number"
                    />
                  </th>
                  <th style={{ width: 70, textAlign: 'center' }}></th>
                </tr>
              </thead>
              <tbody>
                {filteredPositions.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                      No positions match your search
                    </td>
                  </tr>
                ) : (
                  pagedPositions.map(p => (
                    <tr key={p.id}>
                      <td><strong>{p.name}</strong></td>
                      <td><span className="role-chip">Level {p.level}</span></td>
                      <td className="text-muted">{p.departmentId ? flatDepts.find(d => d.id === p.departmentId)?.name || '—' : 'All'}</td>
                      <td>
                        {(p as any).canApprove ? (
                          <span className="status-badge active">
                            ✓ {(p as any).approvalLimit
                              ? `≤ ${Number((p as any).approvalLimit).toLocaleString()}`
                              : 'Unlimited'}
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <PermissionGuard permission="positions.delete">
                          <button
                            className="btn-icon"
                            title="Delete"
                            style={{ color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = '#f87171'; (e.currentTarget as HTMLButtonElement).style.background = 'rgba(239,68,68,0.1)'; }}
                            onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--text-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                            onClick={() => handleDelete(p.id, p.name)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </PermissionGuard>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </TableScrollWrapper>

          {/* Modern Pagination Toolbar */}
          {filteredPositions.length > 25 && (
            <div className="positions-pagination billing-pagination">
              <div className="pagination-left">
                <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, filteredPositions.length)} of {filteredPositions.length}</span>
              </div>

              <div className="page-btns">
                <button
                  disabled={page === 1}
                  onClick={() => setPage(p => p - 1)}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {page} of {totalPages}
                </span>
                <button
                  disabled={page >= totalPages}
                  onClick={() => setPage(p => p + 1)}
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
