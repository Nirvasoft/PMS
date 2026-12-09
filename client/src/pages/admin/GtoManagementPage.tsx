import { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AddFilterBar, type FilterFieldDef } from '../../components/common/AddFilterBar';
import {
  useGetGtoSubmissionsQuery, useGetGtoSummaryQuery, useVerifyGtoMutation,
  useGetGtoPendingAlertsQuery,
} from '../../store/api/mallApi';
import { useSelectedPropertyId } from '../../hooks/useSelectedPropertyId';
import { AlertTriangle, Clock, CheckCircle, ChevronDown, ChevronUp, DollarSign } from 'lucide-react';
import { PermissionGuard } from '../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../components/TableScrollWrapper';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export default function GtoManagementPage() {
  
  const propertyId = useSelectedPropertyId();

  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();
  const [month, setMonth] = useState(currentMonth);
  const [year, setYear] = useState(currentYear);
  const gtoFilterFields = useMemo<FilterFieldDef[]>(() => [
    {
      key: 'month',
      label: 'Month',
      options: MONTH_NAMES.map((m, i) => ({ value: String(i + 1), label: m })),
    },
    {
      key: 'year',
      label: 'Year',
      options: Array.from(new Set([2024, 2025, 2026, currentYear]))
        .sort((a, b) => a - b)
        .map((y) => ({ value: String(y), label: String(y) })),
    },
  ], [currentYear]);
  const [verifyModal, setVerifyModal] = useState<any>(null);
  const [verifyData, setVerifyData] = useState({ verified: true, variancePct: 0, notes: '' });

  const { data: gtoData, isLoading } = useGetGtoSubmissionsQuery(
    { propertyId, month, year },
    { skip: !propertyId }
  );
  const { data: summaryData } = useGetGtoSummaryQuery(
    { propertyId, month, year },
    { skip: !propertyId }
  );
  const [verifyGto] = useVerifyGtoMutation();

  const { data: alertsData } = useGetGtoPendingAlertsQuery(
    { propertyId, month, year },
    { skip: !propertyId }
  );
  const pendingAlerts = alertsData?.data?.alerts || [];
  const [showAlerts, setShowAlerts] = useState(true);

  const submissions = gtoData?.data || [];
  const summary = summaryData?.data;

  const handleVerify = async () => {
    if (!verifyModal) return;
    try {
      await verifyGto({ id: verifyModal.id, data: verifyData }).unwrap();
      setVerifyModal(null);
    } catch (e) { console.error(e); }
  };

  return (
    <div className="page-content">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <DollarSign size={22} />
          </div>
          <div>
            <h1>GTO Management</h1>
            <p>{submissions.length} total</p>
          </div>
        </div>
      </div>

      {/* Month/Year Filters */}
      <div className="mall-filter-bar">
        <AddFilterBar
          fields={gtoFilterFields}
          values={{ month: String(month), year: String(year) }}
          onChange={(key, value) => {
            if (key === 'month') setMonth(value ? Number(value) : currentMonth);
            else if (key === 'year') setYear(value ? Number(value) : currentYear);
          }}
          onClearAll={() => {
            setMonth(currentMonth);
            setYear(currentYear);
          }}
        />
      </div>

      {/* Summary Cards */}
      {summary && (
        <div className="mall-gto-summary-row">
          <div className="mall-gto-summary-card">
            <span className="mall-gto-summary-label">Submissions</span>
            <span className="mall-gto-summary-value">{summary.submitted} / {summary.totalShopsRequired}</span>
            {summary.pending > 0 && (
              <span className="mall-gto-pending-badge">{summary.pending} pending</span>
            )}
          </div>
          <div className="mall-gto-summary-card">
            <span className="mall-gto-summary-label">Total GTO</span>
            <span className="mall-gto-summary-value">${summary.totalGto.toLocaleString()}</span>
          </div>
          <div className="mall-gto-summary-card">
            <span className="mall-gto-summary-label">Base Rent</span>
            <span className="mall-gto-summary-value">${summary.totalBaseRent.toLocaleString()}</span>
          </div>
          <div className="mall-gto-summary-card">
            <span className="mall-gto-summary-label">% Rent Revenue</span>
            <span className="mall-gto-summary-value mall-gto-pct-rent">+${summary.totalPercentageRent.toLocaleString()}</span>
          </div>
          <div className="mall-gto-summary-card">
            <span className="mall-gto-summary-label">Total Rent</span>
            <span className="mall-gto-summary-value">${summary.totalRent.toLocaleString()}</span>
          </div>
        </div>
      )}

      {/* Pending Alerts Panel */}
      {pendingAlerts.length > 0 && (
        <div className="gto-alerts-panel">
          <div
            className="gto-alerts-header"
            onClick={() => setShowAlerts(!showAlerts)}
            style={{ cursor: 'pointer' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={16} style={{ color: '#f59e0b' }} />
              <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-primary)' }}>
                {pendingAlerts.length} Pending GTO Submission{pendingAlerts.length !== 1 ? 's' : ''}
              </span>
              {pendingAlerts.filter((a: any) => a.isOverdue).length > 0 && (
                <span className="gto-alert-count-badge critical">
                  {pendingAlerts.filter((a: any) => a.isOverdue).length} overdue
                </span>
              )}
              {pendingAlerts.filter((a: any) => !a.isOverdue && a.daysUntilDue <= 3).length > 0 && (
                <span className="gto-alert-count-badge warning">
                  {pendingAlerts.filter((a: any) => !a.isOverdue && a.daysUntilDue <= 3).length} due soon
                </span>
              )}
            </div>
            {showAlerts ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </div>

          {showAlerts && (
            <div className="gto-alerts-body">
              {pendingAlerts.map((alert: any) => (
                <div
                  key={alert.leaseId}
                  className={`gto-alert-item gto-alert-${alert.severity}`}
                >
                  <div className="gto-alert-icon">
                    {alert.isOverdue ? <AlertTriangle size={14} /> : <Clock size={14} />}
                  </div>
                  <div className="gto-alert-content">
                    <div className="gto-alert-title">
                      <strong>{alert.tenantName}</strong>
                      <span className="gto-alert-unit">Unit {alert.unitNumber}</span>
                      {alert.leaseNumber && <span className="gto-alert-lease">Lease {alert.leaseNumber}</span>}
                    </div>
                    <div className="gto-alert-meta">
                      {alert.isOverdue ? (
                        <span className="gto-alert-overdue">
                          {Math.abs(alert.daysUntilDue)} day{Math.abs(alert.daysUntilDue) !== 1 ? 's' : ''} overdue
                        </span>
                      ) : alert.daysUntilDue === 0 ? (
                        <span className="gto-alert-today">Due today</span>
                      ) : (
                        <span className="gto-alert-upcoming">
                          Due in {alert.daysUntilDue} day{alert.daysUntilDue !== 1 ? 's' : ''}
                        </span>
                      )}
                      <span className="gto-alert-due-date">
                        Due by {alert.gtoReportingDay}{['st','nd','rd'][((alert.gtoReportingDay+90)%100-10)%10-1]||'th'} of {MONTH_NAMES[month-1]}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* All caught up */}
      {summary && summary.pending === 0 && (
        <div className="gto-all-caught-up">
          <CheckCircle size={18} style={{ color: '#10b981' }} />
          <span>All GTO submissions received for {MONTH_NAMES[month - 1]} {year}</span>
        </div>
      )}

      {/* Submissions Table */}
      {isLoading ? (
        <div className="mall-loading">Loading submissions...</div>
      ) : (
        <div className="mall-table-wrap">
          <TableScrollWrapper>
          <table className="mall-table">
            <thead>
              <tr>
                <th>Shop</th>
                <th>Tenant</th>
                <th>Lease</th>
                <th className="text-right">GTO</th>
                <th className="text-right">Base Rent</th>
                <th className="text-right">% Rent</th>
                <th className="text-right">Total Due</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {submissions.map((gto: any) => (
                <tr key={gto.id}>
                  <td><strong>{gto.unit?.unitNumber}</strong></td>
                  <td>{gto.tenant?.companyName}</td>
                  <td>{gto.lease?.leaseNumber}</td>
                  <td className="text-right">${Number(gto.grossTurnover).toLocaleString()}</td>
                  <td className="text-right">${Number(gto.baseRent || 0).toLocaleString()}</td>
                  <td className="text-right">
                    {Number(gto.percentageRent) > 0 ? (
                      <span className="mall-gto-pct-rent">+${Number(gto.percentageRent).toLocaleString()}</span>
                    ) : '-'}
                  </td>
                  <td className="text-right"><strong>${Number(gto.totalRentDue || 0).toLocaleString()}</strong></td>
                  <td>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className={`mall-status-badge mall-status-${gto.verified ? 'verified' : 'pending'}`}>
                        {gto.verified ? '✓ Verified' : 'Pending'}
                      </span>
                      {gto.posValidated && (
                        <span className="mall-status-badge mall-status-active" title="POS data matches reported GTO within 5%">
                          ✓ POS
                        </span>
                      )}
                      {gto.verified && !gto.posValidated && gto.variancePct != null && Number(gto.variancePct) > 0.05 && (
                        <span className="mall-status-badge mall-status-pending" title={`POS variance: ${(Number(gto.variancePct) * 100).toFixed(1)}%`}>
                          ⚠ {(Number(gto.variancePct) * 100).toFixed(1)}%
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    {!gto.verified && (
                      <PermissionGuard permission="mall-gto.write">
                        <button
                          className="mall-btn-sm"
                          onClick={() => { setVerifyModal(gto); setVerifyData({ verified: true, variancePct: 0, notes: '' }); }}
                        >
                          Verify
                        </button>
                      </PermissionGuard>
                    )}
                  </td>
                </tr>
              ))}
              {submissions.length === 0 && (
                <tr><td colSpan={9} className="mall-table-empty">No submissions for this period</td></tr>
              )}
            </tbody>
          </table>
          </TableScrollWrapper>
        </div>
      )}

      {/* Verify Modal */}
      {verifyModal && createPortal(
        <div className="mall-modal-overlay">
          <div className="mall-modal mall-modal-sm" onClick={e => e.stopPropagation()}>
            <div className="mall-modal-header">
              <h3>Verify GTO Submission</h3>
              <button className="mall-modal-close" onClick={() => setVerifyModal(null)}>✕</button>
            </div>
            <div className="mall-modal-body">
              <p>Verify GTO of <strong>${Number(verifyModal.grossTurnover).toLocaleString()}</strong> for <strong>{verifyModal.unit?.unitNumber}</strong></p>
              <div className="mall-form-grid">
                <label>Variance vs POS (%)
                  <input type="number" step="0.1" value={verifyData.variancePct}
                    onChange={e => setVerifyData(d => ({ ...d, variancePct: Number(e.target.value) }))} />
                </label>
                <label>Notes
                  <textarea value={verifyData.notes}
                    onChange={e => setVerifyData(d => ({ ...d, notes: e.target.value }))}
                    rows={3} placeholder="Verification notes..." />
                </label>
              </div>
            </div>
            <div className="mall-modal-footer">
              <button className="btn btn-ghost" onClick={() => setVerifyModal(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleVerify}>✓ Verify</button>
            </div>
          </div>
        </div>
      , document.body)}
    </div>
  );
}
