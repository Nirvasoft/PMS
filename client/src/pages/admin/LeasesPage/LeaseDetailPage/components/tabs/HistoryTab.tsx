import { type LeaseDetail } from '../../../../../../store/api/leasesApi';

export function HistoryTab({ lease }: { lease: LeaseDetail }) {
  const events: { date: string; label: string; user: string; color: string }[] = [];

  if (lease.createdAt) {
    events.push({ date: lease.createdAt, label: 'Lease Draft Created', user: lease.creator?.email || 'System', color: '#94a3b8' });
  }
  if (lease.approvedAt) {
    events.push({ date: lease.approvedAt, label: 'Lease Approved', user: lease.approver?.email || 'System', color: '#3b82f6' });
  }
  if (lease.activatedAt) {
    events.push({ date: lease.activatedAt, label: 'Lease Activated', user: 'System', color: '#10b981' });
  }
  if (lease.esignCompletedAt) {
    events.push({ date: lease.esignCompletedAt, label: 'E-Signature Completed', user: 'System', color: '#10b981' });
  }
  if (lease.terminationDate) {
    events.push({ date: lease.terminationDate, label: 'Lease Terminated', user: 'System', color: '#ef4444' });
  }

  // Sort by date descending
  events.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  return (
    <div className="tab-panel">
      {events.length === 0 ? (
        <div className="empty-state">
          <p>No history available</p>
        </div>
      ) : (
        <div className="ld-hist-list">
          {events.map((e, i) => (
            <div key={i} className="ld-hist-item">
              <div className="ld-hist-dot" style={{ background: e.color }} />
              <div className="ld-hist-card">
                <div className="ld-hist-head">
                  <span className="ld-hist-title">{e.label}</span>
                  <span className="ld-hist-date">{new Date(e.date).toLocaleString()}</span>
                </div>
                <div className="ld-hist-user">By: {e.user}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
