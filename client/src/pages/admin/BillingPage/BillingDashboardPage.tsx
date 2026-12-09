import { useState, useMemo, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  useGetBillingDashboardSummaryQuery,
} from '../../../store/api/billingApi';
import { useGetCronJobsQuery } from '../../../store/api/integrationsApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import {
  LayoutDashboard,
  CalendarClock,
  RefreshCw,
} from 'lucide-react';
import { format } from 'date-fns';
import {
  formatCurrency as formatCurrencyHelper,
  formatCompactAmount,
} from '../../../utils/formatCurrency';
import './BillingPage.css';

const formatCurrency = (amount: number, currency = 'USD') =>
  formatCurrencyHelper(amount, currency, 'code');

const STATUS_META: Record<string, { label: string; color: string }> = {
  paid:           { label: 'Paid',           color: '#10b981' },
  issued:         { label: 'Issued',         color: '#3b82f6' },
  sent:           { label: 'Sent',           color: '#06b6d4' },
  partially_paid: { label: 'Partially Paid', color: '#f59e0b' },
  overdue:        { label: 'Overdue',        color: '#ef4444' },
  draft:          { label: 'Draft',          color: '#94a3b8' },
};

const AGING_COLORS = ['#10b981', '#f59e0b', '#f97316', '#ef4444', '#dc2626'];
const CHARGE_COLORS = ['#10b981', '#3b82f6', '#06b6d4', '#f59e0b', '#f97316', '#64748b'];
const METER_COLORS = ['#06b6d4', '#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#64748b'];

const METER_TYPE_LABELS: Record<string, string> = {
  mepe: 'MEPE Meter',
  sub_meter: 'Sub Meter',
  ct_meter: 'CT Meter',
  water_meter: 'Water Meter',
  lighting: 'Lighting Meter',
};

const METER_CATEGORY_LABELS: Record<string, string> = {
  lighting: 'Lighting',
  water: 'Water',
  aircon: 'AirCon',
  aircon_lighting: 'Aircon / Lighting',
  lighting_telenor: 'Lighting (Telenor)',
};

const METER_USAGE_LABELS: Record<string, string> = {
  tenant_used: 'Tenant Used',
  common_used: 'Common Used',
  office_used: 'Office Used',
  unassigned: 'Unassigned',
};

const formatMeterLabel = (map: Record<string, string>, key: string) =>
  map[key] || key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function useChartTheme() {
  const [themeKey, setThemeKey] = useState<string>(() =>
    document.documentElement.getAttribute('data-theme') || 'dark'
  );

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setThemeKey(root.getAttribute('data-theme') || 'dark');
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  return useMemo(() => {
    const root = document.documentElement;
    const get = (v: string) => getComputedStyle(root).getPropertyValue(v).trim();
    const isDark = themeKey !== 'light';
    return {
      gridStroke: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)',
      tickFill: isDark
        ? (get('--text-secondary') || '#8fb5a2')
        : (get('--text-muted') || '#64748b'),
      tooltipBg: isDark
        ? (get('--surface-elevated') || '#1a3129')
        : '#ffffff',
      tooltipBorder: isDark
        ? (get('--border') || '#1f3a30')
        : '#cbd5e1',
      tooltipText: isDark
        ? (get('--text-primary') || '#e8f5ef')
        : '#0f172a',
      tooltipLabel: isDark
        ? (get('--text-secondary') || '#8fb5a2')
        : '#475569',
      tooltipShadow: isDark
        ? '0 8px 24px rgba(0, 0, 0, 0.45)'
        : '0 8px 24px rgba(15, 23, 42, 0.12)',
      cursorFill: isDark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.045)',
    };
  }, [themeKey]);
}

function getHumanSchedule(expr: string, tz: string): string {
  const parts = expr.trim().split(/\s+/);
  if (parts.length === 5) {
    const [min, hour, dom, mon, dow] = parts;
    if (min === '*' && hour === '*' && dom === '*' && mon === '*' && dow === '*') return 'Every minute';
    if (min.startsWith('*/') && hour === '*' && dom === '*' && mon === '*' && dow === '*') return `Every ${min.replace('*/', '')} minutes`;
    if (min === '0' && hour === '*' && dom === '*' && mon === '*' && dow === '*') return 'Hourly at :00';
    if (!isNaN(Number(min)) && hour === '*' && dom === '*' && mon === '*' && dow === '*') return `Hourly at :${min.padStart(2, '0')}`;
    if (hour.startsWith('*/') && dom === '*' && mon === '*' && dow === '*') return `Every ${hour.replace('*/', '')} hours at :${min.padStart(2, '0')}`;
    if (!isNaN(Number(min)) && !isNaN(Number(hour)) && dom === '*' && mon === '*' && dow === '*') {
      const h = Number(hour);
      const m = Number(min);
      return `Daily at ${h % 12 === 0 ? 12 : h % 12}:${m.toString().padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
    }
    if (!isNaN(Number(min)) && !isNaN(Number(hour)) && !isNaN(Number(dom)) && mon === '*' && dow === '*') {
      const h = Number(hour);
      const m = Number(min);
      return `Monthly on Day ${dom} at ${h % 12 === 0 ? 12 : h % 12}:${m.toString().padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
    }
  }
  return `Schedule: ${expr} (${tz})`;
}

function calculateNextRun(cronExpr: string, isEnabled: boolean, now: Date = new Date()): string {
  if (!isEnabled) return 'Paused';
  const parts = cronExpr.trim().split(/\s+/);
  if (parts.length === 5) {
    const [minStr, hourStr, domStr, monStr, dowStr] = parts;
    if (!isNaN(Number(minStr)) && !isNaN(Number(hourStr)) && domStr === '*' && monStr === '*' && dowStr === '*') {
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(hourStr), Number(minStr), 0, 0);
      if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
      return format(target, 'MMM d, HH:mm');
    }
    if (minStr.startsWith('*/') && hourStr === '*' && domStr === '*' && monStr === '*' && dowStr === '*') {
      const step = Number(minStr.replace('*/', '')) || 15;
      const nextMin = Math.floor(now.getMinutes() / step) * step + step;
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 0, 0, 0);
      target.setMinutes(nextMin);
      return format(target, 'MMM d, HH:mm');
    }
    if (!isNaN(Number(minStr)) && hourStr === '*' && domStr === '*' && monStr === '*' && dowStr === '*') {
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), Number(minStr), 0, 0);
      if (target.getTime() <= now.getTime()) target.setHours(target.getHours() + 1);
      return format(target, 'MMM d, HH:mm');
    }
    if (!isNaN(Number(minStr)) && !isNaN(Number(hourStr)) && !isNaN(Number(domStr)) && monStr === '*' && dowStr === '*') {
      let target = new Date(now.getFullYear(), now.getMonth(), Number(domStr), Number(hourStr), Number(minStr), 0, 0);
      if (target.getTime() <= now.getTime()) {
        target = new Date(now.getFullYear(), now.getMonth() + 1, Number(domStr), Number(hourStr), Number(minStr), 0, 0);
      }
      return format(target, 'MMM d, HH:mm');
    }
  }
  return 'Scheduled';
}

export default function BillingDashboardPage() {
  const navigate = useNavigate();
  const activePropertyFilter = useSelectedPropertyFilter();
  const propertyIdParam = activePropertyFilter || undefined;
  const [trendMonths, setTrendMonths] = useState<3 | 6 | 12>(6);
  const [meterView, setMeterView] = useState<'type' | 'category'>('type');
  const [utilityMetric, setUtilityMetric] = useState<'amount' | 'units'>('amount');
  const chartTheme = useChartTheme();

  const { data: summaryData, isFetching: isFetchingSummary } = useGetBillingDashboardSummaryQuery({
    propertyId: propertyIdParam,
    months: trendMonths,
  });
  const { data: cronJobsRes } = useGetCronJobsQuery();

  const billingJob = useMemo(() => {
    const list = cronJobsRes?.data;
    if (!Array.isArray(list)) return null;
    return list.find((j: any) => j.jobKey === 'billing.daily') || null;
  }, [cronJobsRes]);

  const summary = summaryData?.data;
  const isInitialLoading = isFetchingSummary && !summary;
  const currencyCode = summary?.currency || 'USD';
  const isJobEnabled = billingJob?.isEnabled ?? true;

  const stats = useMemo(() => ({
    totalInvoices: summary?.totalInvoices ?? 0,
    totalOutstanding: summary?.totalOutstanding ?? 0,
  }), [summary]);

  const monthlyTrend = summary?.monthlyTrend || [];
  const statusBreakdown = useMemo(() => {
    const list = summary?.statusBreakdown || [];
    return list
      .filter((s) => s.count > 0)
      .map((s) => ({
        ...s,
        label: STATUS_META[s.status]?.label || s.status.replace(/_/g, ' '),
        color: STATUS_META[s.status]?.color || '#64748b',
      }))
      .sort((a, b) => b.count - a.count);
  }, [summary?.statusBreakdown]);

  const agingBuckets = summary?.agingBuckets || [];
  const chargeBreakdown = summary?.revenueByChargeType || [];
  const topOverdueTenants = summary?.topOverdueTenants || [];
  const meterSummary = summary?.meterSummary;
  const meterBreakdown = meterView === 'type'
    ? (meterSummary?.byType || [])
    : (meterSummary?.byCategory || []);
  const maxMeterCount = Math.max(...meterBreakdown.map((m) => m.count), 1);
  const utilityTrend = meterSummary?.monthlyUtilityTrend || [];
  const hasUtilityData = utilityTrend.some((u) => u.units > 0 || u.amount > 0);
  const hasTrendData = monthlyTrend.some((m) => m.billed > 0 || m.collected > 0);
  const hasAgingData = agingBuckets.some((a) => a.amount > 0);
  const maxChargeAmount = Math.max(...chargeBreakdown.map((c) => c.amount), 1);

  const drilldownStatus = (statusKey: string) => {
    navigate(`/admin/billing/invoices?status=${encodeURIComponent(statusKey)}`);
  };

  return (
    <div className="billing-page bd-analytics-shell">
      {/* Clean Standard Title Row (No extra header controls) */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <LayoutDashboard size={22} />
          </div>
          <div>
            <h1>Billing Dashboard</h1>
            <p>
              {isFetchingSummary && !summary
                ? <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />
                : `${stats.totalInvoices} total`}
            </p>
          </div>
        </div>
      </div>

      {/* Compact Auto-Billing Schedule Widget */}
      <div className="bd-widget-card bd-cron-widget">
        <div className="bd-cron-left">
          <CalendarClock size={15} className="bd-cron-icon" />
          <span className="bd-cron-name">{billingJob?.name || 'Daily Recurring Billing'}</span>
          <span className={`bd-cron-pill ${isJobEnabled ? 'active' : 'paused'}`}>
            {isJobEnabled && <span className="live-dot" style={{ margin: 0, width: 6, height: 6 }} />}
            {isJobEnabled ? 'Active' : 'Paused'}
          </span>
          {billingJob?.isRunning && (
            <span className="bd-cron-pill running">
              <RefreshCw size={11} className="animate-spin" /> Running
            </span>
          )}
        </div>

        <div className="bd-cron-meta">
          <span>{getHumanSchedule(billingJob?.cronExpression || '0 2 * * *', billingJob?.timezone || 'Asia/Yangon')}</span>
          <span className="bd-sep">·</span>
          <span>
            Next: <strong>{calculateNextRun(billingJob?.cronExpression || '0 2 * * *', isJobEnabled)}</strong>
          </span>
          {billingJob?.lastRunAt && (
            <>
              <span className="bd-sep">·</span>
              <span>
                Last: {format(new Date(billingJob.lastRunAt), 'MMM d, HH:mm')}
                {billingJob.lastStatus === 'success' && <span className="bd-status-ok"> (OK)</span>}
                {billingJob.lastStatus === 'failed' && <span className="bd-status-fail"> (Failed)</span>}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Analytics Widget Grid */}
      <div className="bd-charts-grid">
        {/* Row 1: Billed vs Collected Trend + Invoice Status Donut */}
        <div className="bd-charts-row-top">
          {/* Billed vs Collected */}
          <div className="bd-widget-card bd-chart-card">
            <div className="bd-chart-header">
              <div>
                <h4 className="bd-chart-title">Billed vs Collected</h4>
                <span className="bd-chart-sub">Last {trendMonths} months ({currencyCode})</span>
              </div>
              <div className="bd-chart-controls">
                <div className="bd-chart-legend-inline">
                  <span><i className="bd-dot" style={{ background: '#3b82f6' }} />Billed</span>
                  <span><i className="bd-dot" style={{ background: '#10b981' }} />Collected</span>
                </div>
                <div className="bd-period-switch" role="group" aria-label="Trend period">
                  {([3, 6, 12] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`bd-period-btn${trendMonths === m ? ' active' : ''}`}
                      onClick={() => setTrendMonths(m)}
                    >
                      {m}M
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {isInitialLoading ? (
              <div className="bd-skel-chart" aria-busy="true">
                <div className="pms-skeleton-line" style={{ width: '100%', height: 220, borderRadius: 10 }} />
              </div>
            ) : !hasTrendData ? (
              <div className="bd-chart-empty">No billing trend data for the last {trendMonths} months</div>
            ) : (
              <div className="bd-chart-body">
                <ResponsiveContainer width="100%" height={235}>
                  <AreaChart data={monthlyTrend} margin={{ top: 8, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="bdBilledGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="bdCollectedGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridStroke} vertical={false} />
                    <XAxis
                      dataKey="month"
                      tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={52}
                      tickFormatter={(v) => formatCompactAmount(v)}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: chartTheme.tooltipBg,
                        border: `1px solid ${chartTheme.tooltipBorder}`,
                        borderRadius: 8,
                        fontSize: 12,
                        color: chartTheme.tooltipText,
                        boxShadow: chartTheme.tooltipShadow,
                      }}
                      labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600, marginBottom: 4 }}
                      itemStyle={{ color: chartTheme.tooltipText }}
                      formatter={(value: unknown, name: unknown) => [
                        formatCurrency(Number(value || 0), currencyCode),
                        name === 'billed' ? 'Billed' : 'Collected',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="billed"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      fill="url(#bdBilledGrad)"
                      dot={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="collected"
                      stroke="#10b981"
                      strokeWidth={2}
                      fill="url(#bdCollectedGrad)"
                      dot={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Invoice Status Breakdown Donut (Click-to-Drilldown) */}
          <div className="bd-widget-card bd-chart-card">
            <div className="bd-chart-header">
              <div>
                <h4 className="bd-chart-title">Invoice Status</h4>
                <span className="bd-chart-sub">Click a status to filter invoices</span>
              </div>
            </div>

            {isInitialLoading ? (
              <div className="bd-skel-donut" aria-busy="true">
                <div className="pms-skeleton-line" style={{ width: 148, height: 148, borderRadius: '50%', margin: '12px auto' }} />
                <div className="pms-skeleton-line" style={{ width: '100%', height: 14 }} />
                <div className="pms-skeleton-line" style={{ width: '88%', height: 14 }} />
                <div className="pms-skeleton-line" style={{ width: '76%', height: 14 }} />
              </div>
            ) : statusBreakdown.length === 0 ? (
              <div className="bd-chart-empty">No invoices recorded yet</div>
            ) : (
              <div className="bd-donut-layout">
                <div className="bd-donut-wrap">
                  <ResponsiveContainer width="100%" height={180}>
                    <PieChart>
                      <Pie
                        data={statusBreakdown}
                        dataKey="count"
                        nameKey="label"
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={76}
                        paddingAngle={2}
                        stroke="none"
                        onClick={(entry: any) => {
                          if (entry?.status) drilldownStatus(entry.status);
                        }}
                        style={{ cursor: 'pointer' }}
                      >
                        {statusBreakdown.map((entry) => (
                          <Cell key={entry.status} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={{
                          backgroundColor: chartTheme.tooltipBg,
                          border: `1px solid ${chartTheme.tooltipBorder}`,
                          borderRadius: 8,
                          fontSize: 12,
                          color: chartTheme.tooltipText,
                          boxShadow: chartTheme.tooltipShadow,
                        }}
                        labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600, marginBottom: 2 }}
                        itemStyle={{ color: chartTheme.tooltipText }}
                        formatter={(value: unknown, _name: unknown, props: any) => [
                          `${value} (${formatCurrency(props?.payload?.amount || 0, currencyCode)})`,
                          props?.payload?.label || '',
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="bd-donut-center">
                    <span className="bd-donut-total">{stats.totalInvoices}</span>
                    <span className="bd-donut-lbl">Invoices</span>
                  </div>
                </div>

                <div className="bd-status-legend">
                  {statusBreakdown.map((item) => (
                    <button
                      key={item.status}
                      type="button"
                      className="bd-status-row bd-status-row--clickable"
                      onClick={() => drilldownStatus(item.status)}
                    >
                      <span className="bd-status-left">
                        <i className="bd-dot" style={{ background: item.color }} />
                        <span>{item.label}</span>
                      </span>
                      <span className="bd-status-right">
                        <strong>{item.count}</strong>
                        <span className="bd-status-amt">{formatCompactAmount(item.amount)}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Row 2: Outstanding Aging Bar Chart + Revenue by Charge Type */}
        <div className="bd-charts-row-mid">
          {/* Outstanding Aging */}
          <div className="bd-widget-card bd-chart-card">
            <div className="bd-chart-header">
              <div>
                <h4 className="bd-chart-title">Outstanding Aging</h4>
                <span className="bd-chart-sub">
                  Unpaid balances — Total: <strong>{formatCurrency(stats.totalOutstanding, currencyCode)}</strong>
                </span>
              </div>
            </div>

            {isInitialLoading ? (
              <div className="bd-skel-chart" aria-busy="true">
                <div className="pms-skeleton-line" style={{ width: '100%', height: 205, borderRadius: 10 }} />
              </div>
            ) : !hasAgingData ? (
              <div className="bd-chart-empty" style={{ height: 210 }}>All invoices are settled — no outstanding balance</div>
            ) : (
              <div className="bd-chart-body">
                <ResponsiveContainer width="100%" height={210}>
                  <BarChart data={agingBuckets} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barSize={34}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridStroke} vertical={false} />
                    <XAxis
                      dataKey="bucket"
                      tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={50}
                      tickFormatter={(v) => formatCompactAmount(v)}
                    />
                    <Tooltip
                      cursor={{ fill: chartTheme.cursorFill }}
                      contentStyle={{
                        backgroundColor: chartTheme.tooltipBg,
                        border: `1px solid ${chartTheme.tooltipBorder}`,
                        borderRadius: 8,
                        fontSize: 12,
                        color: chartTheme.tooltipText,
                        boxShadow: chartTheme.tooltipShadow,
                      }}
                      labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600, marginBottom: 4 }}
                      itemStyle={{ color: chartTheme.tooltipText }}
                      formatter={(value: unknown, _name: unknown, props: any) => [
                        `${formatCurrency(Number(value || 0), currencyCode)} (${props?.payload?.count || 0} inv)`,
                        'Outstanding',
                      ]}
                    />
                    <Bar dataKey="amount" radius={[4, 4, 0, 0]}>
                      {agingBuckets.map((entry, idx) => (
                        <Cell key={entry.bucket} fill={AGING_COLORS[idx] || '#10b981'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Revenue by Charge Type */}
          <div className="bd-widget-card bd-chart-card">
            <div className="bd-chart-header">
              <div>
                <h4 className="bd-chart-title">Revenue by Charge Type</h4>
                <span className="bd-chart-sub">Billed breakdown (last {trendMonths} months)</span>
              </div>
            </div>

            {isInitialLoading ? (
              <div className="bd-skel-bars" aria-busy="true">
                {[88, 72, 58, 44].map((w, i) => (
                  <div key={i} className="bd-skel-bar-row">
                    <div className="pms-skeleton-line" style={{ width: `${Math.min(w, 60)}%`, height: 12 }} />
                    <div className="pms-skeleton-line" style={{ width: `${w}%`, height: 7, borderRadius: 999 }} />
                  </div>
                ))}
              </div>
            ) : chargeBreakdown.length === 0 ? (
              <div className="bd-chart-empty" style={{ height: 210 }}>No charge type revenue in this period</div>
            ) : (
              <div className="bd-charge-list">
                {chargeBreakdown.map((item, idx) => {
                  const color = CHARGE_COLORS[idx % CHARGE_COLORS.length];
                  const barPct = Math.max(4, Math.round((item.amount / maxChargeAmount) * 100));
                  return (
                    <div key={item.name} className="bd-charge-item">
                      <div className="bd-charge-top">
                        <span className="bd-charge-name">
                          <i className="bd-dot" style={{ background: color }} />
                          {item.name}
                        </span>
                        <span className="bd-charge-vals">
                          <strong>{formatCurrency(item.amount, currencyCode)}</strong>
                          <span className="bd-charge-pct">{item.pct}%</span>
                        </span>
                      </div>
                      <div className="bd-charge-track">
                        <div className="bd-charge-fill" style={{ width: `${barPct}%`, background: color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Row 3: Meter Setup Portfolio + Utility Consumption Trend */}
        <div className="bd-charts-row-mid">
          {/* Meter Setup Overview */}
          <div className="bd-widget-card bd-chart-card">
            <div className="bd-chart-header">
              <div>
                <h4 className="bd-chart-title">Meter Setup Overview</h4>
                <span className="bd-chart-sub">
                  {meterSummary
                    ? `${meterSummary.activeMeters} active · ${meterSummary.inactiveMeters} inactive (${meterSummary.totalMeters} total)`
                    : 'Configured meters breakdown'}
                </span>
              </div>
              <div className="bd-period-switch" role="group" aria-label="Meter breakdown view">
                <button
                  type="button"
                  className={`bd-period-btn${meterView === 'type' ? ' active' : ''}`}
                  onClick={() => setMeterView('type')}
                >
                  Type
                </button>
                <button
                  type="button"
                  className={`bd-period-btn${meterView === 'category' ? ' active' : ''}`}
                  onClick={() => setMeterView('category')}
                >
                  Category
                </button>
              </div>
            </div>

            {isInitialLoading ? (
              <div className="bd-skel-bars" aria-busy="true">
                <div className="pms-skeleton-line" style={{ width: '100%', height: 48, borderRadius: 10 }} />
                {[82, 64, 48].map((w, i) => (
                  <div key={i} className="bd-skel-bar-row">
                    <div className="pms-skeleton-line" style={{ width: `${Math.min(w, 55)}%`, height: 12 }} />
                    <div className="pms-skeleton-line" style={{ width: `${w}%`, height: 7, borderRadius: 999 }} />
                  </div>
                ))}
              </div>
            ) : !meterSummary || meterSummary.totalMeters === 0 ? (
              <div className="bd-chart-empty" style={{ height: 210 }}>No meters configured for this property</div>
            ) : (
              <div className="bd-meter-body">
                {/* This Month Reading Coverage */}
                <div className="bd-meter-coverage">
                  <div className="bd-meter-coverage-top">
                    <span className="bd-meter-coverage-lbl">This Month Readings</span>
                    <span className="bd-meter-coverage-val">
                      <strong>{meterSummary.recordedThisMonth}</strong> / {meterSummary.activeMeters}
                      <span
                        className={`bd-coverage-badge ${
                          meterSummary.readingCoveragePct >= 80
                            ? 'good'
                            : meterSummary.readingCoveragePct >= 40
                              ? 'mid'
                              : 'low'
                        }`}
                      >
                        {meterSummary.readingCoveragePct}%
                      </span>
                    </span>
                  </div>
                  <div className="bd-charge-track">
                    <div
                      className={`bd-charge-fill bd-coverage-fill--${
                        meterSummary.readingCoveragePct >= 80
                          ? 'good'
                          : meterSummary.readingCoveragePct >= 40
                            ? 'mid'
                            : 'low'
                      }`}
                      style={{ width: `${meterSummary.readingCoveragePct}%` }}
                    />
                  </div>
                </div>

                {/* Type or Category Breakdown Bars */}
                <div className="bd-charge-list">
                  {meterBreakdown.map((item, idx) => {
                    const color = METER_COLORS[idx % METER_COLORS.length];
                    const barPct = Math.max(4, Math.round((item.count / maxMeterCount) * 100));
                    const labelMap = meterView === 'type' ? METER_TYPE_LABELS : METER_CATEGORY_LABELS;
                    return (
                      <div key={item.key} className="bd-charge-item">
                        <div className="bd-charge-top">
                          <span className="bd-charge-name">
                            <i className="bd-dot" style={{ background: color }} />
                            {formatMeterLabel(labelMap, item.key)}
                          </span>
                          <span className="bd-charge-vals">
                            <strong>{item.count}</strong>
                            <span className="bd-charge-pct">{item.pct}%</span>
                          </span>
                        </div>
                        <div className="bd-charge-track">
                          <div className="bd-charge-fill" style={{ width: `${barPct}%`, background: color }} />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Usage Split Chips */}
                {meterSummary.byUsage.length > 0 && (
                  <div className="bd-meter-usage-row">
                    {meterSummary.byUsage.map((u) => (
                      <span key={u.key} className="bd-meter-usage-chip">
                        <span>{formatMeterLabel(METER_USAGE_LABELS, u.key)}</span>
                        <strong>{u.count}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Utility Consumption Trend */}
          <div className="bd-widget-card bd-chart-card">
            <div className="bd-chart-header">
              <div>
                <h4 className="bd-chart-title">Utility Consumption</h4>
                <span className="bd-chart-sub">
                  {meterSummary && hasUtilityData
                    ? utilityMetric === 'amount'
                      ? `Last ${trendMonths} months — Total: ${formatCurrency(meterSummary.totalUtilityAmount, currencyCode)}`
                      : `Last ${trendMonths} months — Total: ${meterSummary.totalUtilityUnits.toLocaleString()} units`
                    : `Last ${trendMonths} months meter records`}
                </span>
              </div>
              <div className="bd-period-switch" role="group" aria-label="Utility chart metric">
                <button
                  type="button"
                  className={`bd-period-btn${utilityMetric === 'amount' ? ' active' : ''}`}
                  onClick={() => setUtilityMetric('amount')}
                >
                  Amount
                </button>
                <button
                  type="button"
                  className={`bd-period-btn${utilityMetric === 'units' ? ' active' : ''}`}
                  onClick={() => setUtilityMetric('units')}
                >
                  Units
                </button>
              </div>
            </div>

            {isInitialLoading ? (
              <div className="bd-skel-chart" aria-busy="true">
                <div className="pms-skeleton-line" style={{ width: '100%', height: 205, borderRadius: 10 }} />
              </div>
            ) : !hasUtilityData ? (
              <div className="bd-chart-empty" style={{ height: 210 }}>No meter reading records for the last {trendMonths} months</div>
            ) : (
              <div className="bd-chart-body">
                <ResponsiveContainer width="100%" height={215}>
                  <BarChart data={utilityTrend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barSize={30}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridStroke} vertical={false} />
                    <XAxis
                      dataKey="month"
                      tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: chartTheme.tickFill, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={52}
                      tickFormatter={(v) => formatCompactAmount(v)}
                    />
                    <Tooltip
                      cursor={{ fill: chartTheme.cursorFill }}
                      contentStyle={{
                        backgroundColor: chartTheme.tooltipBg,
                        border: `1px solid ${chartTheme.tooltipBorder}`,
                        borderRadius: 8,
                        fontSize: 12,
                        color: chartTheme.tooltipText,
                        boxShadow: chartTheme.tooltipShadow,
                      }}
                      labelStyle={{ color: chartTheme.tooltipLabel, fontWeight: 600, marginBottom: 4 }}
                      itemStyle={{ color: chartTheme.tooltipText }}
                      formatter={(value: unknown, _name: unknown, props: any) =>
                        utilityMetric === 'amount'
                          ? [
                              `${formatCurrency(Number(value || 0), currencyCode)} (${Number(props?.payload?.units || 0).toLocaleString()} units)`,
                              'Utility Billed',
                            ]
                          : [
                              `${Number(value || 0).toLocaleString()} units (${formatCurrency(Number(props?.payload?.amount || 0), currencyCode)})`,
                              'Consumption',
                            ]
                      }
                    />
                    <Bar
                      dataKey={utilityMetric}
                      fill={utilityMetric === 'amount' ? '#06b6d4' : '#3b82f6'}
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>

        {/* Row 4: Top Overdue Tenants (Analytics Table Widget Style) */}
        <div className="bd-widget-card bd-chart-card">
          <div className="bd-chart-header">
            <div>
              <h4 className="bd-chart-title">Top Overdue Tenants</h4>
              <span className="bd-chart-sub">Highest past-due balances requiring follow-up</span>
            </div>
          </div>

          {isInitialLoading ? (
            <div className="bd-skel-bars" aria-busy="true">
              {[95, 86, 78].map((w, i) => (
                <div key={i} className="pms-skeleton-line" style={{ width: `${w}%`, height: 28, borderRadius: 8 }} />
              ))}
            </div>
          ) : topOverdueTenants.length === 0 ? (
            <div className="bd-chart-empty" style={{ height: 104 }}>No overdue tenants — great collection health</div>
          ) : (
            <div className="bd-overdue-list">
              {topOverdueTenants.map((t, idx) => (
                <div key={t.tenantId} className="bd-overdue-row">
                  <div className="bd-overdue-left">
                    <span className="bd-overdue-rank">{idx + 1}</span>
                    <Link to={`/admin/tenants/${t.tenantId}`} className="user-name-link">
                      {t.tenantName}
                    </Link>
                    <span className="bd-overdue-meta">
                      {t.invoiceCount} {t.invoiceCount === 1 ? 'invoice' : 'invoices'}
                    </span>
                  </div>
                  <div className="bd-overdue-right">
                    <span className={`bd-overdue-days ${t.maxDaysOverdue > 60 ? 'severe' : t.maxDaysOverdue > 30 ? 'high' : 'warn'}`}>
                      {t.maxDaysOverdue}d overdue
                    </span>
                    <span className="bd-overdue-amt">
                      {formatCurrency(t.overdueAmount, currencyCode)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
