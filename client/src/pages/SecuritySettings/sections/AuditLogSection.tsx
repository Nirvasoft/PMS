import { useState, useEffect, useMemo } from 'react';
import { AlertTriangle, Loader2, CheckCircle, ChevronLeft, ChevronRight, X, Eye, Download, Search, Bot } from 'lucide-react';
import { AI_BOT_UA_RE, formatAutomationSignals } from '../../../utils/automationDetector';
import toast from 'react-hot-toast';
import { useGetAuditLogsQuery, useLazyGetAuditLogsQuery } from '../../../store/api/authApi';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { formatUserAgent, formatIpAddress } from '../../../utils/userAgent';
import { PAGE_SIZE, downloadFile, escapeCsvCell, type SecurityUserRef } from '../securityHelpers';
import { formatLocalIsoDate } from '../../../utils/formatDate';

/* ─── Tab 4: Authentication Audit Log ────────────────────────── */

const AUDIT_EVENT_TYPES = [
  { value: 'login_success', label: 'Login Success' },
  { value: 'login_failure', label: 'Login Failure' },
  { value: 'logout', label: 'Logout' },
  { value: 'token_refresh', label: 'Token Refresh' },
  { value: 'mfa_enabled', label: 'MFA Enabled' },
  { value: 'mfa_disabled', label: 'MFA Disabled' },
  { value: 'mfa_verify_success', label: 'MFA Verify Success' },
  { value: 'mfa_verify_failure', label: 'MFA Verify Failure' },
  { value: 'password_change', label: 'Password Change' },
  { value: 'password_reset_request', label: 'Password Reset Request' },
  { value: 'password_reset_complete', label: 'Password Reset Complete' },
  { value: 'account_locked', label: 'Account Locked' },
  { value: 'account_unlocked', label: 'Account Unlocked' },
  { value: 'device_trusted', label: 'Device Trusted' },
  { value: 'device_revoked', label: 'Device Revoked' },
  { value: 'sso_login', label: 'SSO Login' },
  { value: 'ip_blocked', label: 'IP Blocked' },
  { value: 'token_reuse', label: 'Token Reuse' },
  { value: 'session_locked', label: 'Session Locked' },
  { value: 'session_unlocked', label: 'Session Unlocked' },
];

const AUDIT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'scope',
    label: 'Scope',
    options: [
      { value: 'all', label: 'All Users' },
      { value: 'mine', label: 'My Activity' },
    ],
  },
  {
    key: 'eventType',
    label: 'Event Type',
    options: AUDIT_EVENT_TYPES,
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'success', label: 'Success' },
      { value: 'failure', label: 'Failure' },
    ],
  },
  {
    key: 'dateRange',
    label: 'Date Range',
    type: 'date-range',
    fromKey: 'dateFrom',
    toKey: 'dateTo',
  },
];

export default function AuditLogSection() {
  const [auditMode, setAuditMode] = useState<'current' | 'archive'>('current');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [scope, setScope] = useState('');
  const [eventType, setEventType] = useState('');
  const [status, setStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedLog, setSelectedLog] = useState<Record<string, unknown> | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const isArchiveWaitingForDates = auditMode === 'archive' && !dateFrom && !dateTo;

  const filterParams = useMemo(() => {
    const p: Record<string, string> = {};
    if (scope === 'mine') p.scope = 'mine';
    if (debouncedSearch) p.search = debouncedSearch;
    if (eventType) p.eventType = eventType;
    if (status) p.status = status;

    if (auditMode === 'current') {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      sevenDaysAgo.setHours(0, 0, 0, 0);
      const effectiveFrom = dateFrom
        ? new Date(Math.max(new Date(dateFrom).getTime(), sevenDaysAgo.getTime()))
        : sevenDaysAgo;
      p.from = effectiveFrom.toISOString();
      if (dateTo) p.to = new Date(dateTo + 'T23:59:59').toISOString();
    } else {
      if (dateFrom) p.from = new Date(dateFrom).toISOString();
      if (dateTo) p.to = new Date(dateTo + 'T23:59:59').toISOString();
    }
    return p;
  }, [auditMode, scope, debouncedSearch, eventType, status, dateFrom, dateTo]);

  const queryParams = useMemo(
    () => ({ page: String(page), limit: String(PAGE_SIZE), ...filterParams }),
    [page, filterParams],
  );

  const { data, isLoading } = useGetAuditLogsQuery(queryParams, { skip: isArchiveWaitingForDates });
  const [fetchLogsForExport] = useLazyGetAuditLogsQuery();

  const logs = isArchiveWaitingForDates ? [] : (data?.data ?? []);
  const meta = isArchiveWaitingForDates
    ? { total: 0, totalPages: 0, page: 1 }
    : (data?.meta ?? { total: 0, totalPages: 0, page: 1 });
  const totalCount = meta.total ?? logs.length;
  const totalPages = Math.max(1, meta.totalPages || Math.ceil(totalCount / PAGE_SIZE));
  const startItem = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endItem = Math.min(page * PAGE_SIZE, totalCount);

  const hasFilters = Boolean(scope || debouncedSearch || eventType || status || dateFrom || dateTo);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await fetchLogsForExport({ ...filterParams, page: '1', limit: '500' }).unwrap();
      const rows = res.data ?? [];
      if (rows.length === 0) {
        toast.error('No audit logs to export');
        return;
      }
      const header = ['User', 'Email', 'Event', 'Status', 'IP Address', 'Device', 'User Agent', 'Date'];
      const lines = [
        header.join(','),
        ...rows.map((r) => {
          const u = r.user as SecurityUserRef | null | undefined;
          const userName = u?.fullName || '';
          const userEmail = u?.email || (r.email as string) || '';
          return [
            escapeCsvCell(userName),
            escapeCsvCell(userEmail),
            escapeCsvCell(r.eventType),
            escapeCsvCell(r.status),
            escapeCsvCell(formatIpAddress(r.ipAddress)),
            escapeCsvCell(formatUserAgent(String(r.userAgent || ''))),
            escapeCsvCell(r.userAgent || ''),
            escapeCsvCell(r.createdAt ? new Date(String(r.createdAt)).toISOString() : ''),
          ].join(',');
        }),
      ];
      const dateStamp = formatLocalIsoDate();
      downloadFile(`auth-audit-log-${dateStamp}.csv`, lines.join('\r\n'), 'text/csv;charset=utf-8');
      toast.success(`Exported ${rows.length} audit log${rows.length === 1 ? '' : 's'}`);
    } catch {
      toast.error('Failed to export audit logs');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="utm-toolbar" style={{ marginBottom: 14 }}>
        <div className="utm-toolbar-left">
          <div className="utm-search-wrap">
            <Search size={14} className="utm-search-ico" />
            <input
              type="text"
              id="audit-log-search"
              className="utm-search-input"
              placeholder="Search user, email, event, IP…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <select
            className="utm-select"
            value={auditMode}
            aria-label="Audit log range mode"
            onChange={(e) => {
              const next = e.target.value as 'current' | 'archive';
              setAuditMode(next);
              setDateFrom('');
              setDateTo('');
              setPage(1);
            }}
          >
            <option value="current">Current (Last 7 Days)</option>
            <option value="archive">Archive</option>
          </select>
          {auditMode === 'archive' && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input
                type="date"
                className="utm-select"
                value={dateFrom}
                aria-label="Archive from date"
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
              />
              <span className="text-muted text-small">to</span>
              <input
                type="date"
                className="utm-select"
                value={dateTo}
                aria-label="Archive to date"
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          )}
          <AddFilterBar
            fields={auditMode === 'archive' ? AUDIT_FILTER_FIELDS.filter((f) => f.key !== 'dateRange') : AUDIT_FILTER_FIELDS}
            values={{
              scope,
              eventType,
              status,
              dateFrom,
              dateTo,
            }}
            onChange={(key, value) => {
              if (key === 'scope') setScope(value);
              else if (key === 'eventType') setEventType(value);
              else if (key === 'status') setStatus(value);
              else if (key === 'dateFrom') setDateFrom(value);
              else if (key === 'dateTo') setDateTo(value);
              setPage(1);
            }}
            onClearAll={() => {
              setScope('');
              setEventType('');
              setStatus('');
              setDateFrom('');
              setDateTo('');
              setPage(1);
            }}
          />
        </div>
        <div className="utm-toolbar-right">
          <button
            type="button"
            className="utm-refresh-btn"
            disabled={exporting || totalCount === 0 || isArchiveWaitingForDates}
            onClick={handleExportCsv}
            title="Export filtered audit logs as CSV"
          >
            {exporting ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {!isArchiveWaitingForDates && isLoading ? (
        <TableSkeleton columns={7} rows={5} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="audit-logs-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 185 }}>User</th>
                    <th style={{ minWidth: 155 }}>Event</th>
                    <th style={{ width: 105 }}>Status</th>
                    <th style={{ width: 135 }}>IP Address</th>
                    <th style={{ minWidth: 170 }}>Device</th>
                    <th style={{ width: 170 }}>Date</th>
                    <th style={{ width: 70, textAlign: 'right' }}>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {isArchiveWaitingForDates
                          ? 'Select a date range (From / To) to view archived audit logs.'
                          : hasFilters
                            ? 'No audit logs match your filters.'
                            : 'No audit logs in the last 7 days.'}
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => {
                      const ua = String(log.userAgent || '');
                      const u = log.user as SecurityUserRef | null | undefined;
                      const displayName = u?.fullName || (log.email as string) || '';
                      const displayEmail = u?.email && u.email !== displayName ? u.email : '';
                      const metaObj = log.metadata as Record<string, unknown> | null | undefined;
                      const uaMatchedBot = AI_BOT_UA_RE.test(ua);
                      const isAutomation = metaObj?.automationSuspected === true || uaMatchedBot;
                      const autoSignals = Array.isArray(metaObj?.automationSignals)
                        ? (metaObj.automationSignals as string[])
                        : uaMatchedBot
                          ? ['bot_user_agent']
                          : [];
                      return (
                        <tr
                          key={log.id as string}
                          className="sec-clickable-row"
                          onClick={() => setSelectedLog(log)}
                        >
                          <td data-label="User">
                            {displayName ? (
                              <div className="sec-locked-user-cell">
                                <span className="sec-locked-user-name">{displayName}</span>
                                {displayEmail && <span className="sec-locked-user-email">{displayEmail}</span>}
                              </div>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td data-label="Event">
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className={`event-badge ${log.eventType as string}`}>
                                {(log.eventType as string).replace(/_/g, ' ')}
                              </span>
                              {isAutomation && (
                                <span
                                  className="utm-ai-badge"
                                  title={`AI / Automation detected: ${formatAutomationSignals(autoSignals) || 'Automated browser'}`}
                                >
                                  <Bot size={11} /> AI / Bot
                                </span>
                              )}
                            </div>
                          </td>
                          <td data-label="Status">
                            {log.status === 'success' ? (
                              <span className="status-success">
                                <CheckCircle size={14} /> Success
                              </span>
                            ) : (
                              <span className="status-failure">
                                <AlertTriangle size={14} /> Failure
                              </span>
                            )}
                          </td>
                          <td data-label="IP Address" className="text-mono">
                            {formatIpAddress(log.ipAddress)}
                          </td>
                          <td data-label="Device" className="text-small text-muted" title={ua || undefined}>
                            {formatUserAgent(ua)}
                          </td>
                          <td data-label="Date">{new Date(log.createdAt as string).toLocaleString()}</td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="sec-row-action-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedLog(log);
                              }}
                              title="View event details"
                              aria-label="View event details"
                            >
                              <Eye size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {totalCount > PAGE_SIZE && (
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
        </>
      )}

      {selectedLog && <AuditLogDetailModal log={selectedLog} onClose={() => setSelectedLog(null)} />}
    </>
  );
}

function AuditLogDetailModal({
  log,
  onClose,
}: {
  log: Record<string, unknown>;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ua = String(log.userAgent || '');
  const u = log.user as SecurityUserRef | null | undefined;
  const displayEmail = u?.email || (log.email ? String(log.email) : '');
  const geo = [log.geoCity, log.geoCountry].filter(Boolean).join(', ');
  const metadata = log.metadata && typeof log.metadata === 'object' ? log.metadata : null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div className="modal-header">
          <h2>Audit Event Details</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="sec-detail-grid">
            {u?.fullName && (
              <>
                <span className="sec-detail-label">User</span>
                <span className="sec-detail-value">{u.fullName}</span>
              </>
            )}

            {Boolean(displayEmail) && (
              <>
                <span className="sec-detail-label">Email</span>
                <span className="sec-detail-value">{displayEmail}</span>
              </>
            )}

            <span className="sec-detail-label">Event</span>
            <span className="sec-detail-value">
              <span className={`event-badge ${log.eventType as string}`}>
                {(log.eventType as string).replace(/_/g, ' ')}
              </span>
            </span>

            <span className="sec-detail-label">Status</span>
            <span className="sec-detail-value">
              {log.status === 'success' ? (
                <span className="status-success">
                  <CheckCircle size={14} /> Success
                </span>
              ) : (
                <span className="status-failure">
                  <AlertTriangle size={14} /> Failure
                </span>
              )}
            </span>

            <span className="sec-detail-label">Timestamp</span>
            <span className="sec-detail-value">
              {log.createdAt ? new Date(String(log.createdAt)).toLocaleString() : '—'}
            </span>

            <span className="sec-detail-label">IP Address</span>
            <span className="sec-detail-value text-mono">{formatIpAddress(log.ipAddress)}</span>

            <span className="sec-detail-label">Device</span>
            <span className="sec-detail-value">{formatUserAgent(ua)}</span>

            {geo && (
              <>
                <span className="sec-detail-label">Location</span>
                <span className="sec-detail-value">{geo}</span>
              </>
            )}

            <span className="sec-detail-label">User-Agent</span>
            <span className="sec-detail-value text-small text-muted">{ua || '—'}</span>

            {metadata && Object.keys(metadata).length > 0 && (
              <>
                <span className="sec-detail-label">Metadata</span>
                <pre className="sec-detail-pre">{JSON.stringify(metadata, null, 2)}</pre>
              </>
            )}
          </div>

          <div className="modal-actions" style={{ marginTop: 20 }}>
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

