import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import '../MaintenancePage/MaintenancePage.css';
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetPmWorkOrdersQuery, useCompletePmWorkOrderMutation,
  useSkipPmWorkOrderMutation,
} from '../../../store/api/pmApi';
import { useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  ClipboardList, Inbox, Clock, Check, SkipForward,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import TableScrollWrapper from '../../../components/TableScrollWrapper';

const WORK_ORDER_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'scheduled', label: 'Scheduled' },
      { value: 'in_progress', label: 'In Progress' },
      { value: 'overdue', label: 'Overdue' },
      { value: 'completed', label: 'Completed' },
      { value: 'skipped', label: 'Skipped' },
    ],
  },
];

const WO_STATUS_MAP: Record<string, string> = {
  scheduled: 'open',
  in_progress: 'in_progress',
  overdue: 'cancelled',
  completed: 'completed',
  skipped: 'pending_parts',
};

export default function PmWorkOrderListPage() {
  const navigate = useNavigate();
  const [filters, setFilters] = useState({
    status: '', page: 1, limit: 25,
  });

  // Active property from the sidebar — follows the same pattern as Parking Overview.
  const selectedProperty = useSelectedPropertyFilter();
  const { data: propertiesData } = useGetMyPropertyScopeQuery();
  const properties = propertiesData?.data || [];
  const selectedPropertyName = properties.find((p) => p.id === selectedProperty)?.name || '';

  // Reset page whenever the active property changes.
  useEffect(() => { setFilters(f => ({ ...f, page: 1 })); }, [selectedProperty]);

  const { data: woData, isLoading } = useGetPmWorkOrdersQuery({
    status: filters.status || undefined,
    propertyId: selectedProperty || undefined,
    page: filters.page,
    limit: filters.limit,
  });
  const [completeWo] = useCompletePmWorkOrderMutation();
  const [skipWo] = useSkipPmWorkOrderMutation();

  const workOrders = woData?.data || [];
  const meta = woData?.meta;

  const handleQuickComplete = async (woId: string) => {
    try {
      await completeWo({ id: woId, data: { checklistResults: [], severity: 'none' } }).unwrap();
      toast.success('Work order completed');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const handleQuickSkip = async (woId: string) => {
    try {
      await skipWo({ id: woId }).unwrap();
      toast.success('Work order skipped');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const getDaysUntilDue = (dateStr: string) => {
    return Math.ceil((new Date(dateStr).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  };

  return (
    <div className="maint-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg"><ClipboardList size={22} /></div>
          <div>
            <h1>PM Work Orders</h1>
            <p>{meta?.total ?? workOrders.length} total</p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="maint-toolbar">
        <div className="filter-group">
          {/* Property follows the sidebar's "Active Property" selector — not independently choosable here. */}
          <select className="filter-select" value={selectedProperty} disabled>
            {!selectedProperty && <option value="">All Properties</option>}
            {selectedProperty && <option value={selectedProperty}>{selectedPropertyName || 'Loading…'}</option>}
          </select>
          <AddFilterBar
            fields={WORK_ORDER_FILTER_FIELDS}
            values={{ status: filters.status }}
            onChange={(key, value) => {
              if (key === 'status') setFilters(f => ({ ...f, status: value, page: 1 }));
            }}
            onClearAll={() => setFilters(f => ({ ...f, status: '', page: 1 }))}
          />
        </div>
        <div className="toolbar-stats">
          <span className="stat-chip">
            <ClipboardList size={12} />
            {meta?.total || workOrders.length} work order{(meta?.total || workOrders.length) !== 1 ? 's' : ''}
          </span>
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : workOrders.length === 0 ? (
        <div className="maint-empty">
          <Inbox size={40} />
          <p>No PM work orders found</p>
        </div>
      ) : (
        <>
          <div className="maint-table-wrap">
            <TableScrollWrapper>
              <table className="maint-table">
                <thead>
                  <tr>
                    <th>Schedule</th>
                    <th>Property</th>
                    <th>Due Date</th>
                    <th>Status</th>
                    <th>Completed</th>
                    <th>Findings</th>
                    <th style={{ width: 90, textAlign: 'center' }}></th>
                  </tr>
                </thead>
                <tbody>
                  {workOrders.map((wo: any) => {
                    const days = getDaysUntilDue(wo.dueDate);
                    const isActionable = wo.status === 'scheduled' || wo.status === 'in_progress' || wo.status === 'overdue';
                    return (
                      <tr key={wo.id}>
                        <td>
                          <div>
                            <span
                              className="cell-primary" style={{ cursor: 'pointer', color: 'var(--primary)' }}
                              onClick={() => wo.scheduleId && navigate(`/admin/maintenance/pm/${wo.scheduleId}`)}
                            >
                              {wo.schedule?.name || '—'}
                            </span>
                            {wo.schedule?.category && (
                              <span className="cell-secondary" style={{ display: 'block', fontSize: '11px' }}>
                                {wo.schedule.category.name}
                              </span>
                            )}
                          </div>
                        </td>
                        <td><span className="cell-secondary">{wo.schedule?.property?.name || '—'}</span></td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            <span className="cell-mono">{new Date(wo.dueDate).toLocaleDateString()}</span>
                            {isActionable && (
                              <span className={`sla-chip ${days < 0 ? 'breached' : days <= 3 ? 'at_risk' : 'on_track'}`}>
                                <Clock size={10} />
                                {days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? 'Today' : `${days}d left`}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className={`maint-status ${WO_STATUS_MAP[wo.status] || 'open'}`}>
                            {wo.status}
                          </span>
                        </td>
                        <td>
                          <span className="cell-secondary">
                            {wo.completedAt ? new Date(wo.completedAt).toLocaleString() : '—'}
                          </span>
                          {wo.completedBy?.profile && (
                            <span className="cell-secondary" style={{ display: 'block', fontSize: '11px' }}>
                              by {wo.completedBy.profile.firstName} {wo.completedBy.profile.lastName}
                            </span>
                          )}
                        </td>
                        <td>
                          <span className="cell-secondary" style={{
                            maxWidth: '160px', overflow: 'hidden', textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap', display: 'block',
                          }}>
                            {wo.findings || '—'}
                          </span>
                        </td>
                        <td>
                          {isActionable ? (
                            <PermissionGuard permission="maintenance-pm.write">
                              <div className="sla-row-actions">
                                <button className="btn btn-ghost btn-sm" title="Quick Complete"
                                  style={{ color: '#22c55e' }}
                                  onClick={() => handleQuickComplete(wo.id)}
                                >
                                  <Check size={14} />
                                </button>
                                <button className="btn btn-ghost btn-sm btn-danger-ghost" title="Skip"
                                  onClick={() => handleQuickSkip(wo.id)}
                                >
                                  <SkipForward size={14} />
                                </button>
                              </div>
                            </PermissionGuard>
                          ) : (
                            <span className="cell-secondary" style={{ fontSize: 11 }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScrollWrapper>

            {meta && meta.total > 25 && (
              <div className="maint-pagination">
                <div className="pagination-left">
                  <span className="page-info">{(filters.page - 1) * 25 + 1}–{Math.min(filters.page * 25, meta.total)} of {meta.total}</span>
                </div>
                <div className="page-btns">
                  <button
                    disabled={filters.page <= 1}
                    onClick={() => setFilters(f => ({ ...f, page: f.page - 1 }))}
                    title="Previous Page"
                  >
                    &lt;
                  </button>
                  <span className="page-num-display">
                    Page {meta.page} of {meta.totalPages || 1}
                  </span>
                  <button
                    disabled={filters.page >= meta.totalPages}
                    onClick={() => setFilters(f => ({ ...f, page: f.page + 1 }))}
                    title="Next Page"
                  >
                    &gt;
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
