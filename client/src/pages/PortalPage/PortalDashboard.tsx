import { format } from 'date-fns';
import { TableSkeleton } from '../../components/common/SkeletonLoaders';
import { isSafeExternalUrl, isSafeInternalPath } from '../../utils/sanitize';
import { formatFullAmount, getAdaptiveAmountFontSize } from '../../utils/formatCurrency';
import { useGetPortalDashboardQuery } from '../../store/api/portalApi';
import { useSelectedPortalUnitId } from '../../utils/portalActiveUnit';
import PortalUtilityUsageCard from './PortalUtilityUsageCard';
import { useNavigate } from 'react-router-dom';
import {
  DollarSign,
  CalendarDays,
  Wrench,
  AlertTriangle,
  ChevronRight,
  Phone,
  TrendingUp,
  CheckCircle2,
  Plus,
} from 'lucide-react';

function formatResidentDisplayName(firstName?: string | null, lastName?: string | null): string {
  const l = (lastName || '').trim();
  const f = (firstName || '').trim();
  return l || f || 'Tenant';
}

export default function PortalDashboard() {
  const selectedUnitId = useSelectedPortalUnitId();
  const { data, isLoading, error } = useGetPortalDashboardQuery(
    selectedUnitId ? { unitId: selectedUnitId } : undefined,
  );
  const navigate = useNavigate();

  if (isLoading) {
    return (
      <div className="page-content portal-page">
        <TableSkeleton columns={4} rows={5} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="page-content portal-page">
        <div className="portal-empty-state">
          <AlertTriangle size={40} style={{ color: 'var(--warning)', marginBottom: 10 }} />
          <h2>Portal Not Available</h2>
          <p>No active residence found for your account. Please contact your property manager.</p>
        </div>
      </div>
    );
  }

  const { resident, unit, property, lease, invoiceSummary, openTickets, branding } = data;
  const showMaintenance = branding?.showMaintenance !== false;
  const hasSupportContact = Boolean(branding?.supportEmail || branding?.supportPhone);
  const currency = lease?.currency || 'MMK';
  const displayName = formatResidentDisplayName(resident.firstName, resident.lastName);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  let leaseProgress = 0;
  if (lease) {
    const start = new Date(lease.startDate).getTime();
    const end = new Date(lease.endDate).getTime();
    const now = Date.now();
    if (end > start) {
      leaseProgress = Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
    }
  }

  return (
    <div className="page-content portal-page portal-dash">
      {/* #2 Gradient Hero Balance Card (Wallet-Style on Mobile & Compact Welcome Header on Desktop) */}
      <div className="portal-hero-wallet" id="portal-welcome-banner">
        <div className="portal-hero-wallet-top">
          <div className="portal-hero-wallet-greet">
            <span className="portal-hero-wallet-eyebrow">{greeting}</span>
            <h1>{displayName}</h1>
          </div>
          <div className="portal-hero-top-actions">
            <span className="portal-hero-unit-pill">Unit {unit.unitNumber}</span>
            <button
              type="button"
              className="portal-hero-desktop-cta"
              onClick={() => navigate('/portal/invoices')}
            >
              <span>View Invoices</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
        <p className="portal-hero-wallet-prop">
          <span>{property.name}</span>
          {lease?.leaseNumber && (
            <>
              <span className="portal-dash-dot">·</span>
              <span>{lease.leaseNumber}</span>
            </>
          )}
        </p>
        {branding?.welcomeMessage && (
          <p className="portal-hero-wallet-prop" style={{ marginTop: 4, opacity: 0.9 }}>
            {branding.welcomeMessage}
          </p>
        )}

        <div className="portal-hero-wallet-balance-row">
          <div style={{ minWidth: 0, flex: 1 }}>
            <span className="portal-hero-wallet-bal-label">Outstanding Balance</span>
            {(() => {
              const txt = `${currency} ${formatFullAmount(invoiceSummary.outstanding)}`;
              return (
                <div
                  className="portal-hero-wallet-bal-val"
                  style={{ fontSize: getAdaptiveAmountFontSize(txt, 'hero') }}
                  title={txt}
                >
                  {txt}
                </div>
              );
            })()}
          </div>
          <button
            type="button"
            className="portal-hero-wallet-cta"
            onClick={() => navigate('/portal/invoices')}
          >
            <span>View Invoices</span>
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="portal-hero-wallet-foot">
          {invoiceSummary.overdueCount > 0 ? (
            <span className="portal-hero-pill is-danger">
              <AlertTriangle size={11} /> {invoiceSummary.overdueCount} overdue
            </span>
          ) : (
            <span className="portal-hero-pill is-success">
              <CheckCircle2 size={11} /> Up to date
            </span>
          )}
          {invoiceSummary.nextDueDate && (
            <span className="portal-hero-meta">
              Next due {format(new Date(invoiceSummary.nextDueDate), 'dd MMM yyyy')}
            </span>
          )}
        </div>
      </div>

      {/* Responsive KPI Strip (auto-fit, never overflows horizontally) */}
      <div className="portal-kpi-grid">
        {/* 1. Outstanding Balance */}
        <button
          type="button"
          className="portal-kpi-card is-clickable"
          id="portal-outstanding-balance"
          onClick={() => navigate('/portal/invoices')}
        >
          <div className="portal-kpi-top">
            <span className="portal-kpi-label">Outstanding Balance</span>
            <span className={`portal-kpi-icon ${invoiceSummary.overdueCount > 0 ? 'is-danger' : 'is-accent'}`}>
              <DollarSign size={15} />
            </span>
          </div>
          {(() => {
            const txt = `${currency} ${formatFullAmount(invoiceSummary.outstanding)}`;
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
            {invoiceSummary.overdueCount > 0 ? (
              <span className="portal-kpi-badge is-danger">
                <AlertTriangle size={11} /> {invoiceSummary.overdueCount} overdue
              </span>
            ) : (
              <span className="portal-kpi-badge is-success">
                <CheckCircle2 size={11} /> Up to date
              </span>
            )}
            {invoiceSummary.nextDueDate && (
              <span className="portal-kpi-meta">
                Due {format(new Date(invoiceSummary.nextDueDate), 'dd MMM yyyy')}
              </span>
            )}
          </div>
        </button>

        {/* 2. Paid This Month */}
        <div className="portal-kpi-card">
          <div className="portal-kpi-top">
            <span className="portal-kpi-label">Paid This Month</span>
            <span className="portal-kpi-icon is-success">
              <TrendingUp size={15} />
            </span>
          </div>
          {(() => {
            const txt = `${currency} ${formatFullAmount(invoiceSummary.paidThisMonth)}`;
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
            <span className="portal-kpi-meta">Current billing month</span>
          </div>
        </div>

        {/* 3. Open Requests */}
        {showMaintenance && (
          <button
            type="button"
            className="portal-kpi-card is-clickable"
            onClick={() => navigate('/portal/maintenance')}
          >
            <div className="portal-kpi-top">
              <span className="portal-kpi-label">Open Requests</span>
              <span className="portal-kpi-icon is-warning">
                <Wrench size={15} />
              </span>
            </div>
            <div className="portal-kpi-value">{openTickets.length}</div>
            <div className="portal-kpi-foot">
              <span className="portal-kpi-meta">
                {openTickets.length === 0 ? 'No open requests' : 'View maintenance tickets'}
              </span>
            </div>
          </button>
        )}

        {/* 4. Lease Status */}
        <button
          type="button"
          className="portal-kpi-card is-clickable"
          onClick={() => navigate('/portal/lease')}
        >
          <div className="portal-kpi-top">
            <span className="portal-kpi-label">Lease Status</span>
            <span className="portal-kpi-icon is-accent">
              <CalendarDays size={15} />
            </span>
          </div>
          <div className="portal-kpi-value">
            {lease
              ? lease.daysUntilExpiry != null && lease.daysUntilExpiry > 0
                ? `${lease.daysUntilExpiry} days left`
                : lease.status.charAt(0).toUpperCase() + lease.status.slice(1)
              : '—'}
          </div>
          <div className="portal-kpi-foot">
            <span className="portal-kpi-meta">
              {lease ? `Ends ${format(new Date(lease.endDate), 'dd MMM yyyy')}` : 'No active lease'}
            </span>
          </div>
        </button>
      </div>

      {/* Quick Actions (if configured) */}
      {data.quickActions && data.quickActions.length > 0 && (
        <div className="portal-dash-section" id="portal-quick-actions">
          <h3 className="portal-dash-section-title">Quick Actions</h3>
          <div className="portal-quick-actions-grid">
            {data.quickActions.map((qa) => (
              <button
                key={qa.id}
                type="button"
                className="portal-quick-action-btn"
                onClick={() => {
                  if (qa.actionType === 'page' && qa.actionUrl && isSafeInternalPath(qa.actionUrl)) {
                    navigate(qa.actionUrl);
                  } else if (qa.actionType === 'link' && qa.actionUrl && isSafeExternalUrl(qa.actionUrl)) {
                    window.open(qa.actionUrl, '_blank', 'noopener,noreferrer');
                  }
                }}
              >
                <span className="portal-qa-icon">{qa.icon || '⚡'}</span>
                <span className="portal-qa-label">{qa.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 2-Column Main Content Grid */}
      <div className="portal-dash-grid">
        {/* Lease Summary Card */}
        {lease && (
          <div className="portal-dash-card" id="portal-lease-summary">
            <div className="portal-dash-card-head">
              <div className="portal-dash-card-title">
                <CalendarDays size={15} />
                <h3>Lease Summary</h3>
              </div>
              <button
                type="button"
                className="portal-dash-link"
                onClick={() => navigate('/portal/lease')}
              >
                <span>View Details</span>
                <ChevronRight size={14} />
              </button>
            </div>

            <div className="portal-dash-card-body">
              <div className="portal-kv-list">
                <div className="portal-kv-row">
                  <span className="portal-kv-label">Lease Number</span>
                  <span className="portal-kv-val">{lease.leaseNumber}</span>
                </div>
                <div className="portal-kv-row">
                  <span className="portal-kv-label">Unit</span>
                  <span className="portal-kv-val">Unit {unit.unitNumber}</span>
                </div>
                <div className="portal-kv-row">
                  <span className="portal-kv-label">Lease Period</span>
                  <span className="portal-kv-val">
                    {format(new Date(lease.startDate), 'dd MMM yyyy')} → {format(new Date(lease.endDate), 'dd MMM yyyy')}
                  </span>
                </div>
                <div className="portal-kv-row">
                  <span className="portal-kv-label">Monthly Rent</span>
                  <span className="portal-kv-val is-accent">
                    {lease.currency} {formatFullAmount(lease.rentAmount)}
                  </span>
                </div>
                <div className="portal-kv-row">
                  <span className="portal-kv-label">Status</span>
                  <span className={`status-badge ${lease.status === 'active' ? 'active' : 'warning'}`}>
                    {lease.status}
                  </span>
                </div>
              </div>

              <div className="portal-progress-block">
                <div className="portal-progress-head">
                  <span>Lease Progress</span>
                  <span>
                    {lease.daysUntilExpiry != null && lease.daysUntilExpiry > 0
                      ? `${lease.daysUntilExpiry} days remaining`
                      : lease.status === 'active'
                        ? 'Expiring soon'
                        : lease.status}
                  </span>
                </div>
                <div className="portal-progress-track">
                  <div className="portal-progress-fill" style={{ width: `${leaseProgress}%` }} />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Open Maintenance Requests Card */}
        {showMaintenance && (
          <div className="portal-dash-card" id="portal-open-tickets">
            <div className="portal-dash-card-head">
              <div className="portal-dash-card-title">
                <Wrench size={15} />
                <h3>Open Maintenance Requests</h3>
              </div>
              <button
                type="button"
                className="portal-dash-link"
                onClick={() => navigate('/portal/maintenance')}
              >
                <span>View All</span>
                <ChevronRight size={14} />
              </button>
            </div>

            <div className="portal-dash-card-body">
              {openTickets.length === 0 ? (
                <div className="portal-dash-empty">
                  <p>No open maintenance requests.</p>
                  <button
                    type="button"
                    className="pms-act-btn pms-act-btn--primary"
                    onClick={() => navigate('/portal/maintenance', { state: { showForm: true } })}
                  >
                    <Plus size={14} />
                    <span>Submit a Request</span>
                  </button>
                </div>
              ) : (
                <div className="portal-ticket-list">
                  {openTickets.map((t) => (
                    <div
                      key={t.id}
                      className="portal-ticket-row"
                      onClick={() => navigate('/portal/maintenance')}
                    >
                      <div className="portal-ticket-row-left">
                        <span className="portal-ticket-row-title">{t.title}</span>
                        <span className="portal-ticket-row-meta">
                          {t.ticketNumber} · {format(new Date(t.createdAt), 'dd MMM yyyy')}
                        </span>
                      </div>
                      <span className={`portal-status-badge status-${t.status.replace(/_/g, '-')}`}>
                        {t.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* #1 Monthly Utility Meter Usage Chart */}
      <div style={{ marginTop: 14 }}>
        <PortalUtilityUsageCard />
      </div>

      {/* Property Contacts & Portal Support */}
      {(property.contacts.length > 0 || hasSupportContact) && (
        <div className="portal-dash-card" style={{ marginTop: 14 }}>
          <div className="portal-dash-card-head">
            <div className="portal-dash-card-title">
              <Phone size={15} />
              <h3>Property Contacts</h3>
            </div>
          </div>
          <div className="portal-dash-card-body">
            <div className="portal-contacts-grid">
              {branding?.supportPhone && (
                <div className="portal-contact-tile">
                  <span className="portal-contact-tile-role">Portal Support</span>
                  <span className="portal-contact-tile-name">Support Hotline</span>
                  <a href={`tel:${branding.supportPhone}`} className="portal-contact-tile-phone">
                    {branding.supportPhone}
                  </a>
                </div>
              )}
              {branding?.supportEmail && (
                <div className="portal-contact-tile">
                  <span className="portal-contact-tile-role">Portal Support</span>
                  <span className="portal-contact-tile-name">Support Email</span>
                  <a href={`mailto:${branding.supportEmail}`} className="portal-contact-tile-phone">
                    {branding.supportEmail}
                  </a>
                </div>
              )}
              {property.contacts.map((c, i) => (
                <div key={i} className="portal-contact-tile">
                  <span className="portal-contact-tile-role">{c.role.replace(/_/g, ' ')}</span>
                  <span className="portal-contact-tile-name">{c.name}</span>
                  <span className="portal-contact-tile-phone">{c.phone}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
