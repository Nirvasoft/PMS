import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { TableSkeleton } from '../../components/common/SkeletonLoaders';
import { formatFullAmount, getAdaptiveAmountFontSize } from '../../utils/formatCurrency';
import { useGetPortalLeaseQuery, useGetPortalLeaseDocumentsQuery } from '../../store/api/portalApi';
import { useSelectedPortalUnitId } from '../../utils/portalActiveUnit';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import {
  FileText,
  CalendarDays,
  DollarSign,
  TrendingUp,
  Shield,
  Download,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import '../admin/BillingPage/BillingPage.css';

export default function PortalLease() {
  const navigate = useNavigate();
  const selectedUnitId = useSelectedPortalUnitId();
  const unitArg = selectedUnitId ? { unitId: selectedUnitId } : undefined;
  const { data: lease, isLoading, error } = useGetPortalLeaseQuery(unitArg);
  const { data: documents } = useGetPortalLeaseDocumentsQuery(unitArg);

  if (isLoading) {
    return (
      <div className="billing-page">
        <TableSkeleton columns={4} rows={5} />
      </div>
    );
  }

  if (error || !lease) {
    return (
      <div className="billing-page">
        <div className="page-header">
          <div className="page-title-row">
            <div className="page-icon-lg">
              <FileText size={22} />
            </div>
            <div>
              <h1>My Lease</h1>
              <p>No active lease</p>
            </div>
          </div>
        </div>
        <div className="billing-table-wrap">
          <div className="billing-empty">No active lease found.</div>
        </div>
      </div>
    );
  }

  const start = new Date(lease.startDate).getTime();
  const end = new Date(lease.endDate).getTime();
  const now = Date.now();
  const leaseProgress = end > start ? Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100)) : 0;
  const daysRemaining = Math.ceil((end - now) / (1000 * 60 * 60 * 24));
  const currency = lease.currency || 'MMK';
  const startLabel = format(new Date(lease.startDate), 'dd MMM yyyy');
  const endLabel = format(new Date(lease.endDate), 'dd MMM yyyy');

  return (
    <div className="billing-page">
      {/* Header — identical to Main PMS */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <FileText size={22} />
          </div>
          <div>
            <h1>My Lease</h1>
            <p>{lease.leaseNumber}</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <span className={`inv-status inv-status--${lease.status === 'active' ? 'paid' : 'issued'}`}>
            {lease.status}
          </span>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/portal')}
          >
            Close
          </button>
        </div>
      </div>

      {/* 4-Column Responsive KPI Strip */}
      <div className="portal-kpi-grid" id="portal-lease-highlights">
        <div className="portal-kpi-card">
          <div className="portal-kpi-top">
            <span className="portal-kpi-label">Lease Period</span>
            <span className="portal-kpi-icon is-accent">
              <CalendarDays size={15} />
            </span>
          </div>
          <div
            className="portal-kpi-value"
            style={{
              fontSize: '0.88rem',
              whiteSpace: 'normal',
              overflow: 'visible',
              textOverflow: 'unset',
              lineHeight: 1.35,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              columnGap: 5,
              rowGap: 2,
            }}
          >
            <span>{startLabel}</span>
            <span style={{ opacity: 0.7 }}>→</span>
            <span>{endLabel}</span>
          </div>
          <div className="portal-kpi-foot">
            <span className="portal-kpi-meta">
              {daysRemaining > 0 ? `${daysRemaining} days remaining` : 'Lease expired'}
            </span>
          </div>
        </div>

        <div className="portal-kpi-card">
          <div className="portal-kpi-top">
            <span className="portal-kpi-label">Monthly Rent</span>
            <span className="portal-kpi-icon is-success">
              <DollarSign size={15} />
            </span>
          </div>
          {(() => {
            const txt = `${currency} ${formatFullAmount(lease.rentAmount)}`;
            return (
              <div
                className="portal-kpi-value"
                style={{ fontSize: getAdaptiveAmountFontSize(txt, 'kpi') }}
                title={txt}
              >
                {txt}
              </div>
            );
          })()}
          <div className="portal-kpi-foot">
            <span className="portal-kpi-meta">Recurring monthly charge</span>
          </div>
        </div>

        <div className="portal-kpi-card">
          <div className="portal-kpi-top">
            <span className="portal-kpi-label">Security Deposit</span>
            <span className="portal-kpi-icon is-accent">
              <Shield size={15} />
            </span>
          </div>
          {(() => {
            const txt = `${currency} ${formatFullAmount(lease.securityDeposit)}`;
            return (
              <div
                className="portal-kpi-value"
                style={{ fontSize: getAdaptiveAmountFontSize(txt, 'kpi') }}
                title={txt}
              >
                {txt}
              </div>
            );
          })()}
          <div className="portal-kpi-foot">
            {lease.depositPaid ? (
              <span className="portal-kpi-badge is-success">
                <CheckCircle2 size={11} /> Paid
              </span>
            ) : (
              <span className="portal-kpi-meta">Recorded on lease</span>
            )}
          </div>
        </div>

        <div className="portal-kpi-card">
          <div className="portal-kpi-top">
            <span className="portal-kpi-label">Term Progress</span>
            <span className="portal-kpi-icon is-warning">
              <Clock size={15} />
            </span>
          </div>
          {(() => {
            const pct = Math.round(leaseProgress);
            const r = 22;
            const circ = 2 * Math.PI * r;
            const offset = circ - (Math.min(100, Math.max(0, pct)) / 100) * circ;
            const ringColor =
              daysRemaining <= 30 ? '#ef4444' : daysRemaining <= 60 ? '#f59e0b' : '#10b981';
            return (
              <div className="portal-lease-ring-row">
                <div className="portal-lease-ring-wrap" aria-label={`Lease ${pct}% elapsed`}>
                  <svg width="54" height="54" viewBox="0 0 54 54">
                    <circle
                      cx="27"
                      cy="27"
                      r={r}
                      fill="none"
                      stroke="rgba(143, 181, 162, 0.2)"
                      strokeWidth="5"
                    />
                    <circle
                      cx="27"
                      cy="27"
                      r={r}
                      fill="none"
                      stroke={ringColor}
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={circ}
                      strokeDashoffset={offset}
                      transform="rotate(-90 27 27)"
                    />
                  </svg>
                  <span className="portal-lease-ring-pct">{pct}%</span>
                </div>
                <div className="portal-lease-ring-info">
                  <div className="portal-lease-ring-days">
                    {daysRemaining > 0 ? `${daysRemaining}d left` : 'Expired'}
                  </div>
                  {daysRemaining > 0 && daysRemaining <= 30 ? (
                    <span className="portal-kpi-badge is-danger">Renewal Soon</span>
                  ) : (
                    <span className="portal-kpi-meta">Ends {endLabel}</span>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* 2-Column Main Content Grid */}
      <div className="portal-dash-grid">
        {/* Lease Details & Progress Card */}
        <div className="portal-dash-card">
          <div className="portal-dash-card-head">
            <div className="portal-dash-card-title">
              <TrendingUp size={15} />
              <h3>Lease Details &amp; Progress</h3>
            </div>
          </div>
          <div className="portal-dash-card-body">
            <div className="portal-kv-list">
              <div className="portal-kv-row">
                <span className="portal-kv-label">Lease Number</span>
                <span className="portal-kv-val">{lease.leaseNumber}</span>
              </div>
              <div className="portal-kv-row">
                <span className="portal-kv-label">Start Date</span>
                <span className="portal-kv-val">{startLabel}</span>
              </div>
              <div className="portal-kv-row">
                <span className="portal-kv-label">End Date</span>
                <span className="portal-kv-val">{endLabel}</span>
              </div>
              <div className="portal-kv-row">
                <span className="portal-kv-label">Monthly Rent</span>
                <span className="portal-kv-val is-accent">
                  {currency} {formatFullAmount(lease.rentAmount)}
                </span>
              </div>
              <div className="portal-kv-row">
                <span className="portal-kv-label">Security Deposit</span>
                <span className="portal-kv-val">
                  {currency} {formatFullAmount(lease.securityDeposit)}
                </span>
              </div>
            </div>

            <div className="portal-progress-block">
              <div className="portal-progress-head">
                <span>{startLabel}</span>
                <span>{daysRemaining > 0 ? `${daysRemaining} days remaining` : 'Expired'}</span>
                <span>{endLabel}</span>
              </div>
              <div className="portal-progress-track">
                <div className="portal-progress-fill" style={{ width: `${leaseProgress}%` }} />
              </div>
            </div>

            {lease.specialConditions && (
              <div style={{ marginTop: 16 }}>
                <div
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    color: 'var(--text-muted)',
                    marginBottom: 6,
                  }}
                >
                  Special Conditions
                </div>
                <div className="portal-inv-desc-box" style={{ whiteSpace: 'pre-wrap' }}>
                  {lease.specialConditions}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Lease Documents Card */}
        <div className="portal-dash-card" id="portal-lease-documents">
          <div className="portal-dash-card-head">
            <div className="portal-dash-card-title">
              <FileText size={15} />
              <h3>Lease Documents</h3>
            </div>
          </div>
          <div className="portal-dash-card-body">
            {!documents?.length ? (
              <div className="portal-dash-empty">
                <p>No lease documents available.</p>
              </div>
            ) : (
              <div className="portal-ticket-list">
                {documents.map((d: any) => (
                  <div key={d.id} className="portal-ticket-row" style={{ cursor: 'default' }}>
                    <div className="portal-ticket-row-left">
                      <span className="portal-ticket-row-title">{d.originalName}</span>
                      <span className="portal-ticket-row-meta">
                        {(Number(d.fileSize || 0) / 1024).toFixed(0)} KB ·{' '}
                        {d.createdAt ? format(new Date(d.createdAt), 'dd MMM yyyy') : '—'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="pms-act-btn pms-act-btn--outline"
                      style={{ height: 28, padding: '0 10px', fontSize: '0.75rem' }}
                      title="Download document"
                    >
                      <Download size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Rent Escalation Schedule (if configured) */}
      {lease.escalationSchedule?.length > 0 && (
        <div className="billing-table-wrap" style={{ marginTop: 16 }}>
          <div className="portal-dash-card-head">
            <div className="portal-dash-card-title">
              <TrendingUp size={15} />
              <h3>Rent Escalation Schedule</h3>
            </div>
          </div>
          <TableScrollWrapper>
            <table className="billing-table portal-mobile-cards">
              <thead>
                <tr>
                  <th>Effective Date</th>
                  <th className="text-right">New Rent</th>
                  <th className="text-right">Increase</th>
                  <th className="text-center">Status</th>
                </tr>
              </thead>
              <tbody>
                {lease.escalationSchedule.map((e: any, i: number) => (
                  <tr key={i}>
                    <td className="pmc-primary">{format(new Date(e.effectiveDate), 'dd MMM yyyy')}</td>
                    <td className="text-right" data-label="New Rent">
                      <span className="cell-amount">
                        {currency} {formatFullAmount(e.newRentAmount)}
                      </span>
                    </td>
                    <td className="text-right" data-label="Increase">
                      <span className="cell-amount">
                        {e.increaseType === 'percentage'
                          ? `${Number(e.increaseValue)}%`
                          : `${currency} ${formatFullAmount(e.increaseValue)}`}
                      </span>
                    </td>
                    <td className="text-center pmc-status">
                      <span className={`inv-status inv-status--${e.status === 'applied' ? 'paid' : 'issued'}`}>
                        {e.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScrollWrapper>
        </div>
      )}
    </div>
  );
}
