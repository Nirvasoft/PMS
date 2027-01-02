import { useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  useGetLeaseQuery, useSubmitLeaseMutation, useActivateLeaseMutation,
  useCancelLeaseMutation, useUpdateLeaseMutation, useGetLeaseFormPrintTemplateQuery,
} from '../../../store/api/leasesApi';
import { useGetCurrencyRatesQuery } from '../../../store/api/billingApi';
import { useGetUsersQuery } from '../../../store/api/usersApi';
import { useGetLeadsQuery } from '../../../store/api/crmApi';
import ComboBox, { type ComboBoxOption } from '../../../components/ComboBox';
import {
  AlertTriangle,
  ClipboardList,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { openLeaseFormPrintPreview, openLeasePreviewReport } from './utils/leasePrintPreview';
import { formatCompactAmount, formatFullAmount } from '../../../utils/formatCurrency';
import './LeaseDetailPage.css';

// Tabs
import { OverviewTab } from './LeaseDetailPage/components/tabs/OverviewTab';
import { TermsTab } from './LeaseDetailPage/components/tabs/TermsTab';
import { AmendmentsTab } from './LeaseDetailPage/components/tabs/AmendmentsTab';
import { ESignTab } from './LeaseDetailPage/components/tabs/ESignTab';
import { DocumentsTab } from './LeaseDetailPage/components/tabs/DocumentsTab';
import { HistoryTab } from './LeaseDetailPage/components/tabs/HistoryTab';

// Modals
import { TerminateModal } from './LeaseDetailPage/components/modals/TerminateModal';
import { RenewalModal } from './LeaseDetailPage/components/modals/RenewalModal';
import { AmendModal } from './LeaseDetailPage/components/modals/AmendModal';
import { EsignSendModal } from './LeaseDetailPage/components/modals/EsignSendModal';

type Tab = 'overview' | 'terms' | 'amendments' | 'esign' | 'documents' | 'history';

const STATUS_COLORS: Record<string, string> = {
  draft: '#95a5a6', pending_approval: '#f39c12', approved: '#3498db',
  active: '#2ecc71', expired: '#9b59b6', terminated: '#e74c3c', renewed: '#1abc9c', cancelled: '#7f8c8d',
};

export default function LeaseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const [tab, setTab] = useState<Tab>('overview');
  const [showTerminateModal, setShowTerminateModal] = useState(false);
  const [showRenewalModal,   setShowRenewalModal]   = useState(false);
  const [showAmendModal,     setShowAmendModal]      = useState(false);
  const [showEsignModal,     setShowEsignModal]      = useState(false);
  const [showEditDraft,      setShowEditDraft]        = useState(false);
  const [showPreviewModal,   setShowPreviewModal]     = useState(false);

  const { data, isLoading, refetch } = useGetLeaseQuery(id!);
  const lease = data?.data;
  const { data: usersData } = useGetUsersQuery({ limit: '200' });
  const { data: leadsData } = useGetLeadsQuery({ limit: 100 });
  const { data: formTemplateResp } = useGetLeaseFormPrintTemplateQuery(
    { propertyId: lease?.property?.id || null },
    { skip: !lease },
  );

  const [submit,   { isLoading: submitting }]   = useSubmitLeaseMutation();
  const [activate, { isLoading: activating }]   = useActivateLeaseMutation();
  const [cancel,   { isLoading: cancelling }]   = useCancelLeaseMutation();

  if (isLoading) return <div className="ld-loading"><div className="ld-spinner" /></div>;
  if (!lease)    return <div className="ld-not-found"><AlertTriangle size={40}/><p>Lease not found</p></div>;

  const color  = STATUS_COLORS[lease.status] || '#95a5a6';
  const isDraft    = lease.status === 'draft';
  const isPending  = lease.status === 'pending_approval';
  const isApproved = lease.status === 'approved';
  const isActive   = lease.status === 'active';

  const handleSubmit = async () => {
    try { await submit(id!).unwrap(); toast.success('Submitted for approval'); }
    catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> }; status?: number | string };
      toast.error(_eObj.data?.errors?.[0]?.message || _eObj.data?.message || 'Submit failed');
      if (_eObj.status === 409) refetch();
    }
  };
  const handleActivate = async () => {
    try { await activate(id!).unwrap(); toast.success('Lease activated'); }
    catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> }; status?: number | string };
      toast.error(_eObj.data?.errors?.[0]?.message || _eObj.data?.message || 'Activation failed');
      if (_eObj.status === 409) refetch();
    }
  };
  const handleCancel = async () => {
    if (!(await confirmDialog('Cancel this lease?', { danger: true, confirmText: 'Cancel Lease' }))) return;
    try { await cancel({ id: id! }).unwrap(); toast.success('Lease cancelled'); }
    catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> }; status?: number | string };
      toast.error(_eObj.data?.errors?.[0]?.message || _eObj.data?.message || 'Cancel failed');
      if (_eObj.status === 409) refetch();
    }
  };

  return (
    <div className="lease-detail-page">
      {/* Top Action Bar — exact List⇄Detail alignment with LeaseListPage */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg"><ClipboardList size={22} /></div>
          <div>
            <h1>Lease Detail</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--accent-soft"
            onClick={() => setShowPreviewModal(true)}
          >
            Preview
          </button>
          {isDraft && (
            <PermissionGuard permission="leases.update">
              <button type="button" className="pms-act-btn pms-act-btn--accent-soft" onClick={() => setShowEditDraft(true)}>
                Edit
              </button>
            </PermissionGuard>
          )}
          {isDraft && (
            <PermissionGuard permission="leases.update">
              <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleSubmit} disabled={submitting}>
                {submitting ? 'Submitting…' : 'Submit'}
              </button>
            </PermissionGuard>
          )}
          {(isApproved || isPending || isDraft) && (
            <PermissionGuard permission="leases.approve">
              <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleActivate} disabled={activating}>
                {activating ? 'Activating…' : 'Activate'}
              </button>
            </PermissionGuard>
          )}
          {isActive && (
            <PermissionGuard permission="leases.update">
              <button type="button" className="pms-act-btn pms-act-btn--accent-soft" onClick={() => setShowAmendModal(true)}>
                Amend
              </button>
            </PermissionGuard>
          )}
          {isActive && (
            <PermissionGuard permission="leases.update">
              <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => setShowRenewalModal(true)}>
                Renew
              </button>
            </PermissionGuard>
          )}
          {isActive && (
            <PermissionGuard permission="leases.terminate">
              <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={() => setShowTerminateModal(true)}>
                Terminate
              </button>
            </PermissionGuard>
          )}
          {(isDraft || isPending) && (
            <PermissionGuard permission="leases.update">
              <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={handleCancel} disabled={cancelling}>
                {cancelling ? 'Cancelling…' : 'Cancel'}
              </button>
            </PermissionGuard>
          )}
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/admin/leases')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Unified Full-Height Standard Frame: Hero + Summary + Tabs + Content */}
      <div className="ud-body ld-unified">
        <div className="ld-unified-header">
          <div className="ld-hero">
            <div className="ld-hero-left">
              <div className="lease-num-lg">{lease.leaseNumber}</div>
              <span className="status-pill-lg" style={{ color, background: color + '1a', borderColor: color + '40' }}>
                {lease.status.replace(/_/g, ' ')}
              </span>
              {lease.daysUntilExpiry <= 30 && isActive && (
                <span className="exp-badge"><AlertTriangle size={12} /> Expires in {lease.daysUntilExpiry}d</span>
              )}
            </div>
          </div>

          <div className="ld-summary-grid">
            <Metric
              label="Tenant"
              value={lease.tenant.displayName}
              sub={lease.tenant.email || undefined}
            />
            <Metric
              label="Unit"
              value={lease.unit.unitNumber}
              sub={lease.unit.unitType ? lease.unit.unitType.replace(/_/g, ' ') : undefined}
            />
            <Metric
              label="Rent"
              value={`${lease.currency} ${formatCompactAmount(lease.rentAmount)}`}
              title={`${lease.currency} ${formatFullAmount(lease.rentAmount)}`}
              sub={lease.billingCycle}
            />
            <Metric
              label="Deposit"
              value={`${lease.currency} ${formatCompactAmount(lease.securityDeposit)}`}
              title={`${lease.currency} ${formatFullAmount(lease.securityDeposit)}`}
              sub={lease.depositPaid ? 'Paid' : 'Unpaid'}
            />
            <Metric
              label="Lease Period"
              value={`${new Date(lease.startDate).toLocaleDateString()} – ${new Date(lease.endDate).toLocaleDateString()}`}
              sub={`${lease.leaseTermMonths}mo term`}
            />
            <Metric
              label="E-Sign"
              value={lease.esignStatus.replace(/_/g, ' ')}
              sub="status"
            />
          </div>
        </div>

        <div className="ld-tabs">
          {(['overview', 'terms', 'amendments', 'esign', 'documents', 'history'] as Tab[]).map((t) => (
            <button key={t} type="button" className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
              {t === 'amendments' && lease.amendments.length > 0 && <span className="tab-cnt">{lease.amendments.length}</span>}
              {t === 'esign' ? 'E-Sign' : t.charAt(0).toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>

        <div className="ld-body-content">
          {tab === 'overview'    && <OverviewTab lease={lease} />}
          {tab === 'terms'       && <TermsTab lease={lease} />}
          {tab === 'amendments'  && <AmendmentsTab leaseId={id!} lease={lease} onAddAmendment={() => setShowAmendModal(true)} />}
          {tab === 'esign'       && <ESignTab leaseId={id!} lease={lease} onSend={() => setShowEsignModal(true)} />}
          {tab === 'documents'   && <DocumentsTab lease={lease} />}
          {tab === 'history'     && <HistoryTab lease={lease} />}
        </div>
      </div>

      {/* Modals */}
      {showPreviewModal && (
        <div
          className="ud-modal-overlay"
          onClick={() => setShowPreviewModal(false)}
        >
          <div
            className="ud-modal-box ld-preview-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ud-modal-head">
              <div>
                <h2>Preview Document</h2>
                <p>Choose a printable format for {lease.leaseNumber}</p>
              </div>
              <button
                type="button"
                className="ud-modal-close"
                onClick={() => setShowPreviewModal(false)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <ul className="ld-preview-list">
              <li
                className="ld-preview-item"
                onClick={() => {
                  setShowPreviewModal(false);
                  openLeasePreviewReport(lease);
                }}
              >
                <span className="ld-preview-item-label">
                  <span>1.</span>
                  <span>Invoice Form</span>
                </span>
              </li>
              <li
                className="ld-preview-item"
                onClick={() => {
                  setShowPreviewModal(false);
                  openLeaseFormPrintPreview(
                    lease,
                    usersData?.data || [],
                    leadsData?.data || [],
                    formTemplateResp?.data?.html || null,
                  );
                }}
              >
                <span className="ld-preview-item-label">
                  <span>2.</span>
                  <span>Lease Form</span>
                </span>
              </li>
            </ul>
          </div>
        </div>
      )}
      {showTerminateModal && <TerminateModal leaseId={id!} rentAmount={Number(lease.rentAmount)} endDate={lease.endDate} currency={lease.currency} onClose={() => setShowTerminateModal(false)} />}
      {showRenewalModal   && <RenewalModal   leaseId={id!} lease={lease} onClose={() => setShowRenewalModal(false)} />}
      {showAmendModal     && <AmendModal     leaseId={id!} onClose={() => setShowAmendModal(false)} />}
      {showEsignModal     && <EsignSendModal leaseId={id!} tenantEmail={lease.tenant.email || ''} tenantName={lease.tenant.displayName} onClose={() => setShowEsignModal(false)} />}
      {showEditDraft       && <EditDraftModal lease={lease} onClose={() => setShowEditDraft(false)} />}
    </div>
  );
}

function Metric({ label, value, sub, highlight, title }: { label: string; value: string; sub?: string; highlight?: boolean; title?: string }) {
  return (
    <div className="metric-card" title={title}>
      <div className="metric-label">{label}</div>
      <div className="metric-value" style={highlight ? { color: '#e74c3c' } : {}}>{value}</div>
      {sub && <div className="metric-sub">{sub}</div>}
    </div>
  );
}

// ── Edit Draft Modal ────────────────────────
function EditDraftModal({ lease, onClose }: { lease: import('../../../store/api/leasesApi').LeaseDetail; onClose: () => void }) {
  const [update, { isLoading }] = useUpdateLeaseMutation();

  const { data: usersData, isFetching: usersLoading } = useGetUsersQuery({ limit: '200', isActive: 'true' });
  const users = usersData?.data || [];

  const userOptions: ComboBoxOption[] = useMemo(() => {
    return users.map((u) => ({
      id: u.fullName,
      label: u.fullName,
      sublabel: [u.jobTitle, u.email].filter(Boolean).join(' · ') || undefined,
    }));
  }, [users]);

  const [form, setForm] = useState({
    rentAmount: Number(lease.rentAmount),
    currency: lease.unit.currency || lease.currency || 'USD',
    billingCycle: lease.billingCycle,
    billingDay: lease.billingDay,
    paymentDueDays: lease.paymentDueDays,
    paymentType: (lease.paymentType === 'partially' ? 'partially' : 'fully') as 'fully' | 'partially',
    partialAmount: lease.partialAmount != null ? String(lease.partialAmount) : '',
    securityDeposit: Number(lease.securityDeposit),
    startDate: lease.startDate.split('T')[0],
    endDate: lease.endDate.split('T')[0],
    handoverDate: lease.handoverDate?.split('T')[0] || '',
    predefinedType: lease.predefinedType || '',
    escalationType: lease.escalationType || '',
    escalationValue: lease.escalationValue ? Number(lease.escalationValue) : '',
    escalationFrequency: lease.escalationFrequency || 'annual',
    notes: lease.notes || '',
    specialConditions: lease.specialConditions || '',
    rentalAgreement: {
      renterName:         lease.renterName         || '',
      renterAddress:      lease.renterAddress      || [lease.company?.addressLine1, lease.company?.addressLine2, lease.company?.city, lease.company?.state, lease.company?.postalCode, lease.company?.country].filter(Boolean).join(', ') || '',
      renterSignedName:   lease.renterSignedName   || '',
      renterNirc:         lease.renterNirc         || '',
      renterDate:         lease.renterDate ? String(lease.renterDate).split('T')[0] : '',
      companyName:        lease.companyName        || lease.tenant?.companyName || lease.tenant?.lastName || lease.tenant?.displayName || '',
      customerAddress:    lease.customerAddress    || [(lease.tenant as any)?.addressLine1, (lease.tenant as any)?.addressLine2, (lease.tenant as any)?.city, (lease.tenant as any)?.state, (lease.tenant as any)?.postalCode, (lease.tenant as any)?.country].filter(Boolean).join(', ') || '',
      customerSignedName: lease.customerSignedName || '',
      customerNirc:       lease.customerNirc       || (lease.tenant as any)?.idNumber || '',
      customerDate:       lease.customerDate ? String(lease.customerDate).split('T')[0] : '',
      contractStartDate:  lease.contractStartDate ? String(lease.contractStartDate).split('T')[0] : '',
      contractEndDate:    lease.contractEndDate ? String(lease.contractEndDate).split('T')[0] : '',
      shopName:           lease.shopName           || '',
    },
  });

  const set = (key: string, val: unknown) => setForm((f) => ({ ...f, [key]: val }));

  // Currency dropdown lists Codes from Currency Setup; Base Amount is read-only —
  // it's Rent Amount multiplied (or divided, per the row's own operator) by the Rate
  // from the Currency Setup row matching the lease's currency. Currency Setup rates
  // (and which one is the Base Currency) are configured per property, so this must be
  // scoped to the lease's own property — otherwise another property's base currency
  // could leak in when the company has more than one.
  const { data: currencyRatesData } = useGetCurrencyRatesQuery(
    { propertyId: lease.property.id },
    { refetchOnMountOrArgChange: true },
  );
  const currencyRates = currencyRatesData?.data ?? [];
  const currencyCodes = [...new Set(currencyRates.map((r) => r.currency))].sort();
  const baseCurrencyCode = currencyRates.find((r) => r.isBaseCurrency)?.currency ?? '';
  const selectedCurrencyRate = currencyRates.find((r) => r.currency === form.currency);
  const baseAmount = selectedCurrencyRate
    ? (selectedCurrencyRate.operator === 'divide'
        ? Number(form.rentAmount) / Number(selectedCurrencyRate.rate)
        : Number(form.rentAmount) * Number(selectedCurrencyRate.rate))
    : null;
  const setRA = (key: string, val: string) => setForm((f) => ({ ...f, rentalAgreement: { ...f.rentalAgreement, [key]: val } }));

  const handleSave = async () => {
    if (form.paymentType === 'partially' && (!form.partialAmount || Number(form.partialAmount) <= 0)) {
      toast.error('Please enter a valid partial payment amount');
      return;
    }
    try {
      const { rentalAgreement: ra, ...restForm } = form;
      await update({
        id: lease.id,
        data: {
          ...restForm,
          rentAmount: Number(form.rentAmount),
          securityDeposit: Number(form.securityDeposit),
          paymentType: form.paymentType,
          partialAmount: form.paymentType === 'partially' ? Number(form.partialAmount) : null,
          escalationValue: form.escalationValue ? Number(form.escalationValue) : null,
          escalationType: form.escalationType || null,
          handoverDate: form.handoverDate || null,
          predefinedType: form.predefinedType || null,
          notes: form.notes || null,
          specialConditions: form.specialConditions || null,
          contractStartDate: ra.contractStartDate || null,
          contractEndDate: ra.contractEndDate || null,
          shopName: ra.shopName || null,
          companyName: ra.companyName || null,
          renterName: ra.renterName || null,
          renterAddress: ra.renterAddress || null,
          renterSignedName: ra.renterSignedName || null,
          renterNirc: ra.renterNirc || null,
          renterDate: ra.renterDate || null,
          customerAddress: ra.customerAddress || null,
          customerSignedName: ra.customerSignedName || null,
          customerNirc: ra.customerNirc || null,
          customerDate: ra.customerDate || null,
        },
      }).unwrap();
      toast.success('Draft updated');
      onClose();
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || _eObj.data?.message || 'Update failed');
    }
  };

  return (
    <div className="ld-modal">
      <div className="ld-modal-overlay">
        <div className="ld-modal-box ld-modal-lg" onClick={(e) => e.stopPropagation()}>
          <div className="ld-modal-header">
            <h3>Edit Draft Lease</h3>
            <button onClick={onClose}><X size={18} /></button>
          </div>
          <div className="ld-modal-body">
            <div className="edf-section">
              <h4>Dates</h4>
              <div className="edf-row">
                <label>Contract Start<input type="date" value={form.rentalAgreement.contractStartDate} onChange={(e) => setRA('contractStartDate', e.target.value)} /></label>
                <label>Contract End<input type="date" value={form.rentalAgreement.contractEndDate} onChange={(e) => setRA('contractEndDate', e.target.value)} /></label>
                <label>Advance Start<input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} /></label>
                <label>Advance End<input type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} /></label>
                <label>Predefined Type
                  <select value={form.predefinedType} onChange={(e) => set('predefinedType', e.target.value)}>
                    <option value="">-</option>
                    <option value="prerenewal">Prerenewal</option>
                    <option value="precontractend">Precontractend</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="edf-section">
              <h4>Financial</h4>
              <div className="edf-row">
                <label>Rent Amount<input type="number" value={form.rentAmount} onChange={(e) => set('rentAmount', e.target.value)} /></label>
                <label>Security Deposit<input type="number" value={form.securityDeposit} onChange={(e) => set('securityDeposit', e.target.value)} /></label>
                <label>Currency
                  <select
                    value={form.currency}
                    disabled
                    title="Currency is set from the P-Unit and cannot be changed here"
                    style={{ background: 'var(--bg-tertiary)', color: 'var(--text-muted)', cursor: 'not-allowed' }}
                    onChange={() => {}}
                  >
                    <option value="">Select a currency</option>
                    {currencyCodes.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>Base Amount
                  <input
                    type="text"
                    readOnly
                    disabled
                    value={baseAmount != null ? `${baseAmount.toFixed(2)} ${baseCurrencyCode}` : ''}
                    placeholder={baseCurrencyCode ? `— no rate set for ${form.currency || 'this currency'} —` : '— not set in Currency Setup —'}
                    style={{ background: 'var(--bg-tertiary)', color: baseAmount != null ? 'var(--text-primary)' : 'var(--text-muted)', cursor: 'not-allowed' }}
                  />
                </label>
              </div>
              <div className="edf-row">
                <label>Billing Cycle
                  <select value={form.billingCycle} onChange={(e) => set('billingCycle', e.target.value)}>
                    {['monthly','quarterly','semi_annual','tri_quarterly','annual'].map((c) => <option key={c} value={c}>{c.replace(/_/g,'-')}</option>)}
                  </select>
                </label>
                <label>Billing Day<input type="number" min={1} max={28} value={form.billingDay} onChange={(e) => set('billingDay', Number(e.target.value))} /></label>
                <label>Payment Due Days<input type="number" min={1} max={30} value={form.paymentDueDays} onChange={(e) => set('paymentDueDays', Number(e.target.value))} /></label>
              </div>
              <div className="edf-row">
                <label>Payment Type
                  <select
                    value={form.paymentType}
                    onChange={(e) => {
                      const next = e.target.value as 'fully' | 'partially';
                      setForm((f) => ({
                        ...f,
                        paymentType: next,
                        partialAmount: next === 'partially' ? f.partialAmount : '',
                      }));
                    }}
                  >
                    <option value="fully">Fully</option>
                    <option value="partially">Partially</option>
                  </select>
                </label>
                {form.paymentType === 'partially' && (
                  <label>Partial Payment ({form.currency})
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Enter partial payment…"
                      value={form.partialAmount}
                      onChange={(e) => set('partialAmount', e.target.value)}
                    />
                  </label>
                )}
              </div>
            </div>
            <div className="edf-section">
              <h4>Escalation</h4>
              <div className="edf-row">
                <label>Type
                  <select value={form.escalationType} onChange={(e) => set('escalationType', e.target.value)}>
                    <option value="">None</option>
                    {['fixed_percent','fixed_amount','cpi','stepped'].map((t) => <option key={t} value={t}>{t.replace(/_/g,' ')}</option>)}
                  </select>
                </label>
                {form.escalationType && (
                  <label>Value<input type="number" value={form.escalationValue} onChange={(e) => set('escalationValue', e.target.value)} /></label>
                )}
                {form.escalationType && (
                  <label>Frequency
                    <select value={form.escalationFrequency} onChange={(e) => set('escalationFrequency', e.target.value)}>
                      <option value="annual">Annual</option>
                      <option value="biennial">Biennial</option>
                    </select>
                  </label>
                )}
              </div>
            </div>

            <div className="edf-section">
              <h4>Rental Agreement</h4>
              <div className="edf-ra-grid">
                <div className="edf-ra-col">
                  <div className="edf-ra-colhead">Renter</div>
                  <label>
                    Renter Name
                    <ComboBox
                      id="edit-ra-renter-name"
                      value={form.rentalAgreement.renterName}
                      options={userOptions}
                      loading={usersLoading}
                      allowCustom
                      placeholder="Select user or type name…"
                      emptyText="No users found"
                      onChange={(val) => setRA('renterName', val)}
                      onSelectOption={(opt) => {
                        setForm((f) => ({
                          ...f,
                          rentalAgreement: {
                            ...f.rentalAgreement,
                            renterName: opt.label,
                            renterSignedName: opt.label,
                          },
                        }));
                      }}
                    />
                  </label>
                  <label>Address<textarea rows={2} value={form.rentalAgreement.renterAddress} onChange={(e) => setRA('renterAddress', e.target.value)} /></label>
                  <label>Signed Name<input value={form.rentalAgreement.renterSignedName} onChange={(e) => setRA('renterSignedName', e.target.value)} /></label>
                  <label>NRC<input value={form.rentalAgreement.renterNirc} onChange={(e) => setRA('renterNirc', e.target.value)} /></label>
                  <label>Date<input type="date" value={form.rentalAgreement.renterDate} onChange={(e) => setRA('renterDate', e.target.value)} /></label>
                  <label>Shop Name<input value={form.rentalAgreement.shopName || ''} onChange={(e) => setRA('shopName', e.target.value)} placeholder="Shop name…" /></label>
                </div>
                <div className="edf-ra-col">
                  <div className="edf-ra-colhead">Customer</div>
                  <label>Company Name<input value={form.rentalAgreement.companyName} onChange={(e) => setRA('companyName', e.target.value)} /></label>
                  <label>Address<textarea rows={2} value={form.rentalAgreement.customerAddress} onChange={(e) => setRA('customerAddress', e.target.value)} /></label>
                  <label>Signed Name<input value={form.rentalAgreement.customerSignedName} onChange={(e) => setRA('customerSignedName', e.target.value)} /></label>
                  <label>NRC<input value={form.rentalAgreement.customerNirc} onChange={(e) => setRA('customerNirc', e.target.value)} /></label>
                  <label>Date<input type="date" value={form.rentalAgreement.customerDate} onChange={(e) => setRA('customerDate', e.target.value)} /></label>
                </div>
              </div>
            </div>

            <div className="edf-section">
              <h4>Notes</h4>
              <textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Internal notes…" />
              <textarea rows={3} value={form.specialConditions} onChange={(e) => set('specialConditions', e.target.value)} placeholder="Special conditions…" style={{ marginTop: 8 }} />
            </div>
          </div>
          <div className="ld-modal-footer">
            <button className="btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn-primary" onClick={handleSave} disabled={isLoading}>{isLoading ? 'Saving…' : 'Save Changes'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
