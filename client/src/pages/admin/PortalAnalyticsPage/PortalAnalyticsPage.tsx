import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGetPortalAnalyticsQuery, type PortalAnalyticsData } from '../../../store/api/portalApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { TableSkeleton } from '../../../components/common/SkeletonLoaders';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import {
  Activity,
  Users,
  Clock,
  FileText,
  Wifi,
  TrendingUp,
  Calendar,
} from 'lucide-react';
import '../BillingPage/BillingPage.css';
import './PortalAnalyticsPage.css';
import { formatLocalIsoDate } from '../../../utils/formatDate';

function formatDateInput(d: Date) {
  return formatLocalIsoDate(d);
}

export default function PortalAnalyticsPage() {
  const navigate = useNavigate();
  const propertyFilter = useSelectedPropertyFilter();
  const [rangeDays, setRangeDays] = useState<7 | 30 | 90 | null>(30);
  const [startDate, setStartDate] = useState(() => formatDateInput(new Date(Date.now() - 30 * 86400000)));
  const [endDate, setEndDate] = useState(() => formatDateInput(new Date()));

  const { data, isLoading } = useGetPortalAnalyticsQuery({
    startDate,
    endDate,
    ...(propertyFilter ? { propertyId: propertyFilter } : {}),
  });

  const applyPreset = (days: 7 | 30 | 90) => {
    setRangeDays(days);
    setStartDate(formatDateInput(new Date(Date.now() - days * 86400000)));
    setEndDate(formatDateInput(new Date()));
  };

  return (
    <div className="billing-page pa-page">
      {/* Standard Header + Top-Right Action Bar */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Activity size={22} />
          </div>
          <div>
            <h1>Portal Session Analytics</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Date Range Toolbar */}
      <div className="pa-toolbar">
        <div className="pa-date-range">
          <Calendar size={15} style={{ color: 'var(--text-muted)' }} />
          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setRangeDays(null);
              setStartDate(e.target.value);
            }}
            className="pa-date-input"
          />
          <span className="text-muted" style={{ fontSize: '0.82rem' }}>to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setRangeDays(null);
              setEndDate(e.target.value);
            }}
            className="pa-date-input"
          />
        </div>
        <div className="pa-presets">
          {([7, 30, 90] as const).map((days) => (
            <button
              key={days}
              type="button"
              className={`pa-preset-btn${rangeDays === days ? ' is-active' : ''}`}
              onClick={() => applyPreset(days)}
            >
              {days} Days
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : data ? (
        <>
          {/* KPI Summary Strip */}
          <SummaryCards data={data} />

          {/* Charts Row */}
          <div className="pa-charts-grid">
            <div className="pa-card">
              <div className="pa-card-head">
                <h3 className="pa-card-title">
                  <TrendingUp size={16} /> Daily Sessions
                </h3>
                <span className="text-muted" style={{ fontSize: '0.76rem' }}>
                  {data.summary.totalSessions.toLocaleString()} sessions
                </span>
              </div>
              <DailyChart dailyCounts={data.dailyCounts} />
            </div>

            <div className="pa-card">
              <div className="pa-card-head">
                <h3 className="pa-card-title">
                  <Clock size={16} /> Peak Hours
                </h3>
                <span className="text-muted" style={{ fontSize: '0.76rem' }}>00:00 – 23:00</span>
              </div>
              <HourlyChart peakHours={data.peakHours} />
            </div>
          </div>

          {/* Top Users Table */}
          <div className="billing-table-wrap">
            <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 className="pa-card-title">
                <Users size={16} /> Top Portal Users
              </h3>
              <span className="text-muted" style={{ fontSize: '0.76rem' }}>
                Top {data.topUsers.length}
              </span>
            </div>
            <TableScrollWrapper>
              <table className="billing-table" id="top-users-table">
                <thead>
                  <tr>
                    <th style={{ width: 52 }} className="text-center">NO.</th>
                    <th>User</th>
                    <th>Email</th>
                    <th className="text-right" style={{ width: 110 }}>Sessions</th>
                    <th className="text-right" style={{ width: 130 }}>Pages Visited</th>
                    <th style={{ width: 170 }}>Engagement</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6}>
                        <div className="billing-empty">No sessions recorded for this period.</div>
                      </td>
                    </tr>
                  ) : (
                    data.topUsers.map((u, i) => (
                      <tr key={u.userId}>
                        <td className="text-center text-muted">{i + 1}</td>
                        <td>
                          <span className="cell-primary">{u.name || '—'}</span>
                        </td>
                        <td className="text-muted">{u.email}</td>
                        <td className="text-right">
                          <span className="inv-status inv-status--paid">{u.sessionCount}</span>
                        </td>
                        <td className="text-right">{u.totalPages.toLocaleString()}</td>
                        <td>
                          <div className="pa-engage-track">
                            <div
                              className="pa-engage-fill"
                              style={{
                                width: `${Math.min(100, (u.sessionCount / (data.topUsers[0]?.sessionCount || 1)) * 100)}%`,
                              }}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>
        </>
      ) : (
        <div className="pa-card" style={{ textAlign: 'center', padding: 48 }}>
          <p className="text-muted">No analytics data available.</p>
        </div>
      )}
    </div>
  );
}

function SummaryCards({ data }: { data: PortalAnalyticsData }) {
  return (
    <div className="pa-kpi-grid">
      <div className="pa-kpi-card">
        <div className="pa-kpi-head">
          <span>Total Sessions</span>
          <Activity size={16} className="pa-kpi-icon" />
        </div>
        <span className="pa-kpi-val">{data.summary.totalSessions.toLocaleString()}</span>
      </div>
      <div className="pa-kpi-card">
        <div className="pa-kpi-head">
          <span>Unique Users</span>
          <Users size={16} className="pa-kpi-icon" />
        </div>
        <span className="pa-kpi-val">{data.summary.uniqueUsers.toLocaleString()}</span>
      </div>
      <div className="pa-kpi-card">
        <div className="pa-kpi-head">
          <span>Avg Duration</span>
          <Clock size={16} className="pa-kpi-icon" />
        </div>
        <span className="pa-kpi-val">{data.summary.avgDurationMinutes} min</span>
      </div>
      <div className="pa-kpi-card">
        <div className="pa-kpi-head">
          <span>Avg Pages / Session</span>
          <FileText size={16} className="pa-kpi-icon" />
        </div>
        <span className="pa-kpi-val">{data.summary.avgPages}</span>
      </div>
      <div className="pa-kpi-card">
        <div className="pa-kpi-head">
          <span>Active Now</span>
          <Wifi size={16} className="pa-kpi-icon" />
        </div>
        <span className="pa-kpi-val">
          {data.activeNow > 0 && <span className="pa-live-dot" />}
          {data.activeNow}
        </span>
      </div>
    </div>
  );
}

function DailyChart({ dailyCounts }: { dailyCounts: PortalAnalyticsData['dailyCounts'] }) {
  const maxCount = useMemo(() => Math.max(...dailyCounts.map((d) => d.count), 1), [dailyCounts]);

  if (!dailyCounts.length) {
    return <p className="text-muted" style={{ textAlign: 'center', padding: '44px 0', margin: 0 }}>No data for this period</p>;
  }

  return (
    <>
      <div className="pa-chart-bars">
        {dailyCounts.map((d) => (
          <div
            key={d.date}
            className="pa-bar"
            title={`${d.date}: ${d.count} session${d.count === 1 ? '' : 's'}`}
            style={{ height: `${Math.max(6, (d.count / maxCount) * 100)}%` }}
          />
        ))}
      </div>
      <div className="pa-chart-axis">
        <span>{dailyCounts[0]?.date}</span>
        <span>{dailyCounts[dailyCounts.length - 1]?.date}</span>
      </div>
    </>
  );
}

function HourlyChart({ peakHours }: { peakHours: PortalAnalyticsData['peakHours'] }) {
  const hours = useMemo(() => {
    const map = new Map(peakHours.map((h) => [h.hour, h.count]));
    return Array.from({ length: 24 }, (_, i) => ({ hour: i, count: map.get(i) || 0 }));
  }, [peakHours]);
  const maxCount = Math.max(...hours.map((h) => h.count), 1);

  return (
    <>
      <div className="pa-chart-bars">
        {hours.map((h) => (
          <div
            key={h.hour}
            className={`pa-bar${h.count === 0 ? ' pa-bar--empty' : ''}`}
            title={`${String(h.hour).padStart(2, '0')}:00 — ${h.count} session${h.count === 1 ? '' : 's'}`}
            style={{ height: `${h.count > 0 ? Math.max(8, (h.count / maxCount) * 100) : 4}%` }}
          />
        ))}
      </div>
      <div className="pa-chart-axis">
        <span>00:00</span>
        <span>12:00</span>
        <span>23:00</span>
      </div>
    </>
  );
}
