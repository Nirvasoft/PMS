import { useEffect, useMemo, useState } from 'react';
import { format, isToday, isYesterday } from 'date-fns';
import {
  Activity,
  ArrowDownUp,
  Bot,
  Clock,
  Download,
  Globe,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  useGetActivityTraceSessionsQuery,
  useGetActivityTraceTimelineQuery,
} from '../../store/api/authApi';
import { formatAutomationSignals } from '../../utils/automationDetector';
import './UserTraceMapPanel.css';

type QuickFilter = 'all' | 'writes' | 'deletes' | 'errors';
type SortOrder = 'newest' | 'oldest';

function getDotColor(eventType: string, status: string): 'green' | 'blue' | 'purple' | 'amber' | 'red' {
  if (status === 'failure' || eventType === 'logout' || eventType === 'api_delete') return 'red';
  if (eventType === 'login' || eventType === 'api_create') return 'green';
  if (eventType === 'page_view') return 'blue';
  if (eventType === 'search') return 'purple';
  return 'amber';
}

function getTypeLabel(eventType: string): string {
  const map: Record<string, string> = {
    login: 'Login',
    logout: 'Logout',
    page_view: 'Page View',
    search: 'Search',
    click: 'Click',
    form_submit: 'Form',
    api_create: 'Create',
    api_update: 'Update',
    api_delete: 'Delete',
    api_action: 'Action',
  };
  return map[eventType] || eventType;
}

function formatDayHeader(date: Date): string {
  if (isToday(date)) return `Today · ${format(date, 'MMM d, yyyy')}`;
  if (isYesterday(date)) return `Yesterday · ${format(date, 'MMM d, yyyy')}`;
  return format(date, 'EEE, MMM d, yyyy');
}

function formatIdleGap(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m idle`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m idle` : `${hrs}h idle`;
}

function formatRelativeTime(dt: Date, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - dt.getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export function UserTraceMapPanel() {
  const [traceMode, setTraceMode] = useState<'current' | 'archive'>('current');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [eventType, setEventType] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedSessionKey, setSelectedSessionKey] = useState<string | null>(null);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [liveMode, setLiveMode] = useState(false);
  const [sessionsCollapsed, setSessionsCollapsed] = useState(false);

  const isArchiveWaitingForDates = traceMode === 'archive' && !dateFrom && !dateTo;
  const pollingInterval = liveMode && !isArchiveWaitingForDates ? 15000 : 0;

  const dateQueryArgs = useMemo(() => {
    if (traceMode === 'archive') {
      return {
        from: dateFrom ? new Date(dateFrom).toISOString() : undefined,
        to: dateTo ? new Date(dateTo + 'T23:59:59').toISOString() : undefined,
      };
    }
    return { days: 7 };
  }, [traceMode, dateFrom, dateTo]);

  const {
    data: sessionsResp,
    isFetching: loadingSessions,
    refetch: refetchSessions,
  } = useGetActivityTraceSessionsQuery(
    {
      ...dateQueryArgs,
      eventType: eventType !== 'all' ? eventType : undefined,
      search: search.trim() || undefined,
      limit: 50,
    },
    {
      skip: isArchiveWaitingForDates,
      refetchOnMountOrArgChange: true,
      pollingInterval,
      skipPollingIfUnfocused: true,
    },
  );

  const sessions = isArchiveWaitingForDates ? [] : (sessionsResp?.data ?? []);

  useEffect(() => {
    if (sessions.length === 0) {
      setSelectedSessionKey(null);
      return;
    }
    if (!selectedSessionKey || !sessions.some((s) => s.sessionKey === selectedSessionKey)) {
      setSelectedSessionKey(sessions[0].sessionKey);
    }
  }, [sessions, selectedSessionKey]);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.sessionKey === selectedSessionKey) || null,
    [sessions, selectedSessionKey],
  );

  const {
    data: timelineResp,
    isFetching: loadingTimeline,
    refetch: refetchTimeline,
  } = useGetActivityTraceTimelineQuery(
    {
      sessionId: selectedSession?.sessionId || undefined,
      userId: !selectedSession?.sessionId ? selectedSession?.userId : undefined,
      ...dateQueryArgs,
      eventType: eventType !== 'all' ? eventType : undefined,
      limit: 300,
    },
    {
      skip: !selectedSession || isArchiveWaitingForDates,
      refetchOnMountOrArgChange: true,
      pollingInterval,
      skipPollingIfUnfocused: true,
    },
  );

  const events = isArchiveWaitingForDates ? [] : (timelineResp?.data ?? []);

  // Pure client-side counts & quick filtering — zero extra network requests
  const quickCounts = useMemo(() => {
    let writes = 0;
    let deletes = 0;
    let errors = 0;
    for (const ev of events) {
      if (ev.eventType === 'api_create' || ev.eventType === 'api_update' || ev.eventType === 'form_submit') writes++;
      if (ev.eventType === 'api_delete') deletes++;
      if (ev.status === 'failure') errors++;
    }
    return { all: events.length, writes, deletes, errors };
  }, [events]);

  const visibleEvents = useMemo(() => {
    const filtered = quickFilter === 'all'
      ? events
      : quickFilter === 'writes'
        ? events.filter(
            (ev) => ev.eventType === 'api_create' || ev.eventType === 'api_update' || ev.eventType === 'form_submit',
          )
        : quickFilter === 'deletes'
          ? events.filter((ev) => ev.eventType === 'api_delete')
          : events.filter((ev) => ev.status === 'failure');

    return sortOrder === 'newest' ? [...filtered].reverse() : filtered;
  }, [events, quickFilter, sortOrder]);

  // Pre-compute day dividers & idle gaps (>= 5 min) once per filter change
  const timelineRows = useMemo(() => {
    const IDLE_THRESHOLD_MS = 5 * 60 * 1000;
    let prevDay = '';
    let prevTs: number | null = null;
    return visibleEvents.map((ev) => {
      const dt = new Date(ev.createdAt);
      const ts = dt.getTime();
      const dayKey = format(dt, 'yyyy-MM-dd');
      const dayHeader = dayKey !== prevDay ? formatDayHeader(dt) : null;
      const idleLabel = !dayHeader && prevTs !== null && Math.abs(ts - prevTs) >= IDLE_THRESHOLD_MS
        ? formatIdleGap(Math.abs(ts - prevTs))
        : null;
      prevDay = dayKey;
      prevTs = ts;
      return { ev, dt, dayHeader, idleLabel };
    });
  }, [visibleEvents]);

  const nowMs = Date.now();
  const ONLINE_WINDOW_MS = 5 * 60 * 1000;

  const handleRefresh = () => {
    if (isArchiveWaitingForDates) return;
    void refetchSessions();
    if (selectedSession) void refetchTimeline();
  };

  const handleExportCsv = () => {
    if (!selectedSession || visibleEvents.length === 0) return;
    const headers = ['Timestamp', 'User', 'Email', 'Device', 'IP', 'Type', 'Action', 'Module', 'Path', 'Status'];
    const rows = visibleEvents.map((ev) => [
      format(new Date(ev.createdAt), 'yyyy-MM-dd HH:mm:ss'),
      selectedSession.user.fullName,
      selectedSession.user.email,
      ev.deviceName || selectedSession.deviceName,
      ev.ipAddress || selectedSession.ipAddress || '',
      getTypeLabel(ev.eventType),
      ev.label,
      ev.module || '',
      ev.path || '',
      ev.status,
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (selectedSession.user.fullName || 'user').replace(/[^a-z0-9_-]+/gi, '_');
    a.download = `trace_${safeName}_${format(new Date(), 'yyyyMMdd_HHmm')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="utm-root">
      <div className="utm-toolbar">
        <div className="utm-toolbar-left">
          <div className="utm-search-wrap">
            <Search size={14} className="utm-search-ico" />
            <input
              type="text"
              className="utm-search-input"
              placeholder="Search user, device name, IP, action…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            className="utm-select"
            value={traceMode}
            onChange={(e) => {
              const next = e.target.value as 'current' | 'archive';
              setTraceMode(next);
              setDateFrom('');
              setDateTo('');
              setSelectedSessionKey(null);
            }}
            aria-label="Trace range mode"
          >
            <option value="current">Current (Last 7 Days)</option>
            <option value="archive">Archive</option>
          </select>

          {traceMode === 'archive' && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input
                type="date"
                className="utm-select"
                value={dateFrom}
                aria-label="Archive from date"
                onChange={(e) => setDateFrom(e.target.value)}
              />
              <span className="text-muted text-small">to</span>
              <input
                type="date"
                className="utm-select"
                value={dateTo}
                aria-label="Archive to date"
                onChange={(e) => setDateTo(e.target.value)}
              />
            </div>
          )}

          <select
            className="utm-select"
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            aria-label="Event type filter"
          >
            <option value="all">All Steps</option>
            <option value="auth">Login / Logout</option>
            <option value="page_view">Page Views</option>
            <option value="search">Searches</option>
            <option value="interaction">Clicks &amp; Forms</option>
            <option value="api">API Changes</option>
          </select>
        </div>

        <div className="utm-toolbar-right">
          <button
            type="button"
            className={`utm-live-btn${liveMode ? ' active' : ''}`}
            onClick={() => setLiveMode((v) => !v)}
            title="Auto-refresh every 15 seconds while this tab is open"
          >
            <Radio size={13} /> {liveMode ? 'Live (15s)' : 'Live Off'}
          </button>
          <button type="button" className="utm-refresh-btn" onClick={handleRefresh} disabled={loadingSessions}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      <div className="utm-legend">
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#10b981' }} /> Login / Create</span>
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#3b82f6' }} /> Page View</span>
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#8b5cf6' }} /> Search</span>
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#f59e0b' }} /> Click / Form / Update</span>
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#ef4444' }} /> Delete / Logout / Error</span>
      </div>

      <div className={`utm-split${sessionsCollapsed ? ' sessions-collapsed' : ''}`}>
        {/* Left Pane: Collapsible User + Device Sessions */}
        <div className={`utm-sessions-pane${sessionsCollapsed ? ' collapsed' : ''}`}>
          {sessionsCollapsed ? (
            <div className="utm-collapsed-rail">
              <button
                type="button"
                className="utm-collapse-btn"
                onClick={() => setSessionsCollapsed(false)}
                title="Expand User & Device Sessions"
                aria-label="Expand User & Device Sessions"
              >
                <PanelLeftOpen size={15} />
              </button>
              <span className="utm-rail-count" title={`${sessions.length} session(s)`}>
                {sessions.length}
              </span>
            </div>
          ) : (
            <>
              <div className="utm-pane-head">
                <span className="utm-pane-title">User &amp; Device Sessions</span>
                <div className="utm-pane-head-right">
                  <span className="utm-pane-count">{sessions.length} session{sessions.length === 1 ? '' : 's'}</span>
                  <button
                    type="button"
                    className="utm-collapse-btn"
                    onClick={() => setSessionsCollapsed(true)}
                    title="Collapse sessions sidebar"
                    aria-label="Collapse sessions sidebar"
                  >
                    <PanelLeftClose size={14} />
                  </button>
                </div>
              </div>

              {loadingSessions && sessions.length === 0 ? (
                <div className="utm-empty">Loading user sessions…</div>
              ) : isArchiveWaitingForDates ? (
                <div className="utm-empty">
                  <Activity size={24} />
                  <div>Select a date range (From / To) to view archived traces.</div>
                </div>
              ) : sessions.length === 0 ? (
                <div className="utm-empty">
                  <Activity size={24} />
                  <div>No user activity traces recorded for this range.</div>
                </div>
              ) : (
                <div className="utm-sessions-list">
                  {sessions.map((s) => {
                    const isSelected = s.sessionKey === selectedSessionKey;
                    const isOnline = nowMs - new Date(s.lastActivityAt).getTime() <= ONLINE_WINDOW_MS;
                    return (
                      <button
                        key={s.sessionKey}
                        type="button"
                        className={`utm-session-card${isSelected ? ' selected' : ''}`}
                        title={`${s.user.fullName} (${s.user.email}) — ${s.deviceName}`}
                        onClick={() => {
                          setSelectedSessionKey(s.sessionKey);
                          setQuickFilter('all');
                        }}
                      >
                        <div className="utm-sc-top">
                          <div className="utm-sc-device">
                            {isOnline && <span className="utm-online-dot-inline" title="Active in last 5 min" />}
                            <span>{s.deviceName}</span>
                          </div>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                            {s.isCurrentDevice && (
                              <span className="utm-current-badge">Current Device</span>
                            )}
                            {s.automationSuspected && (
                              <span
                                className="utm-ai-badge"
                                title={`AI / Automation detected: ${formatAutomationSignals(s.automationSignals)}`}
                              >
                                <Bot size={11} /> AI / Bot
                              </span>
                            )}
                            <span className="utm-sc-steps">{s.eventCount} steps</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Pane: Connected Visual Dot Timeline / Flow Map */}
        <div className="utm-map-pane">
          {!selectedSession ? (
            <div className="utm-empty">
              <Activity size={28} />
              <div>
                {isArchiveWaitingForDates
                  ? 'Select a date range (From / To) above to view archived activity traces.'
                  : 'Select a user session on the left to inspect their visual activity map.'}
              </div>
            </div>
          ) : (
            <>
              <div className="utm-map-summary">
                <div className="utm-ms-who">
                  <div className="utm-ms-name" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>{selectedSession.user.fullName}</span>
                    {selectedSession.isCurrentDevice && (
                      <span className="utm-current-badge">Current Device</span>
                    )}
                    {selectedSession.automationSuspected && (
                      <span
                        className="utm-ai-badge"
                        title={`Signals: ${formatAutomationSignals(selectedSession.automationSignals)}`}
                      >
                        <Bot size={11} /> AI / Bot
                      </span>
                    )}
                  </div>
                  <div className="utm-ms-sub">
                    <span>{selectedSession.user.email}</span>
                    <span>•</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Monitor size={12} /> {selectedSession.deviceName}
                    </span>
                    {selectedSession.ipAddress && (
                      <>
                        <span>•</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Globe size={12} /> {selectedSession.ipAddress}
                        </span>
                      </>
                    )}
                    <span>•</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Clock size={12} />
                      {format(new Date(selectedSession.startedAt), 'MMM d, HH:mm')} – {format(new Date(selectedSession.lastActivityAt), 'HH:mm')}
                    </span>
                  </div>
                </div>

                <div className="utm-ms-stats">
                  <span className="utm-stat-pill">Pages: {selectedSession.counts.page_view}</span>
                  <span className="utm-stat-pill">Searches: {selectedSession.counts.search}</span>
                  <span className="utm-stat-pill">Clicks: {selectedSession.counts.click}</span>
                  <span className="utm-stat-pill">API: {selectedSession.counts.api}</span>
                </div>
              </div>

              {/* Compact sub-bar: Quick Filter Chips + View Mode Toggle + Export CSV */}
              <div className="utm-subbar">
                <div className="utm-quick-chips">
                  <button
                    type="button"
                    className={`utm-chip${quickFilter === 'all' ? ' active' : ''}`}
                    onClick={() => setQuickFilter('all')}
                  >
                    All ({quickCounts.all})
                  </button>
                  <button
                    type="button"
                    className={`utm-chip${quickFilter === 'writes' ? ' active' : ''}`}
                    onClick={() => setQuickFilter('writes')}
                  >
                    Creates / Edits ({quickCounts.writes})
                  </button>
                  <button
                    type="button"
                    className={`utm-chip utm-chip--danger${quickFilter === 'deletes' ? ' active' : ''}`}
                    onClick={() => setQuickFilter('deletes')}
                  >
                    Deletes ({quickCounts.deletes})
                  </button>
                  <button
                    type="button"
                    className={`utm-chip utm-chip--danger${quickFilter === 'errors' ? ' active' : ''}`}
                    onClick={() => setQuickFilter('errors')}
                  >
                    Errors ({quickCounts.errors})
                  </button>
                </div>

                <div className="utm-subbar-right">
                  <button
                    type="button"
                    className="utm-export-btn"
                    onClick={() => setSortOrder((o) => (o === 'newest' ? 'oldest' : 'newest'))}
                    title="Toggle timeline sort order"
                  >
                    <ArrowDownUp size={13} /> {sortOrder === 'newest' ? 'Newest First' : 'Oldest First'}
                  </button>
                  <button
                    type="button"
                    className="utm-export-btn"
                    onClick={handleExportCsv}
                    disabled={visibleEvents.length === 0}
                    title="Export visible trace steps as CSV"
                  >
                    <Download size={13} /> CSV
                  </button>
                </div>
              </div>

              <div className="utm-timeline-scroll">
                {loadingTimeline ? (
                  <div className="utm-empty">Loading trace map…</div>
                ) : visibleEvents.length === 0 ? (
                  <div className="utm-empty">No steps match the current filter.</div>
                ) : (
                  <div className="utm-timeline">
                    {timelineRows.map(({ ev, dt, dayHeader, idleLabel }) => {
                      const color = getDotColor(ev.eventType, ev.status);

                      return (
                        <div key={ev.id} className="utm-node-wrap">
                          {dayHeader && (
                            <div className="utm-day-divider">
                              <span>{dayHeader}</span>
                            </div>
                          )}
                          {idleLabel && (
                            <div className="utm-idle-divider">
                              <span>{idleLabel}</span>
                            </div>
                          )}
                          <div className="utm-node">
                            <span className={`utm-dot utm-dot--${color}`} />
                            <div className="utm-node-card" title={ev.path || ev.label}>
                              <div className="utm-node-row">
                                <span className="utm-node-time">
                                  {format(dt, 'HH:mm:ss')}
                                </span>
                                <span className={`utm-type-badge utm-type-badge--${color}`}>
                                  {getTypeLabel(ev.eventType)}
                                </span>
                                <span className="utm-node-label">{ev.label}</span>
                                <div className="utm-node-right">
                                  {(ev.detail?.automationSuspected === true || selectedSession.automationSuspected) && (
                                    <span
                                      className="utm-ai-badge"
                                      title={`AI / Automation detected: ${formatAutomationSignals((ev.detail?.automationSignals as string[] | undefined) || selectedSession.automationSignals)}`}
                                    >
                                      <Bot size={11} /> AI / Bot
                                    </span>
                                  )}
                                  <span className="utm-node-module" title="Current device">
                                    {selectedSession.deviceName}
                                  </span>
                                  {ev.module && <span className="utm-node-module">{ev.module}</span>}
                                  <span className="utm-node-rel" title={format(dt, 'MMM d, yyyy HH:mm:ss')}>
                                    {formatRelativeTime(dt, nowMs)}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
