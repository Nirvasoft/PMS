import { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { Zap, Droplets, TrendingUp, TrendingDown, Gauge } from 'lucide-react';
import { useGetPortalUtilityUsageQuery } from '../../store/api/portalApi';
import { formatFullAmount, getAdaptiveAmountFontSize } from '../../utils/formatCurrency';

export default function PortalUtilityUsageCard() {
  const { data, isLoading } = useGetPortalUtilityUsageQuery();
  const [metric, setMetric] = useState<'units' | 'cost'>('units');

  if (isLoading || !data) return null;

  const { monthly, summary, currency } = data;
  const hasData = monthly.length > 0;

  return (
    <div className="portal-dash-card portal-utility-card" id="portal-utility-usage">
      <div className="portal-dash-card-head">
        <div className="portal-dash-card-title">
          <Gauge size={15} />
          <h3>Monthly Utility Usage</h3>
        </div>
        <div className="portal-util-toggle" role="tablist" aria-label="Utility metric">
          <button
            type="button"
            role="tab"
            aria-selected={metric === 'units'}
            className={`portal-util-toggle-btn${metric === 'units' ? ' active' : ''}`}
            onClick={() => setMetric('units')}
          >
            Units
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={metric === 'cost'}
            className={`portal-util-toggle-btn${metric === 'cost' ? ' active' : ''}`}
            onClick={() => setMetric('cost')}
          >
            Cost
          </button>
        </div>
      </div>

      <div className="portal-dash-card-body">
        {!hasData ? (
          <div className="portal-dash-empty" style={{ padding: '20px 12px' }}>
            <p>No utility meter readings recorded for Unit {data.unitNumber} yet.</p>
          </div>
        ) : (
          <>
            {/* Summary Strip: Electricity vs Water + Month-over-Month % */}
            <div className="portal-util-summary-grid">
              <div className="portal-util-stat">
                <div className="portal-util-stat-top">
                  <span className="portal-util-stat-icon is-elec">
                    <Zap size={14} />
                  </span>
                  <span className="portal-util-stat-label">
                    Electricity{summary.latestMonth ? ` (${summary.latestMonth})` : ''}
                  </span>
                </div>
                {(() => {
                  const txt =
                    metric === 'units'
                      ? `${summary.electricity.currentUnits.toLocaleString()} kWh`
                      : `${currency} ${formatFullAmount(summary.electricity.currentCost)}`;
                  return (
                    <div
                      className="portal-util-stat-val"
                      style={{ fontSize: getAdaptiveAmountFontSize(txt, 'kpi') }}
                      title={txt}
                    >
                      {txt}
                    </div>
                  );
                })()}
                {summary.electricity.pctChange !== null && (
                  <span
                    className={`portal-util-delta ${summary.electricity.pctChange > 0 ? 'is-up' : 'is-down'}`}
                  >
                    {summary.electricity.pctChange > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                    {summary.electricity.pctChange > 0 ? '+' : ''}
                    {summary.electricity.pctChange}% vs prev
                  </span>
                )}
              </div>

              <div className="portal-util-stat">
                <div className="portal-util-stat-top">
                  <span className="portal-util-stat-icon is-water">
                    <Droplets size={14} />
                  </span>
                  <span className="portal-util-stat-label">
                    Water{summary.latestMonth ? ` (${summary.latestMonth})` : ''}
                  </span>
                </div>
                {(() => {
                  const txt =
                    metric === 'units'
                      ? `${summary.water.currentUnits.toLocaleString()} units`
                      : `${currency} ${formatFullAmount(summary.water.currentCost)}`;
                  return (
                    <div
                      className="portal-util-stat-val"
                      style={{ fontSize: getAdaptiveAmountFontSize(txt, 'kpi') }}
                      title={txt}
                    >
                      {txt}
                    </div>
                  );
                })()}
                {summary.water.pctChange !== null && (
                  <span
                    className={`portal-util-delta ${summary.water.pctChange > 0 ? 'is-up' : 'is-down'}`}
                  >
                    {summary.water.pctChange > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                    {summary.water.pctChange > 0 ? '+' : ''}
                    {summary.water.pctChange}% vs prev
                  </span>
                )}
              </div>
            </div>

            {/* Interactive Bar Chart */}
            <div className="portal-util-chart-wrap">
              <ResponsiveContainer width="100%" height={210}>
                <BarChart data={monthly} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(143,181,162,0.14)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#8fb5a2', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#8fb5a2', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))}
                  />
                  <Tooltip
                    contentStyle={{
                      background: '#0d1915',
                      border: '1px solid rgba(143,181,162,0.28)',
                      borderRadius: 10,
                      fontSize: '0.78rem',
                      color: '#f8fafc',
                    }}
                    formatter={(value: any, name: any) => {
                      const num = Number(value || 0).toLocaleString();
                      if (metric === 'cost') return [`${currency} ${num}`, name];
                      return [num, name];
                    }}
                  />
                  <Bar
                    dataKey={metric === 'units' ? 'electricityUnits' : 'electricityCost'}
                    name="Electricity"
                    fill="#10b981"
                    radius={[5, 5, 0, 0]}
                    maxBarSize={24}
                  />
                  <Bar
                    dataKey={metric === 'units' ? 'waterUnits' : 'waterCost'}
                    name="Water"
                    fill="#38bdf8"
                    radius={[5, 5, 0, 0]}
                    maxBarSize={24}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
