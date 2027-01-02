import { lazy, Suspense } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Receipt,
  ClipboardList,
  Users2,
  Building2,
  Zap,
  DollarSign,
} from 'lucide-react';
import { useSelectedPropertyFilter } from '../../hooks/useSelectedPropertyId';
import '../admin/BillingPage/BillingPage.css';
import './ReportsPage.css';

const InvoiceReportForm = lazy(() => import('./forms/InvoiceReportForm'));
const LeaseReportForm = lazy(() => import('./forms/LeaseReportForm'));
const TenantReportForm = lazy(() => import('./forms/TenantReportForm'));
const UnitReportForm = lazy(() => import('./forms/UnitReportForm'));
const MeterRecordReportForm = lazy(() => import('./forms/MeterRecordReportForm'));
const ChargeTypeReportForm = lazy(() => import('./forms/ChargeTypeReportForm'));

export default function ReportsPage({
  mode,
}: {
  mode?: 'invoice' | 'lease' | 'tenant' | 'unit' | 'meterRecord' | 'chargeType';
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const activeMode: 'invoice' | 'lease' | 'tenant' | 'unit' | 'meterRecord' | 'chargeType' =
    mode ??
    (location.pathname.includes('/charge-types')
      ? 'chargeType'
      : location.pathname.includes('/meter-records')
      ? 'meterRecord'
      : location.pathname.includes('/units')
      ? 'unit'
      : location.pathname.includes('/tenants')
      ? 'tenant'
      : location.pathname.includes('/leases')
      ? 'lease'
      : 'invoice');
  const activeProperty = useSelectedPropertyFilter();

  return (
    <div className="reports-page">
      {/* Page Header */}
      <div className="rp-top-bar">
        <div className="page-title-row">
          <div className="page-icon-lg">
            {activeMode === 'invoice' ? (
              <Receipt size={22} />
            ) : activeMode === 'lease' ? (
              <ClipboardList size={22} />
            ) : activeMode === 'tenant' ? (
              <Users2 size={22} />
            ) : activeMode === 'meterRecord' ? (
              <Zap size={22} />
            ) : activeMode === 'chargeType' ? (
              <DollarSign size={22} />
            ) : (
              <Building2 size={22} />
            )}
          </div>
          <div>
            <h1>
              {activeMode === 'invoice'
                ? 'Invoice Report'
                : activeMode === 'lease'
                ? 'Lease Report'
                : activeMode === 'tenant'
                ? 'Tenant Unit & Lease History Report'
                : activeMode === 'meterRecord'
                ? 'Meter Record Report'
                : activeMode === 'chargeType'
                ? 'Charge Type Report'
                : 'Unit Occupancy & Lease History Report'}
            </h1>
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

      <div className="rp-frame">
        <Suspense fallback={<div className="rp-loading-placeholder">Loading report form...</div>}>
          {activeMode === 'invoice' ? (
            <InvoiceReportForm activeProperty={activeProperty} />
          ) : activeMode === 'lease' ? (
            <LeaseReportForm activeProperty={activeProperty} />
          ) : activeMode === 'tenant' ? (
            <TenantReportForm activeProperty={activeProperty} />
          ) : activeMode === 'meterRecord' ? (
            <MeterRecordReportForm activeProperty={activeProperty} />
          ) : activeMode === 'chargeType' ? (
            <ChargeTypeReportForm activeProperty={activeProperty} />
          ) : (
            <UnitReportForm activeProperty={activeProperty} />
          )}
        </Suspense>
      </div>
    </div>
  );
}
