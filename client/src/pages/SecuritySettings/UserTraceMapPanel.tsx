import { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import {
  Activity,
  Monitor,
  RefreshCw,
  Search,
  Smartphone,
  Clock,
  Globe,
} from 'lucide-react';
import {
  useGetActivityTraceSessionsQuery,
  useGetActivityTraceTimelineQuery,
} from '../../store/api/authApi';
import './UserTraceMapPanel.css';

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

function getInitials(name: string): string {
  const parts = (name || 'U').trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function isMobileDeviceName(name: string): boolean {
  return /iphone|android|mobile|ipad|tablet|ios/i.test(name || '');
}

export function UserTraceMapPanel() {
  const [days, setDays] = useState(7);
  const [eventType, setEventType] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedSessionKey, setSelectedSessionKey] = useState<string | null>(null);
  const [expandedNodeId, setExpandedNodeId] = useState<string | null>(null);

  const {
    data: sessionsResp,
    isFetching: loadingSessions,
    refetch: refetchSessions,
  } = useGetActivityTraceSessionsQuery({
    days,
    eventType: eventType !== 'all' ? eventType : undefined,
    search: search.trim() || undefined,
    limit: 50,
  });

  const sessions = sessionsResp?.data ?? [];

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
      days,
      eventType: eventType !== 'all' ? eventType : undefined,
      limit: 300,
    },
    { skip: !selectedSession },
  );

  const events = timelineResp?.data ?? [];

  const handleRefresh = () => {
    void refetchSessions();
    if (selectedSession) void refetchTimeline();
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
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            aria-label="Date range"
          >
            <option value={1}>Today (24h)</option>
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
          </select>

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

        <button type="button" className="utm-refresh-btn" onClick={handleRefresh} disabled={loadingSessions}>
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      <div className="utm-legend">
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#10b981' }} /> Login / Create</span>
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#3b82f6' }} /> Page View</span>
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#8b5cf6' }} /> Search</span>
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#f59e0b' }} /> Click / Form / Update</span>
        <span className="utm-legend-item"><span className="utm-dot-sample" style={{ background: '#ef4444' }} /> Delete / Logout / Error</span>
      </div>

      <div className="utm-split">
        {/* Left Pane: User + Device Sessions */}
        <div className="utm-sessions-pane">
          <div className="utm-pane-head">
            <span className="utm-pane-title">User &amp; Device Sessions</span>
            <span className="utm-pane-count">{sessions.length} session{sessions.length === 1 ? '' : 's'}</span>
          </div>

          {loadingSessions && sessions.length === 0 ? (
            <div className="utm-empty">Loading user sessions…</div>
          ) : sessions.length === 0 ? (
            <div className="utm-empty">
              <Activity size={24} />
              <div>No user activity traces recorded yet for this range.</div>
            </div>
          ) : (
            <div className="utm-sessions-list">
              {sessions.map((s) => {
                const isSelected = s.sessionKey === selectedSessionKey;
                const MobileIcon = isMobileDeviceName(s.deviceName) ? Smartphone : Monitor;
                return (
                  <button
                    key={s.sessionKey}
                    type="button"
                    className={`utm-session-card${isSelected ? ' selected' : ''}`}
                    onClick={() => {
                      setSelectedSessionKey(s.sessionKey);
                      setExpandedNodeId(null);
                    }}
                  >
                    <div className="utm-sc-top">
                      <div className="utm-sc-user">
                        <span className="utm-avatar">{getInitials(s.user.fullName)}</span>
                        <span className="utm-sc-name" title={s.user.email}>{s.user.fullName}</span>
                      </div>
                      <span className="utm-sc-steps">{s.eventCount} steps</span>
                    </div>

                    <div className="utm-sc-device" title={s.deviceName}>
                      <MobileIcon size={12} />
                      <span>{s.deviceName}</span>
                    </div>

                    <div className="utm-sc-last" title={s.lastLabel}>{s.lastLabel}</div>

                    <div className="utm-sc-meta">
                      <span>{s.ipAddress || '—'}</span>
                      <span>{format(new Date(s.lastActivityAt), 'MMM d, HH:mm')}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Pane: Connected Visual Dot Timeline */}
        <div className="utm-map-pane">
          {!selectedSession ? (
            <div className="utm-empty">
              <Activity size={28} />
              <div>Select a user session on the left to inspect their visual activity map.</div>
            </div>
          ) : (
            <>
              <div className="utm-map-summary">
                <div className="utm-ms-who">
                  <div className="utm-ms-name">{selectedSession.user.fullName}</div>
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

              <div className="utm-timeline-scroll">
                {loadingTimeline ? (
                  <div className="utm-empty">Loading trace map…</div>
                ) : events.length === 0 ? (
                  <div className="utm-empty">No steps match the current filter.</div>
                ) : (
                  <div className="utm-timeline">
                    {events.map((ev) => {
                      const color = getDotColor(ev.eventType, ev.status);
                      const isExpanded = expandedNodeId === ev.id;
                      const detailEntries = ev.detail
                        ? Object.entries(ev.detail).filter(([, v]) => v !== undefined && v !== null && v !== '')
                        : [];

                      return (
                        <div key={ev.id} className="utm-node">
                          <span className={`utm-dot utm-dot--${color}`} />
                          <button
                            type="button"
                            className="utm-node-card"
                            onClick={() => setExpandedNodeId(isExpanded ? null : ev.id)}
                          >
                            <div className="utm-node-row">
                              <span className="utm-node-time">
                                {format(new Date(ev.createdAt), 'HH:mm:ss')}
                              </span>
                              <span className={`utm-type-badge utm-type-badge--${color}`}>
                                {getTypeLabel(ev.eventType)}
                              </span>
                              <span className="utm-node-label">{ev.label}</span>
                              {ev.module && <span className="utm-node-module">{ev.module}</span>}
                            </div>

                            {isExpanded && (
                              <div className="utm-node-detail">
                                <div className="utm-detail-kv">
                                  <strong>Device:</strong> {ev.deviceName || selectedSession.deviceName}
                                </div>
                                <div className="utm-detail-kv">
                                  <strong>IP:</strong> {ev.ipAddress || '—'}
                                </div>
                                {ev.path && (
                                  <div className="utm-detail-kv">
                                    <strong>Path:</strong> {ev.path}
                                  </div>
                                )}
                                <div className="utm-detail-kv">
                                  <strong>Status:</strong> {ev.status}
                                </div>
                                {detailEntries.map(([k, v]) => (
                                  <div key={k} className="utm-detail-kv">
                                    <strong>{k}:</strong> {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                                  </div>
                                ))}
                              </div>
                            )}
                          </button>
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
