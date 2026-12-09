import { useState, useEffect, useMemo } from 'react';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useGetGateLogsQuery } from '../../../store/api/parkingApi';
import { SearchInput } from '../../../components/common/SearchInput';
import { FilterButton } from '../../../components/common/FilterButton';
import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { Activity, ShieldCheck, ShieldAlert, LogIn, LogOut, ChevronLeft, ChevronRight, Car, X } from 'lucide-react';
import '../BillingPage/BillingPage.css';
import './ParkingPage.css';
import { format } from 'date-fns';

export default function GateAccessLogsPage() {
  const propertyId = useSelectedPropertyFilter();

  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [directionFilter, setDirectionFilter] = useState('');
  const [authFilter, setAuthFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Reset pagination whenever the active property changes.
  useEffect(() => { setPage(1); }, [propertyId]);

  const { data: logsData, isFetching } = useGetGateLogsQuery(
    { propertyId, page, limit: pageSize },
    { skip: !propertyId, pollingInterval: 5000 }
  );

  const rawLogs = logsData?.data || [];
  const meta = logsData?.meta;

  const logs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rawLogs.filter((log: any) => {
      if (directionFilter && log.eventType !== directionFilter) return false;
      if (authFilter === 'granted' && !log.isAuthorized) return false;
      if (authFilter === 'denied' && log.isAuthorized) return false;
      if (!q) return true;
      return (
        (log.vehicle?.plateNumber || '').toLowerCase().includes(q) ||
        (log.vehicle?.make || '').toLowerCase().includes(q) ||
        (log.vehicle?.model || '').toLowerCase().includes(q) ||
        (log.rfidTagNo || '').toLowerCase().includes(q) ||
        (log.gateId || '').toLowerCase().includes(q) ||
        (log.denialReason || '').toLowerCase().includes(q)
      );
    });
  }, [rawLogs, search, directionFilter, authFilter]);

  const activeFilterCount = [directionFilter, authFilter].filter(Boolean).length;
  const hasFilters = !!search.trim() || activeFilterCount > 0;

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg" style={{ background: 'rgba(16, 185, 129, 0.15)', color: 'var(--accent)', borderRadius: 12 }}>
            <Activity size={22} />
          </div>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
              Gate Access Logs
              <span className="live-dot" />
              <span style={{ fontSize: 11, fontWeight: 600, color: '#34d399', textTransform: 'uppercase', letterSpacing: 1 }}>Live</span>
            </h1>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
              {meta ? `${meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
      </div>

      {!propertyId ? (
        <div className="billing-empty" style={{ marginTop: 40 }}>Select a property to view gate logs</div>
      ) : (
        <>
          <div className="pk-toolbar">
            <SearchInput
              value={search}
              onChange={setSearch}
            />
            <FilterButton
              active={showFilters}
              count={activeFilterCount}
              onClick={() => setShowFilters((v) => !v)}
              title="Filters"
            />
          </div>

          {showFilters && (
            <div className="pk-filter-bar">
              <select className="filter-select" value={directionFilter} onChange={(e) => setDirectionFilter(e.target.value)}>
                <option value="">All Directions</option>
                <option value="entry">Entry</option>
                <option value="exit">Exit</option>
              </select>
              <select className="filter-select" value={authFilter} onChange={(e) => setAuthFilter(e.target.value)}>
                <option value="">All Statuses</option>
                <option value="granted">Granted</option>
                <option value="denied">Denied</option>
              </select>
              <button
                type="button"
                className="btn-ghost pk-reset-btn"
                onClick={() => { setDirectionFilter(''); setAuthFilter(''); }}
                disabled={activeFilterCount === 0}
              >
                <X size={14} /> Reset
              </button>
            </div>
          )}

          <div className="billing-table-wrap">
          <table className="billing-table">
            <thead>
              <tr>
                <th style={{ width: 150 }}>Event Time</th>
                <th style={{ width: 100 }}>Direction</th>
                <th style={{ width: 180 }}>Vehicle</th>
                <th style={{ width: 200 }}>RFID Tag / Gate</th>
                <th style={{ width: 120 }}>Status</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {isFetching && rawLogs.length === 0 ? (
                <TableSkeletonRows columns={6} rows={6} />
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="billing-empty">
                      {hasFilters ? 'No gate events match your filters.' : 'No gate events found for this property.'}
                    </div>
                  </td>
                </tr>
              ) : (
                logs.map((log: any) => (
                  <tr key={log.id} className={!log.isAuthorized ? 'row-denied' : ''}>
                    <td>
                      <div className="cell-primary">{format(new Date(log.eventAt), 'MMM d, yyyy')}</div>
                      <div className="cell-secondary">{format(new Date(log.eventAt), 'HH:mm:ss')}</div>
                    </td>
                    <td>
                      <span className={`direction-badge ${log.eventType}`}>
                        {log.eventType === 'entry' ? <LogIn size={12} /> : <LogOut size={12} />}
                        {log.eventType}
                      </span>
                    </td>
                    <td>
                      {log.vehicle ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div style={{
                            width: 34, height: 34, borderRadius: 8,
                            background: 'rgba(99,102,241,0.1)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: '#818cf8', flexShrink: 0,
                          }}>
                            <Car size={16} />
                          </div>
                          <div>
                            <div className="cell-primary">{log.vehicle.plateNumber}</div>
                            <div className="cell-secondary">{log.vehicle.make} {log.vehicle.model} · {log.vehicle.color}</div>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div style={{
                            width: 34, height: 34, borderRadius: 8,
                            background: 'rgba(239,68,68,0.08)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            color: '#f87171', flexShrink: 0,
                          }}>
                            <ShieldAlert size={16} />
                          </div>
                          <div>
                            <div className="cell-primary" style={{ color: 'var(--text-tertiary)' }}>Unknown Vehicle</div>
                          </div>
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="cell-mono">{log.rfidTagNo}</span>
                      {log.gateId && (
                        <div className="cell-secondary" style={{ marginTop: 4 }}>{log.gateId}</div>
                      )}
                    </td>
                    <td>
                      {log.isAuthorized ? (
                        <span className="auth-badge granted">
                          <ShieldCheck size={13} />
                          Granted
                        </span>
                      ) : (
                        <span className="auth-badge denied">
                          <ShieldAlert size={13} />
                          Denied
                        </span>
                      )}
                    </td>
                    <td>
                      {log.denialReason ? (
                        <span style={{ color: '#f87171', fontSize: 13, fontWeight: 500 }}>
                          {log.denialReason}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--text-tertiary)', fontSize: 13 }}>—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {/* Pagination */}
          {meta && meta.total >= 10 && (
            <div className="parking-pagination billing-pagination">
              <div className="pagination-left">
                <div className="page-size-selector">
                  <span>Rows per page:</span>
                  <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>
              </div>
              <div className="page-btns">
                <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} title="Previous Page">
                  <ChevronLeft size={16} />
                </button>
                <span className="page-num-display">Page {page} of {meta.totalPages}</span>
                <button disabled={page >= meta.totalPages} onClick={() => setPage(p => p + 1)} title="Next Page">
                  <ChevronRight size={16} />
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
