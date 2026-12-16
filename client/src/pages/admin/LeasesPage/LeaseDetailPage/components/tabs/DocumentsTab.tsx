import { FileText } from 'lucide-react';
import { type LeaseDetail } from '../../../../../../store/api/leasesApi';

export function DocumentsTab({ lease }: { lease: LeaseDetail }) {
  return (
    <div className="tab-panel">
      <div className="documents-list">
        {lease.leaseDocumentUrl ? (
          <div className="document-card">
            <div className="dc-icon"><FileText size={26} color="#10b981" /></div>
            <div className="dc-info">
              <div className="dc-title">Generated Lease Agreement</div>
              <div className="dc-meta">PDF Document</div>
            </div>
            <a
              href={`http://localhost:3000${lease.leaseDocumentUrl}`}
              target="_blank"
              rel="noreferrer"
              className="pms-act-btn pms-act-btn--accent-soft"
              style={{ textDecoration: 'none' }}
            >
              View
            </a>
          </div>
        ) : (
          <div className="empty-state">
            <p>No documents generated yet.</p>
            <span className="hint">The lease document will be generated automatically when sent for E-Signature.</span>
          </div>
        )}
      </div>
    </div>
  );
}
