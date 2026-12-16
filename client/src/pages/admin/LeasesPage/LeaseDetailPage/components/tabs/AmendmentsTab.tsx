import toast from 'react-hot-toast';
import { useApproveAmendmentMutation, type LeaseDetail, type LeaseAmendment } from '../../../../../../store/api/leasesApi';
import { PermissionGuard } from '../../../../../../components/guards/PermissionGuard';
import { formatCompactAmount } from '../../../../../../utils/formatCurrency';

export function AmendmentsTab({ leaseId, lease, onAddAmendment }: { leaseId: string; lease: LeaseDetail; onAddAmendment: () => void }) {
  const [approveAmendment] = useApproveAmendmentMutation();

  const handleApprove = async (amendmentId: string) => {
    try { await approveAmendment({ leaseId, amendmentId }).unwrap(); toast.success('Amendment approved'); }
    catch { toast.error('Approve failed'); }
  };

  return (
    <div className="tab-panel">
      {lease.status === 'active' && (
        <div className="ud-card-head">
          <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>Amendments</h3>
          <PermissionGuard permission="leases.update">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={onAddAmendment}>
              New
            </button>
          </PermissionGuard>
        </div>
      )}
      {lease.amendments.length === 0 ? (
        <div className="empty-state"><p>No amendments yet</p></div>
      ) : (
        lease.amendments.map((a: LeaseAmendment) => (
          <div key={a.id} className={`amendment-card ${a.status}`}>
            <div className="ac-header">
              <div className="ac-num">Amendment #{a.amendmentNumber}</div>
              <span className={`amend-status ${a.status}`}>{a.status.replace(/_/g, ' ')}</span>
            </div>
            <div className="ac-type">{a.amendmentType.replace(/_/g, ' ')}</div>
            <div className="ac-desc">{a.description}</div>
            <div className="ac-meta">
              Effective: {new Date(a.effectiveDate).toLocaleDateString()}
              {a.newRentAmount && ` · New rent: ${formatCompactAmount(a.newRentAmount)}`}
              {a.newEndDate    && ` · New end: ${new Date(a.newEndDate).toLocaleDateString()}`}
            </div>
            {a.status === 'pending_approval' && (
              <PermissionGuard permission="leases.approve">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--accent-soft"
                  style={{ marginTop: 10 }}
                  onClick={() => handleApprove(a.id)}
                >
                  Approve Amendment
                </button>
              </PermissionGuard>
            )}
          </div>
        ))
      )}
    </div>
  );
}
