import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  useGetLeadQuery, useUpdateLeadMutation, useUpdateLeadStageMutation,
  useGetActivitiesQuery, useCreateActivityMutation,
  useGetViewingsQuery, useScheduleViewingMutation, useCompleteViewingMutation,
  useRescheduleViewingMutation,
  useDeleteLeadMutation,
  useGetCalendarStatusQuery,
  useLazyGetCalendarAuthUrlQuery,
  useBlacklistLeadMutation, useUnblacklistLeadMutation,
  type LeadViewing, type LeadActivityItem,
} from '../../../store/api/crmApi';
import { useGetTenantsQuery } from '../../../store/api/tenantsApi';
import { useGetUsersQuery } from '../../../store/api/usersApi';
import { useGetUnitTypesQuery } from '../../../store/api/unitsApi';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import {
  Calendar,
  CheckCircle,
  Clock,
  Target,
  X,
  Search,
  UserPlus,
  ShieldOff,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { isSafeExternalUrl } from '../../../utils/sanitize';
import './CRMPage.css';

const STAGE_META: Record<string, { label: string; color: string }> = {
  new:                { label: 'New',               color: '#3b82f6' },
  contacted:          { label: 'Contacted',         color: '#8b5cf6' },
  viewing_scheduled:  { label: 'Viewing Scheduled', color: '#f59e0b' },
  viewed:             { label: 'Viewed',            color: '#06b6d4' },
  offer_sent:         { label: 'Offer Sent',        color: '#ec4899' },
  negotiating:        { label: 'Negotiating',       color: '#f97316' },
  lease_signed:       { label: 'Lease Signed',      color: '#10b981' },
  lost:               { label: 'Lost',              color: '#ef4444' },
  duplicate:          { label: 'Duplicate',         color: '#9ca3af' },
};

const SOURCES = ['website', 'walk_in', 'referral', 'agent', 'portal'];

const PRODUCT_PLAN_LABELS: Record<string, string> = {
  '100_300': '100-300 Sq.ft',
  '300_500': '300-500 Sq.ft',
  '500_700': '500-700 Sq.ft',
  '700_above': '700 Sq.ft & Above',
};

export default function LeadDetailPage() {
  const confirmDialog = useConfirm();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('info');
  const [showConvert, setShowConvert] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showBlacklistConfirm, setShowBlacklistConfirm] = useState(false);
  const [blacklistReason, setBlacklistReason] = useState('');
  const [deleteLead, { isLoading: isDeleting }] = useDeleteLeadMutation();
  const [blacklistLead, { isLoading: isBlacklisting }] = useBlacklistLeadMutation();
  const [unblacklistLead] = useUnblacklistLeadMutation();

  const { data, isLoading } = useGetLeadQuery(id!);
  const lead = data?.data;

  const handleDelete = async () => {
    try {
      await deleteLead(id!).unwrap();
      toast.success('Lead deleted');
      navigate('/admin/crm/leads');
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to delete');
    }
  };

  const handleBlacklist = async () => {
    if (!blacklistReason.trim()) { toast.error('Please provide a reason'); return; }
    try {
      await blacklistLead({ id: id!, reason: blacklistReason.trim() }).unwrap();
      toast.success('Lead blacklisted');
      setShowBlacklistConfirm(false);
      setBlacklistReason('');
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || _eObj.data?.message || 'Failed to blacklist');
    }
  };

  const handleUnblacklist = async () => {
    if (!(await confirmDialog('Remove this lead from the blacklist?'))) return;
    try {
      await unblacklistLead(id!).unwrap();
      toast.success('Lead removed from blacklist');
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to unblacklist');
    }
  };

  if (isLoading) return <div className="lead-detail-page"><div className="table-loading"><div className="lp" /><div className="lp" /></div></div>;
  if (!lead) return <div className="lead-detail-page"><p>Lead not found</p></div>;

  const displayName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim() || lead.companyName || 'Unknown Lead';
  const convertDisabled = ['new', 'contacted', 'lost', 'duplicate', 'lease_signed'].includes(lead.stage) || lead.isBlacklisted;

  return (
    <div className="lead-detail-page">
      {/* Top Action Bar — exact List⇄Detail alignment with LeadPipelinePage */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Target size={22} />
          </div>
          <div>
            <h1>Lead Detail</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="crm-leads.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              disabled={convertDisabled}
              title={
                lead.isBlacklisted ? 'Blacklisted leads cannot be converted'
                  : convertDisabled ? 'Move the lead to a later stage before converting'
                  : undefined
              }
              onClick={() => setShowConvert(true)}
            >
              Convert to Lease
            </button>
            {lead.isBlacklisted ? (
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={handleUnblacklist}>
                Unblacklist
              </button>
            ) : (
              <button type="button" className="pms-act-btn pms-act-btn--warning" onClick={() => setShowBlacklistConfirm(true)}>
                Blacklist
              </button>
            )}
            <StageSelector leadId={lead.id} currentStage={lead.stage} />
            <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={() => setShowDeleteConfirm(true)}>
              Delete
            </button>
          </PermissionGuard>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/admin/crm/leads')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Converted Banner */}
      {lead.stage === 'lease_signed' && lead.convertedLease && (
        <div className="converted-banner" style={{ marginBottom: 0 }}>
          <CheckCircle size={16} />
          Converted — Lease {lead.convertedLease.leaseNumber}
          <button
            type="button"
            className="pms-act-btn pms-act-btn--accent-soft"
            style={{ marginLeft: 'auto' }}
            onClick={() => navigate(`/admin/leases/${lead.convertedLease!.id}`)}
          >
            View Lease
          </button>
        </div>
      )}

      {/* Blacklisted Banner */}
      {lead.isBlacklisted && (
        <div className="blacklisted-banner" style={{ marginBottom: 0 }}>
          <ShieldOff size={16} />
          <div>
            <strong>This lead is blacklisted</strong>
            {lead.blacklistReason && <span> — {lead.blacklistReason}</span>}
            {lead.blacklistedAt && (
              <span className="bl-date"> (since {new Date(lead.blacklistedAt).toLocaleDateString()})</span>
            )}
          </div>
        </div>
      )}

      {/* Framed Body Card with Clean Tabs */}
      <div className="ud-body">
        <div className="lead-tabs crm-detail-tabs">
          <button type="button" className={`lead-tab ${activeTab === 'info' ? 'active' : ''}`} onClick={() => setActiveTab('info')}>
            Info
          </button>
          <button type="button" className={`lead-tab ${activeTab === 'viewings' ? 'active' : ''}`} onClick={() => setActiveTab('viewings')}>
            Viewings
          </button>
          <button type="button" className={`lead-tab ${activeTab === 'activity' ? 'active' : ''}`} onClick={() => setActiveTab('activity')}>
            Activity
          </button>
        </div>

        <div className="crm-detail-body-content">
          {activeTab === 'info' && <InfoTab lead={lead} leadId={lead.id} />}
          {activeTab === 'viewings' && <ViewingsTab leadId={lead.id} />}
          {activeTab === 'activity' && <ActivityTab leadId={lead.id} />}
        </div>
      </div>

      {/* Convert Modal */}
      {showConvert && (
        <ConvertLeadModal
          leadId={lead.id}
          leadName={displayName}
          propertyId={lead.property?.id}
          onClose={() => setShowConvert(false)}
        />
      )}

      {/* Delete Confirmation */}
      {showDeleteConfirm && (
        <div className="ud-modal-overlay" onClick={() => setShowDeleteConfirm(false)}>
          <div className="ud-modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>Delete Lead</h2>
                <p>This action cannot be undone</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setShowDeleteConfirm(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="ud-modal-body">
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                This will permanently delete <strong>{displayName}</strong> and all associated viewings, activities, and data.
              </p>
            </div>
            <div className="ud-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowDeleteConfirm(false)}>
                Cancel
              </button>
              <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={handleDelete} disabled={isDeleting}>
                {isDeleting ? 'Deleting…' : 'Delete Lead'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Blacklist Confirmation */}
      {showBlacklistConfirm && (
        <div className="ud-modal-overlay" onClick={() => { setShowBlacklistConfirm(false); setBlacklistReason(''); }}>
          <div className="ud-modal-box" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>Blacklist Lead</h2>
                <p>Flag {displayName} and move to Lost stage</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => { setShowBlacklistConfirm(false); setBlacklistReason(''); }} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="ud-modal-body">
              <p style={{ margin: '0 0 12px', fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                <strong>{displayName}</strong> will be moved to &ldquo;Lost&rdquo; stage and flagged as blacklisted. Future leads with the same email will trigger a warning.
              </p>
              <div className="ud-ov-field">
                <label>Reason for blacklisting *</label>
                <textarea
                  className="ud-ov-input"
                  rows={3}
                  value={blacklistReason}
                  onChange={(e) => setBlacklistReason(e.target.value)}
                  placeholder="e.g. Fraudulent identity, repeated no-shows, abusive behavior…"
                  style={{ height: 'auto', padding: '8px 10px', resize: 'vertical' }}
                />
              </div>
            </div>
            <div className="ud-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => { setShowBlacklistConfirm(false); setBlacklistReason(''); }}>
                Cancel
              </button>
              <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={handleBlacklist} disabled={isBlacklisting || !blacklistReason.trim()}>
                {isBlacklisting ? 'Blacklisting…' : 'Blacklist Lead'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Stage Selector ─────────────────────────────

function StageSelector({ leadId, currentStage }: { leadId: string; currentStage: string }) {
  const [updateStage, { isLoading }] = useUpdateLeadStageMutation();
  const [reason, setReason] = useState('');
  const [showLost, setShowLost] = useState(false);

  // Lease Signed is terminal — the lead is already converted, so there's no other stage to move to.
  if (currentStage === 'lease_signed') return null;

  const handleChange = async (stage: string) => {
    if (stage === 'lost') { setShowLost(true); return; }
    try {
      await updateStage({ id: leadId, stage }).unwrap();
      toast.success(`Stage updated to ${stage}`);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Cannot change stage');
    }
  };

  const handleLost = async () => {
    try {
      await updateStage({ id: leadId, stage: 'lost', reason }).unwrap();
      toast.success('Lead marked as lost');
      setShowLost(false);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed');
    }
  };

  return (
    <>
      <select className="stage-select" value="" onChange={(e) => handleChange(e.target.value)} disabled={isLoading}>
        <option value="" disabled>Move to stage…</option>
        {Object.entries(STAGE_META).filter(([k]) => k !== currentStage).map(([k, v]) => (
          <option key={k} value={k}>{v.label}</option>
        ))}
      </select>
      {showLost && (
        <div className="ud-modal-overlay" onClick={() => setShowLost(false)}>
          <div className="ud-modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>Mark as Lost</h2>
                <p>Record the reason for marking this lead as lost</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setShowLost(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="ud-modal-body">
              <div className="ud-ov-field">
                <label>Reason</label>
                <textarea
                  className="ud-ov-input"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why was this lead lost?"
                  rows={3}
                  style={{ height: 'auto', padding: '8px 10px', resize: 'vertical' }}
                />
              </div>
            </div>
            <div className="ud-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowLost(false)}>Cancel</button>
              <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={handleLost}>Confirm</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ── Info Tab (Editable) ────────────────────────

function InfoTab({ lead, leadId }: { lead: any; leadId: string }) {
  const [isEditing, setIsEditing] = useState(false);
  const [updateLead, { isLoading: isSaving }] = useUpdateLeadMutation();
  const { data: usersData } = useGetUsersQuery({ page: '1', limit: '200' });
  const { data: unitTypesData } = useGetUnitTypesQuery();
  const users = usersData?.data || [];
  const unitTypes = unitTypesData?.data || [];

  const fullName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim();
  const displayPhone = lead.phone || lead.mobile || '';
  const initialApplicantDate = lead.applicantDate ? String(lead.applicantDate).substring(0, 10) : '';
  const minArea = lead.minAreaSqft != null ? Number(lead.minAreaSqft) : 0;
  const maxArea = lead.maxAreaSqft != null ? Number(lead.maxAreaSqft) : 0;
  const areaSqftText =
    minArea > 0 && maxArea > 0 && minArea !== maxArea
      ? `${minArea.toLocaleString()} – ${maxArea.toLocaleString()} Sq.ft`
      : minArea > 0
        ? `${minArea.toLocaleString()} Sq.ft`
        : maxArea > 0
          ? `${maxArea.toLocaleString()} Sq.ft`
          : '—';

  const initForm = () => ({
    lastName: fullName,
    email: (lead.email || '').toLowerCase(),
    phone: displayPhone,
    address: lead.address || '',
    unitTypePreference: lead.unitTypePreference || '',
    budgetMin: lead.budgetMin ? Number(lead.budgetMin) : '',
    budgetMax: lead.budgetMax ? Number(lead.budgetMax) : '',
    leaseTermMonths: lead.leaseTermMonths ?? '',
    applicantDate: initialApplicantDate,
    shopName: lead.shopName || '',
    businessType: lead.businessType || '',
    doorType: lead.doorType || '',
    productPlan: lead.productPlan || '',
    priority: lead.priority || 'medium',
    source: lead.source || '',
    assignedTo: lead.agent?.id || '',
    notes: lead.notes || '',
  });

  const [form, setForm] = useState(initForm);

  // Reset form when lead data changes
  useEffect(() => {
    setForm(initForm());
  }, [lead]);

  const set = (k: string, v: unknown) => setForm(p => ({ ...p, [k]: v }));

  const handleSave = async () => {
    const MAX_BUDGET = 9999999999999.99;
    if ((form.budgetMin !== '' && Number(form.budgetMin) > MAX_BUDGET) || (form.budgetMax !== '' && Number(form.budgetMax) > MAX_BUDGET)) {
      toast.error('Budget exceeds maximum allowed value');
      return;
    }
    try {
      const payload: Record<string, unknown> = {};
      if (form.lastName.trim() !== fullName) {
        payload.lastName = form.lastName.trim() || null;
        if (lead.firstName) payload.firstName = null;
      }
      const normalizedEmail = form.email.trim().toLowerCase();
      if (normalizedEmail !== (lead.email || '').toLowerCase()) payload.email = normalizedEmail || null;
      if (form.phone !== displayPhone)                  payload.phone = form.phone || null;
      if (form.unitTypePreference !== (lead.unitTypePreference || '')) payload.unitTypePreference = form.unitTypePreference || null;

      const trimmedAddress = form.address.trim();
      if (trimmedAddress !== (lead.address || '')) payload.address = trimmedAddress || null;
      if (form.applicantDate !== initialApplicantDate) payload.applicantDate = form.applicantDate || null;
      const trimmedShopName = form.shopName.trim();
      if (trimmedShopName !== (lead.shopName || '')) payload.shopName = trimmedShopName || null;
      if (form.businessType !== (lead.businessType || '')) payload.businessType = form.businessType || null;
      if (form.doorType !== (lead.doorType || '')) payload.doorType = form.doorType || null;
      if (form.productPlan !== (lead.productPlan || '')) payload.productPlan = form.productPlan || null;

      const bMin = form.budgetMin === '' ? null : Number(form.budgetMin);
      const bMax = form.budgetMax === '' ? null : Number(form.budgetMax);
      if (bMin !== (lead.budgetMin ? Number(lead.budgetMin) : null)) payload.budgetMin = bMin;
      if (bMax !== (lead.budgetMax ? Number(lead.budgetMax) : null)) payload.budgetMax = bMax;

      const lTerm = form.leaseTermMonths === '' ? null : Number(form.leaseTermMonths);
      if (lTerm !== lead.leaseTermMonths) payload.leaseTermMonths = lTerm;

      if (form.priority !== lead.priority) payload.priority = form.priority;
      if (form.source !== (lead.source || '')) payload.source = form.source || null;
      if (form.assignedTo !== (lead.agent?.id || '')) payload.assignedTo = form.assignedTo || null;
      if (form.notes !== (lead.notes || '')) payload.notes = form.notes || null;

      if (Object.keys(payload).length === 0) {
        setIsEditing(false);
        return;
      }

      await updateLead({ id: leadId, data: payload }).unwrap();
      toast.success('Lead updated');
      setIsEditing(false);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to save');
    }
  };

  const handleCancel = () => {
    setForm(initForm());
    setIsEditing(false);
  };

  // ─── Read-only View ───
  if (!isEditing) {
    return (
      <div className="crm-info-wrap">
        <div className="ud-card-head">
          <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>Lead Information</h3>
          <PermissionGuard permission="crm-leads.write">
            <button type="button" className="pms-act-btn pms-act-btn--accent-soft" onClick={() => setIsEditing(true)}>
              Edit
            </button>
          </PermissionGuard>
        </div>

        <div className="cl-top-grid">
          <div className="ud-card cl-card">
            <h4>Contact Information</h4>
            <div className="crm-kv-list">
              <div className="info-row"><span className="info-label">Name</span><span className="info-value">{fullName || '—'}</span></div>
              <div className="info-row"><span className="info-label">Email</span><span className="info-value">{lead.email?.toLowerCase() || '—'}</span></div>
              <div className="info-row"><span className="info-label">Phone</span><span className="info-value">{displayPhone || '—'}</span></div>
              <div className="info-row"><span className="info-label">Address</span><span className="info-value">{lead.address || '—'}</span></div>
            </div>
          </div>

          <div className="ud-card cl-card">
            <h4>Pipeline Details</h4>
            <div className="crm-kv-list">
              <div className="info-row"><span className="info-label">Lead Number</span><span className="info-value" style={{ fontFamily: 'monospace' }}>{lead.leadNumber || '—'}</span></div>
              <div className="info-row">
                <span className="info-label">Stage</span>
                <span className="info-value">
                  <span className="stage-badge" style={{ background: (STAGE_META[lead.stage]?.color || '#666') + '18', color: STAGE_META[lead.stage]?.color || '#666', border: `1px solid ${(STAGE_META[lead.stage]?.color || '#666')}40` }}>
                    {STAGE_META[lead.stage]?.label || lead.stage}
                  </span>
                </span>
              </div>
              <div className="info-row"><span className="info-label">Source</span><span className="info-value" style={{ textTransform: 'capitalize' }}>{lead.source?.replace(/_/g, ' ') || '—'}</span></div>
              <div className="info-row"><span className="info-label">Priority</span><span className="info-value"><span className={`priority-chip ${lead.priority}`}>{lead.priority}</span></span></div>
              <div className="info-row"><span className="info-label">Lease Number</span><span className="info-value">{lead.convertedLease?.leaseNumber || '—'}</span></div>
              <div className="info-row"><span className="info-label">Assigned To</span><span className="info-value">{lead.agent?.profile ? `${lead.agent.profile.firstName} ${lead.agent.profile.lastName}` : lead.agent?.email || '—'}</span></div>
              <div className="info-row"><span className="info-label">Created</span><span className="info-value">{new Date(lead.createdAt).toLocaleString()}</span></div>
              {lead.lostReason && <div className="info-row"><span className="info-label">Lost Reason</span><span className="info-value">{lead.lostReason}</span></div>}
            </div>
          </div>
        </div>

        <div className="ud-card cl-card">
          <h4>Requirements</h4>
          <div className="cl-grid-3 crm-req-grid">
            <div className="crm-req-item"><span className="crm-req-lbl">Unit Type</span><span className="crm-req-val">{unitTypes.find((t) => t.code === lead.unitTypePreference)?.name || lead.unitTypePreference || '—'}</span></div>
            <div className="crm-req-item"><span className="crm-req-lbl">Budget</span><span className="crm-req-val">{lead.budgetMin || lead.budgetMax ? `${Number(lead.budgetMin || 0).toLocaleString()} – ${Number(lead.budgetMax || 0).toLocaleString()}` : '—'}</span></div>
            <div className="crm-req-item"><span className="crm-req-lbl">Area (Sqft)</span><span className="crm-req-val">{areaSqftText}</span></div>
            <div className="crm-req-item"><span className="crm-req-lbl">Lease Term</span><span className="crm-req-val">{lead.leaseTermMonths ? `${lead.leaseTermMonths} months` : '—'}</span></div>
            <div className="crm-req-item"><span className="crm-req-lbl">Applicant Date</span><span className="crm-req-val">{lead.applicantDate ? new Date(lead.applicantDate).toLocaleDateString() : '—'}</span></div>
            <div className="crm-req-item"><span className="crm-req-lbl">Shop Name</span><span className="crm-req-val">{lead.shopName || '—'}</span></div>
            <div className="crm-req-item"><span className="crm-req-lbl">Business Type</span><span className="crm-req-val" style={{ textTransform: 'capitalize' }}>{lead.businessType?.replace(/_/g, ' ') || '—'}</span></div>
            <div className="crm-req-item"><span className="crm-req-lbl">Door Type</span><span className="crm-req-val" style={{ textTransform: 'capitalize' }}>{lead.doorType?.replace(/_/g, ' ') || '—'}</span></div>
            <div className="crm-req-item"><span className="crm-req-lbl">Product Plan</span><span className="crm-req-val">{PRODUCT_PLAN_LABELS[lead.productPlan] || lead.productPlan || '—'}</span></div>
          </div>
        </div>

        {lead.notes && (
          <div className="ud-card cl-card">
            <h4>Notes</h4>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-primary)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{lead.notes}</p>
          </div>
        )}
      </div>
    );
  }

  // ─── Edit View ───
  return (
    <div className="crm-info-wrap">
      <div className="ud-card-head">
        <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700 }}>Edit Lead</h3>
        <div className="pms-action-bar">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={handleCancel} disabled={isSaving}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSave} disabled={isSaving}>
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      <div className="cl-top-grid">
        {/* Contact Information */}
        <div className="ud-card cl-card">
          <h4>Contact Information</h4>
          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Name</label>
              <input className="ud-ov-input" value={form.lastName} onChange={e => set('lastName', e.target.value)} placeholder="Full name" />
            </div>
            <div className="ud-ov-field">
              <label>Email</label>
              <input className="ud-ov-input" type="email" value={form.email} onChange={e => set('email', e.target.value.toLowerCase())} placeholder="name@email.com"
                autoCapitalize="none" autoCorrect="off" spellCheck={false} style={{ textTransform: 'lowercase' }} />
            </div>
            <div className="ud-ov-field">
              <label>Phone</label>
              <input className="ud-ov-input" type="tel" value={form.phone} onChange={e => set('phone', e.target.value.replace(/\D/g, ''))} placeholder="09xxxxxxxxx" />
            </div>
            <div className="ud-ov-field">
              <label>Address</label>
              <input className="ud-ov-input" value={form.address} onChange={e => set('address', e.target.value)} placeholder="Street address" />
            </div>
          </div>
        </div>

        {/* Pipeline Details */}
        <div className="ud-card cl-card">
          <h4>Pipeline Details</h4>
          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Priority</label>
              <select className="ud-ov-input" value={form.priority} onChange={e => set('priority', e.target.value)}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
            <div className="ud-ov-field">
              <label>Source</label>
              <select className="ud-ov-input" value={form.source} onChange={e => set('source', e.target.value)}>
                <option value="">None</option>
                {SOURCES.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
              </select>
            </div>
            <div className="ud-ov-field" style={{ gridColumn: 'span 2' }}>
              <label>Assigned To</label>
              <select className="ud-ov-input" value={form.assignedTo} onChange={e => set('assignedTo', e.target.value)}>
                <option value="">Auto-assign</option>
                {users.map((u: any) => (
                  <option key={u.id} value={u.id}>
                    {u.profile ? `${u.profile.firstName} ${u.profile.lastName}` : u.email}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Requirements */}
      <div className="ud-card cl-card">
        <h4>Requirements</h4>
        <div className="cl-grid-3">
          <div className="ud-ov-field">
            <label>Unit Type Preference</label>
            <select className="ud-ov-input" value={form.unitTypePreference} onChange={e => set('unitTypePreference', e.target.value)}>
              <option value="">Select…</option>
              {[...unitTypes].sort((a, b) => a.name.localeCompare(b.name)).map((t) => <option key={t.id} value={t.code}>{t.name}</option>)}
            </select>
          </div>
          <div className="ud-ov-field">
            <label>Lease Term (Months)</label>
            <input className="ud-ov-input" type="number" min="1" max="120" value={form.leaseTermMonths} onChange={e => set('leaseTermMonths', e.target.value)} placeholder="12" />
          </div>
          <div className="ud-ov-field">
            <label>Applicant Date</label>
            <input className="ud-ov-input" type="date" value={form.applicantDate} onChange={e => set('applicantDate', e.target.value)} />
          </div>

          <div className="ud-ov-field">
            <label>Budget Min</label>
            <input className="ud-ov-input" type="number" value={form.budgetMin} onChange={e => set('budgetMin', e.target.value)} placeholder="0" />
          </div>
          <div className="ud-ov-field">
            <label>Budget Max</label>
            <input className="ud-ov-input" type="number" value={form.budgetMax} onChange={e => set('budgetMax', e.target.value)} placeholder="0" />
          </div>
          <div className="ud-ov-field">
            <label>Shop Name</label>
            <input className="ud-ov-input" value={form.shopName} onChange={e => set('shopName', e.target.value)} placeholder="Shop or brand name" />
          </div>

          <div className="ud-ov-field">
            <label>Business Type</label>
            <select className="ud-ov-input" value={form.businessType} onChange={e => set('businessType', e.target.value)}>
              <option value="">Select…</option>
              <option value="fashion">Fashion</option>
              <option value="shoes">Shoes</option>
              <option value="bags">Bags</option>
              <option value="cosmetics">Cosmetics</option>
              <option value="accessories">Accessories</option>
              <option value="jewellery">Jewellery</option>
              <option value="inner_wear">Inner Wear</option>
              <option value="specility">Specility</option>
              <option value="kids">Kids</option>
              <option value="sport">Sport</option>
              <option value="it_mobile_electronics">IT/Mobile/Electronics</option>
              <option value="life_style">Life Style</option>
              <option value="furniture_home_decoration">Furniture and Home Decoration</option>
              <option value="food">Food</option>
              <option value="edutainment">Edutainment</option>
              <option value="health_and_wellness">Health and Wellness</option>
              <option value="services">Services</option>
            </select>
          </div>
          <div className="ud-ov-field">
            <label>Door Type</label>
            <select className="ud-ov-input" value={form.doorType} onChange={e => set('doorType', e.target.value)}>
              <option value="">Select…</option>
              <option value="glass_door">Glass Door</option>
              <option value="other">Other</option>
              <option value="roller_shutter">Roller Shutter</option>
            </select>
          </div>
          <div className="ud-ov-field">
            <label>Product Plan</label>
            <select className="ud-ov-input" value={form.productPlan} onChange={e => set('productPlan', e.target.value)}>
              <option value="">Select…</option>
              <option value="100_300">100-300 Sq.ft</option>
              <option value="300_500">300-500 Sq.ft</option>
              <option value="500_700">500-700 Sq.ft</option>
              <option value="700_above">700 Sq.ft &amp; Above</option>
            </select>
          </div>
        </div>
      </div>

      {/* Notes */}
      <div className="ud-card cl-card">
        <h4>Notes</h4>
        <textarea
          className="ud-ov-input"
          value={form.notes}
          onChange={e => set('notes', e.target.value)}
          placeholder="Internal notes about this lead…"
          rows={3}
          style={{ height: 'auto', padding: '8px 10px', resize: 'vertical' }}
        />
      </div>
    </div>
  );
}

// ── Convert Lead Modal ─────────────────────────

function ConvertLeadModal({ leadId, leadName, propertyId, onClose }: { leadId: string; leadName: string; propertyId?: string; onClose: () => void }) {
  const navigate = useNavigate();
  const activeProperty = useSelectedPropertyFilter();
  const effectivePropertyId = activeProperty || propertyId || undefined;
  const [tenantSearch, setTenantSearch] = useState('');
  const [selectedTenantId, setSelectedTenantId] = useState('');

  // Only KYC-verified, non-blacklisted tenants can be put on a lease.
  // Scoped to active property (or lead's assigned property) if selected.
  const { data: tenantsData, isFetching: isFetchingTenants } = useGetTenantsQuery(
    {
      search: tenantSearch || undefined,
      kycStatus: 'verified',
      isBlacklisted: false,
      propertyId: effectivePropertyId,
      page: 1,
      limit: 20,
    },
    { skip: false }
  );
  const tenants = tenantsData?.data || [];

  const selectedTenant = tenants.find((t: any) => t.id === selectedTenantId);

  const handleConvert = () => {
    if (!selectedTenantId) {
      toast.error('Please select a tenant');
      return;
    }
    const params = new URLSearchParams({ leadId, tenantId: selectedTenantId });
    if (effectivePropertyId) params.set('propertyId', effectivePropertyId);
    onClose();
    navigate(`/admin/leases/new?${params.toString()}`);
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box cl-modal-box" onClick={e => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Convert Lead to Lease</h2>
            <p>Select a KYC-verified tenant for {leadName}</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        {/* Search */}
        <div className="cl-search-wrap">
          <Search size={14} className="cl-search-icon" />
          <input
            className="cl-search-input"
            type="text"
            value={tenantSearch}
            onChange={e => setTenantSearch(e.target.value)}
            placeholder="Search..."
            autoFocus
          />
          {tenantSearch && (
            <button
              type="button"
              className="cl-search-clear"
              onClick={() => setTenantSearch('')}
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Table */}
        <div className="cl-table-wrap">
          <div className="cl-table-head">
            <span>Tenant</span>
            <span>Email</span>
            <span>Type</span>
            <span className="cl-num">Leases</span>
            <span />
          </div>

          <div className={`cl-table-body${isFetchingTenants ? ' cl-fetching' : ''}`}>
            {isFetchingTenants && tenants.length === 0 ? (
              <div className="cl-state">
                <div className="cl-skeleton-row" />
                <div className="cl-skeleton-row" />
                <div className="cl-skeleton-row" />
              </div>
            ) : tenants.length === 0 ? (
              <div className="cl-state cl-empty">
                <UserPlus size={22} />
                <span>No KYC-verified tenants found{tenantSearch ? ' — try clearing your search' : '.'}</span>
              </div>
            ) : (
              tenants.map((t: any) => {
                const name =
                  t.displayName ||
                  t.companyName ||
                  `${t.firstName || ''} ${t.lastName || ''}`.trim() ||
                  '—';
                const isSelected = selectedTenantId === t.id;
                const typeLabel =
                  t.tenantType === 'company'
                    ? 'Company'
                    : t.tenantType === 'individual'
                      ? 'Individual'
                      : t.tenantType || '—';
                return (
                  <div
                    key={t.id}
                    className={`cl-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => setSelectedTenantId(t.id)}
                  >
                    <span className="cl-cell cl-name" title={name}>{name}</span>
                    <span className="cl-cell cl-dim" title={t.email || ''}>{t.email || '—'}</span>
                    <span className="cl-cell cl-type">{typeLabel}</span>
                    <span className="cl-cell cl-num cl-dim">{t.activeLeases ?? 0}</span>
                    <span className="cl-cell cl-check-cell">
                      {isSelected && <CheckCircle size={15} className="cli-check" />}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="ud-modal-footer cl-footer">
          <div className="cl-footer-selected">
            {selectedTenant ? (
              <>
                <span className="cl-footer-label">Selected:</span>
                <span className="cl-footer-val">
                  {(selectedTenant as any).displayName ||
                    (selectedTenant as any).companyName ||
                    `${(selectedTenant as any).firstName || ''} ${(selectedTenant as any).lastName || ''}`.trim()}
                </span>
              </>
            ) : (
              <span className="cl-footer-label">Select a tenant to continue</span>
            )}
          </div>
          <div className="cl-footer-actions">
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              disabled={!selectedTenantId}
              onClick={handleConvert}
            >
              Convert Lead
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Viewings Tab ───────────────────────────────

function ViewingsTab({ leadId }: { leadId: string }) {
  const confirmDialog = useConfirm();
  const { data } = useGetViewingsQuery(leadId);
  const [scheduleViewing] = useScheduleViewingMutation();
  const [completeViewing] = useCompleteViewingMutation();
  const [rescheduleViewing] = useRescheduleViewingMutation();
  const { data: calendarStatus } = useGetCalendarStatusQuery();
  const [fetchCalendarAuthUrl] = useLazyGetCalendarAuthUrlQuery();
  const [showSchedule, setShowSchedule] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<LeadViewing | null>(null);
  const viewings = data?.data || [];
  const calendarConnected = calendarStatus?.data?.connected;
  const calendarConfigured = calendarStatus?.data?.configured;

  const handleSchedule = async (formData: Record<string, unknown>) => {
    try {
      await scheduleViewing({ leadId, data: formData }).unwrap();
      toast.success('Viewing scheduled');
      setShowSchedule(false);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to schedule');
    }
  };

  const handleReschedule = async (viewingId: string, formData: Record<string, unknown>) => {
    try {
      await rescheduleViewing({ leadId, viewingId, data: formData }).unwrap();
      toast.success('Viewing rescheduled');
      setRescheduleTarget(null);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed to reschedule');
    }
  };

  const handleComplete = async (viewingId: string, outcome: string) => {
    try {
      await completeViewing({ leadId, viewingId, data: { outcome } }).unwrap();
      toast.success('Viewing completed');
    } catch { toast.error('Failed'); }
  };

  const handleCancel = async (viewing: LeadViewing) => {
    if (!(await confirmDialog(`Cancel viewing on ${new Date(viewing.scheduledAt).toLocaleString()}?`, { danger: true, confirmText: 'Cancel Viewing' }))) return;
    try {
      await rescheduleViewing({ leadId, viewingId: viewing.id, data: { status: 'cancelled' } }).unwrap();
      toast.success('Viewing cancelled');
    } catch { toast.error('Failed to cancel'); }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, gap: 12 }}>
        <h3 style={{ fontSize: 15, fontWeight: 600 }}>Viewings ({viewings.length})</h3>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {calendarConfigured && (
            calendarConnected ? (
              <span className="gcal-badge gcal-connected" title="Google Calendar synced">
                <Calendar size={11} /> Calendar Synced
              </span>
            ) : (
              <button
                type="button"
                className="gcal-badge gcal-connect"
                onClick={async () => {
                  try {
                    const res = await fetchCalendarAuthUrl().unwrap();
                    const authUrl = res?.data?.url;
                    if (authUrl && isSafeExternalUrl(authUrl)) {
                      window.open(authUrl, '_blank', 'width=500,height=700,noopener,noreferrer');
                    } else {
                      toast.error('Invalid Google Calendar authorization URL');
                    }
                  } catch {
                    toast.error('Failed to get auth URL');
                  }
                }}
                title="Connect Google Calendar"
              >
                <Calendar size={11} /> Connect Calendar
              </button>
            )
          )}
          <PermissionGuard permission="crm-leads.write">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => setShowSchedule(true)}>
              Schedule Viewing
            </button>
          </PermissionGuard>
        </div>
      </div>
      {viewings.length === 0 ? (
        <div className="table-empty" style={{ padding: 40 }}><p>No viewings scheduled</p></div>
      ) : (
        viewings.map((v: LeadViewing) => (
          <div key={v.id} className={`viewing-card ${v.status === 'cancelled' ? 'vc-cancelled' : ''}`}>
            <div className="vc-header">
              <span className="vc-date">
                <Calendar size={12} style={{ marginRight: 6 }} />
                {new Date(v.scheduledAt).toLocaleString()}
              </span>
              <span className={`vc-status-badge vc-status-${v.status}`}>
                {v.status === 'scheduled' && <Clock size={10} />}
                {v.status === 'completed' && <CheckCircle size={10} />}
                {v.status === 'no_show' && <X size={10} />}
                {v.status}
              </span>
              {v.calendarEventId && (
                <span className="vc-gcal-badge" title="Synced to Google Calendar">Synced</span>
              )}
            </div>
            <div className="vc-detail">
              {v.unit && <span>Unit {v.unit.unitNumber}</span>}
              <span>{v.durationMinutes} min</span>
              {v.agent && <span>{v.agent.profile ? `${v.agent.profile.firstName} ${v.agent.profile.lastName}` : v.agent.email}</span>}
              {v.outcome && <span className={`vc-outcome vc-outcome-${v.outcome}`}>{v.outcome.replace(/_/g, ' ')}</span>}
            </div>
            {v.agentNotes && <div className="vc-notes">{v.agentNotes}</div>}
            {v.status === 'scheduled' && (
              <PermissionGuard permission="crm-leads.write">
                <div className="vc-actions">
                  <div className="vc-outcome-group">
                    <span className="vc-action-label">Mark as:</span>
                    <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => handleComplete(v.id, 'interested')}>
                      Interested
                    </button>
                    <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => handleComplete(v.id, 'not_interested')}>
                      Not Interested
                    </button>
                    <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => handleComplete(v.id, 'undecided')}>
                      Undecided
                    </button>
                  </div>
                  <div className="vc-manage-group">
                    <button type="button" className="pms-act-btn pms-act-btn--accent-soft" onClick={() => setRescheduleTarget(v)}>
                      Reschedule
                    </button>
                    <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={() => handleCancel(v)}>
                      Cancel
                    </button>
                  </div>
                </div>
              </PermissionGuard>
            )}
          </div>
        ))
      )}
      {showSchedule && (
        <ScheduleViewingModal onClose={() => setShowSchedule(false)} onSubmit={handleSchedule} />
      )}
      {rescheduleTarget && (
        <RescheduleViewingModal
          viewing={rescheduleTarget}
          onClose={() => setRescheduleTarget(null)}
          onSubmit={(data) => handleReschedule(rescheduleTarget.id, data)}
        />
      )}
    </div>
  );
}

function ScheduleViewingModal({ onClose, onSubmit }: { onClose: () => void; onSubmit: (data: Record<string, unknown>) => void }) {
  const [scheduledAt, setScheduledAt] = useState(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  });
  const [durationMinutes, setDurationMinutes] = useState('30');

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Schedule Viewing</h2>
            <p>Set a viewing date, time, and duration</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ud-ov-field">
            <label>Date &amp; Time *</label>
            <input className="ud-ov-input" type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} autoFocus />
          </div>
          <div className="ud-ov-field">
            <label>Duration (Minutes)</label>
            <input className="ud-ov-input" type="number" value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} min="15" max="240" />
          </div>
        </div>
        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" disabled={!scheduledAt} onClick={() => onSubmit({ scheduledAt: new Date(scheduledAt).toISOString(), durationMinutes: Number(durationMinutes) })}>
            Schedule
          </button>
        </div>
      </div>
    </div>
  );
}

function RescheduleViewingModal({ viewing, onClose, onSubmit }: {
  viewing: LeadViewing;
  onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  // Pre-fill with the current viewing's date/time
  const currentDate = new Date(viewing.scheduledAt);
  const formattedDate = currentDate.toISOString().slice(0, 16);
  const [scheduledAt, setScheduledAt] = useState(formattedDate);
  const [durationMinutes, setDurationMinutes] = useState(viewing.durationMinutes.toString());
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    const data: Record<string, unknown> = {};
    const newDate = new Date(scheduledAt).toISOString();
    if (newDate !== viewing.scheduledAt) data.scheduledAt = newDate;
    const newDuration = Number(durationMinutes);
    if (newDuration !== viewing.durationMinutes) data.durationMinutes = newDuration;
    if (Object.keys(data).length === 0) { onClose(); return; }
    await onSubmit(data);
    setIsSubmitting(false);
  };

  const hasChanges = scheduledAt !== formattedDate || Number(durationMinutes) !== viewing.durationMinutes;

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Reschedule Viewing</h2>
            <p>Update the viewing date, time, or duration</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="reschedule-current">
            <div className="rc-label">Current Schedule</div>
            <div className="rc-value">
              <Calendar size={13} />
              {currentDate.toLocaleString()}
              <span className="rc-duration">({viewing.durationMinutes} min)</span>
            </div>
            {viewing.unit && <div className="rc-unit">Unit {viewing.unit.unitNumber}</div>}
            {viewing.agent && (
              <div className="rc-agent">
                {viewing.agent.profile ? `${viewing.agent.profile.firstName} ${viewing.agent.profile.lastName}` : viewing.agent.email}
              </div>
            )}
          </div>

          <div className="ud-ov-field">
            <label>New Date &amp; Time *</label>
            <input className="ud-ov-input" type="datetime-local" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} autoFocus />
          </div>
          <div className="ud-ov-field">
            <label>Duration (Minutes)</label>
            <input className="ud-ov-input" type="number" value={durationMinutes} onChange={e => setDurationMinutes(e.target.value)} min="15" max="240" />
          </div>
        </div>

        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" disabled={isSubmitting || !scheduledAt || !hasChanges} onClick={handleSubmit}>
            {isSubmitting ? 'Rescheduling…' : 'Reschedule'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Activity Tab ───────────────────────────────

const ACTIVITY_TYPE_META: Record<string, { label: string; color: string }> = {
  call:         { label: 'Call',         color: '#10b981' },
  email:        { label: 'Email',        color: '#3b82f6' },
  viewing:      { label: 'Viewing',      color: '#8b5cf6' },
  stage_change: { label: 'Stage Change', color: '#f59e0b' },
  note:         { label: 'Note',         color: '#94a3b8' },
};

function ActivityTab({ leadId }: { leadId: string }) {
  const { data } = useGetActivitiesQuery(leadId);
  const [createActivity, { isLoading: isAdding }] = useCreateActivityMutation();
  const [actType, setActType] = useState('note');
  const [desc, setDesc] = useState('');

  const activities = data?.data || [];

  const handleAdd = async () => {
    if (!desc.trim()) return;
    try {
      await createActivity({ leadId, data: { activityType: actType, description: desc.trim() } }).unwrap();
      setDesc('');
      toast.success('Activity logged');
    } catch { toast.error('Failed'); }
  };

  return (
    <div className="crm-info-wrap">
      {/* Log Activity Card */}
      <div className="ud-card cl-card">
        <div className="ud-card-head" style={{ marginBottom: 0 }}>
          <h4 style={{ margin: 0 }}>Log Activity</h4>
          <div className="pms-action-bar">
            <select
              className="ud-ov-input crm-act-type-select"
              value={actType}
              onChange={(e) => setActType(e.target.value)}
            >
              <option value="note">Note</option>
              <option value="call">Call</option>
              <option value="email">Email</option>
            </select>
            <PermissionGuard permission="crm-leads.write">
              <button
                type="button"
                className="pms-act-btn pms-act-btn--primary"
                onClick={handleAdd}
                disabled={isAdding || !desc.trim()}
              >
                {isAdding ? 'Adding…' : 'Add'}
              </button>
            </PermissionGuard>
          </div>
        </div>
        <textarea
          className="ud-ov-input"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="Write a note, call summary, or follow-up details…"
          rows={3}
          style={{ height: 'auto', padding: '9px 12px', resize: 'vertical' }}
        />
      </div>

      {/* Activity Timeline */}
      <div className="crm-act-section">
        <div className="crm-act-section-title">Activity History ({activities.length})</div>
        {activities.length === 0 ? (
          <div className="table-empty" style={{ padding: 36 }}>
            <p>No activity recorded yet</p>
          </div>
        ) : (
          <div className="crm-act-list">
            {activities.map((act: LeadActivityItem) => {
              const meta = ACTIVITY_TYPE_META[act.activityType] || {
                label: act.activityType.replace(/_/g, ' '),
                color: '#94a3b8',
              };
              return (
                <div key={act.id} className="crm-act-item">
                  <div className="crm-act-dot" style={{ background: meta.color }} />
                  <div className="crm-act-card">
                    <div className="crm-act-head">
                      <span
                        className="crm-act-badge"
                        style={{
                          background: `${meta.color}1a`,
                          color: meta.color,
                          borderColor: `${meta.color}40`,
                        }}
                      >
                        {meta.label}
                      </span>
                      <span className="crm-act-time">{new Date(act.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="crm-act-desc">{act.description}</div>
                    {act.performer && (
                      <div className="crm-act-performer">
                        By {act.performer.profile ? `${act.performer.profile.firstName} ${act.performer.profile.lastName}` : act.performer.email}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
