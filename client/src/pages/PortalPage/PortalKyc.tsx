import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { TableSkeletonRows } from '../../components/common/SkeletonLoaders';
import { TableScrollWrapper } from '../admin/BillingPage/components/TableScrollWrapper';
import { useGetPortalKycQuery, useSubmitPortalKycDocumentMutation } from '../../store/api/portalApi';
import {
  FileCheck,
  Upload,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle,
  ShieldCheck,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import '../admin/BillingPage/BillingPage.css';

function mapKycStatusClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'verified':
      return 'paid';
    case 'rejected':
    case 'expired':
      return 'overdue';
    case 'in_review':
      return 'sent';
    default:
      return 'partially_paid';
  }
}

const KYC_STATUS_MESSAGE: Record<string, string> = {
  pending: 'Your KYC verification is pending. Please submit the required documents below.',
  in_review: 'Your documents are being reviewed by the property management team.',
  verified: 'Your identity has been verified. All required documents are approved.',
  rejected: 'Some documents were rejected. Please review the reason and re-upload.',
  expired: 'Your KYC verification has expired. Please re-upload your documents.',
};

export default function PortalKyc() {
  const navigate = useNavigate();
  const { data: kyc, isFetching, refetch } = useGetPortalKycQuery();
  const [submitDoc, { isLoading: submitting }] = useSubmitPortalKycDocumentMutation();

  const [uploadModal, setUploadModal] = useState<{ requirementId: string; name: string } | null>(null);
  const [docIdInput, setDocIdInput] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadModal || !docIdInput.trim()) {
      toast.error('Please enter the document ID');
      return;
    }
    try {
      await submitDoc({ requirementId: uploadModal.requirementId, documentId: docIdInput.trim() }).unwrap();
      toast.success('Document submitted for review');
      setUploadModal(null);
      setDocIdInput('');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to submit document');
    }
  };

  const docs = kyc?.documents ?? [];
  const approvedCount = docs.filter((d) => d.status === 'approved').length;
  const pendingCount = docs.filter((d) => d.status === 'pending' || d.status === 'in_review').length;
  const rejectedCount = docs.filter((d) => d.status === 'rejected').length;

  return (
    <div className="billing-page">
      {/* Header — identical to Main PMS */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <FileCheck size={22} />
          </div>
          <div>
            <h1>KYC Documents</h1>
            <p>{docs.length} total</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => refetch()}
            title="Refresh"
          >
            <RefreshCw size={13} /> Refresh
          </button>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/portal')}
          >
            Close
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      {kyc && (
        <div className="portal-kpi-grid" id="kyc-status-banner">
          <div className="portal-kpi-card">
            <div className="portal-kpi-top">
              <span className="portal-kpi-label">Verification Status</span>
              <span className={`portal-kpi-icon ${kyc.status === 'verified' ? 'is-success' : kyc.status === 'rejected' ? 'is-danger' : 'is-warning'}`}>
                {kyc.status === 'verified' ? <ShieldCheck size={15} /> : kyc.status === 'rejected' ? <XCircle size={15} /> : <AlertCircle size={15} />}
              </span>
            </div>
            <div className="portal-kpi-value" style={{ textTransform: 'capitalize' }}>
              {(kyc.status || 'pending').replace('_', ' ')}
            </div>
            <div className="portal-kpi-foot">
              <span className="portal-kpi-meta">
                {kyc.verifiedAt
                  ? `Verified ${format(new Date(kyc.verifiedAt), 'dd MMM yyyy')}`
                  : KYC_STATUS_MESSAGE[kyc.status || 'pending']}
              </span>
            </div>
          </div>

          <div className="portal-kpi-card">
            <div className="portal-kpi-top">
              <span className="portal-kpi-label">Approved</span>
              <span className="portal-kpi-icon is-success">
                <CheckCircle2 size={15} />
              </span>
            </div>
            <div className="portal-kpi-value">{approvedCount}</div>
            <div className="portal-kpi-foot">
              <span className="portal-kpi-meta">of {docs.length} documents</span>
            </div>
          </div>

          <div className="portal-kpi-card">
            <div className="portal-kpi-top">
              <span className="portal-kpi-label">Pending / In Review</span>
              <span className="portal-kpi-icon is-warning">
                <Clock size={15} />
              </span>
            </div>
            <div className="portal-kpi-value">{pendingCount}</div>
            <div className="portal-kpi-foot">
              <span className="portal-kpi-meta">Awaiting submission or review</span>
            </div>
          </div>

          <div className="portal-kpi-card">
            <div className="portal-kpi-top">
              <span className="portal-kpi-label">Rejected</span>
              <span className="portal-kpi-icon is-danger">
                <XCircle size={15} />
              </span>
            </div>
            <div className="portal-kpi-value">{rejectedCount}</div>
            <div className="portal-kpi-foot">
              <span className="portal-kpi-meta">
                {kyc.expiryDate ? `Expires ${format(new Date(kyc.expiryDate), 'dd MMM yyyy')}` : 'Requires re-upload'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Documents Checklist Table */}
      <div className="billing-table-wrap" id="kyc-documents-list">
        <TableScrollWrapper>
          <table className="billing-table portal-mobile-cards">
            <thead>
              <tr>
                <th>Document</th>
                <th className="text-center" style={{ width: 110 }}>Required</th>
                <th className="text-center" style={{ width: 120 }}>Status</th>
                <th style={{ width: 130 }}>Reviewed</th>
                <th className="text-right" style={{ width: 140 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {isFetching && docs.length === 0 ? (
                <TableSkeletonRows columns={5} />
              ) : docs.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="billing-empty">No KYC requirements found.</div>
                  </td>
                </tr>
              ) : (
                docs.map((doc) => {
                  const docTitle = doc.name || doc.requirement?.name || doc.docType;
                  const canUpload = doc.status === 'pending' || doc.status === 'rejected';
                  return (
                    <tr key={doc.id}>
                      <td className="pmc-primary">
                        <div className="cell-primary">{docTitle}</div>
                        {doc.requirement?.description && (
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {doc.requirement.description}
                          </div>
                        )}
                        {doc.status === 'rejected' && doc.rejectionReason && (
                          <div style={{ fontSize: 12, color: 'var(--error, #f87171)', marginTop: 3 }}>
                            Reason: {doc.rejectionReason}
                          </div>
                        )}
                      </td>
                      <td className="text-center" data-label="Required">
                        <span className={`inv-status inv-status--${doc.isRequired ? 'overdue' : 'draft'}`}>
                          {doc.isRequired ? 'Required' : 'Optional'}
                        </span>
                      </td>
                      <td className="text-center pmc-status">
                        <span className={`inv-status inv-status--${mapKycStatusClass(doc.status)}`}>
                          {(doc.status || 'pending').replace('_', ' ')}
                        </span>
                      </td>
                      <td data-label="Reviewed">
                        <div style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
                          {doc.reviewedAt ? format(new Date(doc.reviewedAt), 'dd MMM yyyy') : '—'}
                        </div>
                      </td>
                      <td className="text-right pmc-actions">
                        {canUpload ? (
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--primary"
                            style={{ height: 28, padding: '0 10px', fontSize: '0.75rem' }}
                            onClick={() => {
                              setUploadModal({ requirementId: doc.requirementId, name: docTitle });
                              setDocIdInput('');
                            }}
                          >
                            <Upload size={12} /> {doc.status === 'rejected' ? 'Re-upload' : 'Submit'}
                          </button>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* Submit KYC Document Modal */}
      {uploadModal && (
        <div className="portal-inv-overlay" onClick={() => setUploadModal(null)}>
          <div className="portal-inv-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="portal-inv-modal-head">
              <div className="portal-inv-modal-title-wrap">
                <div className="portal-inv-modal-icon">
                  <Upload size={18} />
                </div>
                <div>
                  <div className="portal-inv-modal-title-row">
                    <h2>Submit KYC Document</h2>
                  </div>
                  <p className="portal-inv-modal-sub">{uploadModal.name}</p>
                </div>
              </div>
              <button type="button" className="portal-inv-modal-close" onClick={() => setUploadModal(null)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="portal-inv-modal-body">
                <div className="portal-modal-field">
                  <label>Document ID <span style={{ color: '#ef4444' }}>*</span></label>
                  <input
                    value={docIdInput}
                    onChange={(e) => setDocIdInput(e.target.value)}
                    placeholder="Document ID (from document vault)"
                    autoFocus
                  />
                </div>
              </div>
              <div className="portal-inv-modal-foot">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setUploadModal(null)}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={submitting || !docIdInput.trim()}>
                  {submitting ? <Loader2 size={13} className="spin" /> : null}
                  <span>{submitting ? 'Submitting…' : 'Submit Document'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
