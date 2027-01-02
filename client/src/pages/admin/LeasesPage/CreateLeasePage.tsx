import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query';
import {
  useGetLeaseTemplatesQuery, useGetLeaseClausesQuery,
  useCreateLeaseMutation, useGetLeasesQuery,
} from '../../../store/api/leasesApi';
import { useConvertLeadMutation, useGetLeadQuery } from '../../../store/api/crmApi';
import { useGetUnitChargesQuery, useUpdateUnitChargeMutation, useUpdateUnitMutation } from '../../../store/api/unitsApi';
import { useGetCompanyQuery } from '../../../store/api/organizationApi';
import { useGetTenantQuery } from '../../../store/api/tenantsApi';
import { useGetMyPropertyScopeQuery, useGetPropertyQuery } from '../../../store/api/propertiesApi';
import { Check, Building2, FileText, DollarSign, List, FileSignature, ClipboardList } from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import './CreateLeasePage.css';

import {
  addDaysIso,
  calcEndDateFromStartAndCycle,
  calcPartialBreakdown,
  type Step,
  type FormState,
} from './CreateLeasePage/types';
import { UnitTenantStep } from './CreateLeasePage/components/steps/UnitTenantStep';
import { DatesBillingStep } from './CreateLeasePage/components/steps/DatesBillingStep';
import { FinancialsStep } from './CreateLeasePage/components/steps/FinancialsStep';
import { RentalAgreementStep } from './CreateLeasePage/components/steps/RentalAgreementStep';
import { ClausesStep } from './CreateLeasePage/components/steps/ClausesStep';
import { ReviewSubmitStep } from './CreateLeasePage/components/steps/ReviewSubmitStep';
import { formatLocalIsoDate } from '../../../utils/formatDate';

const todayISO = () => formatLocalIsoDate();

const INITIAL: FormState = {
  propertyId: '', propertyCode: '', floorNumber: '', unitId: '', unitCode: '', tenantId: '', tenantCode: '', templateId: '',
  startDate: todayISO(), endDate: calcEndDateFromStartAndCycle(todayISO(), 'monthly'), handoverDate: '', predefinedType: '',
  billingCycle: 'monthly', billingDay: 1, paymentDueDays: 7,
  rentAmount: '', currency: 'USD', securityDeposit: '',
  escalationType: '', escalationValue: '', escalationFrequency: 'annual',
  escalationMonth: '', escalationDay: '',
  leaseCharges: [],
  clauses: [], specialConditions: '', notes: '',
  paymentType: 'fully', partialPaymentPercent: '',
  rentalAgreement: {
    renterName: '', renterAddress: '', renterSignedName: '', renterNirc: '', renterDate: todayISO(),
    companyName: '', customerAddress: '', customerSignedName: '', customerNirc: '', customerDate: todayISO(),
    contractStartDate: todayISO(), contractEndDate: calcEndDateFromStartAndCycle(todayISO(), 'monthly'),
    shopName: '',
  },
};

const STEPS = [
  { n: 1, label: 'Unit & Tenant',    icon: <Building2 size={15} /> },
  { n: 2, label: 'Lease Dates',      icon: <FileText size={15} /> },
  { n: 3, label: 'Financial Terms',  icon: <DollarSign size={15} /> },
  { n: 4, label: 'Rental Agreement', icon: <FileSignature size={15} /> },
  { n: 5, label: 'Clauses',           icon: <List size={15} /> },
  { n: 6, label: 'Review',           icon: <Check size={15} /> },
];

export default function CreateLeasePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const prefillLeadId = searchParams.get('leadId') || '';
  const [step, setStep] = useState<Step>(1);
  const [form, setForm] = useState<FormState>(() => ({
    ...INITIAL,
    propertyId: searchParams.get('propertyId') || '',
    tenantId: searchParams.get('tenantId') || '',
  }));
  const [createLease, { isLoading }] = useCreateLeaseMutation();
  const [convertLead] = useConvertLeadMutation();
  const [updateUnit] = useUpdateUnitMutation();
  const { data: templatesData } = useGetLeaseTemplatesQuery();
  const { data: clausesData } = useGetLeaseClausesQuery();

  const { data: companyData } = useGetCompanyQuery();
  const { data: tenantData } = useGetTenantQuery(form.tenantId ? form.tenantId : skipToken);
  const { data: leadData } = useGetLeadQuery(prefillLeadId ? prefillLeadId : skipToken);
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const { data: propertyDetailData } = useGetPropertyQuery(form.propertyId ? form.propertyId : skipToken);
  const { data: existingLeasesData } = useGetLeasesQuery(
    form.propertyId && form.tenantId
      ? { propertyId: form.propertyId, tenantId: form.tenantId, limit: 20 }
      : skipToken,
  );

  const selectedPropertyMeta = useMemo(() => {
    if (!form.propertyId) return null;
    if (propertyDetailData?.data && propertyDetailData.data.id === form.propertyId) {
      return propertyDetailData.data;
    }
    return (scopeData?.data || []).find((p) => p.id === form.propertyId) || null;
  }, [form.propertyId, propertyDetailData?.data, scopeData?.data]);

  // Bind Billing Cycle (and Billing Day) from Property Settings whenever Property is selected/loaded
  const boundPropertyCycleKeyRef = useRef<string>('');
  useEffect(() => {
    if (!form.propertyId || !selectedPropertyMeta) return;
    const propCycle = selectedPropertyMeta.billingCycle || 'monthly';
    const propDay = Number(selectedPropertyMeta.billingDay) || 1;
    const bindKey = `${form.propertyId}:${propCycle}:${propDay}`;
    if (boundPropertyCycleKeyRef.current === bindKey) return;
    boundPropertyCycleKeyRef.current = bindKey;

    setForm((f) => {
      const startIso = f.startDate || todayISO();
      const contractStartIso = f.rentalAgreement.contractStartDate || startIso;
      const autoEnd = calcEndDateFromStartAndCycle(startIso, propCycle);
      const autoContractEnd = calcEndDateFromStartAndCycle(contractStartIso, propCycle);
      return {
        ...f,
        billingCycle: propCycle,
        billingDay: propDay,
        startDate: startIso,
        endDate: autoEnd || f.endDate,
        rentalAgreement: {
          ...f.rentalAgreement,
          contractStartDate: contractStartIso,
          contractEndDate: autoContractEnd || f.rentalAgreement.contractEndDate,
        },
      };
    });
  }, [form.propertyId, selectedPropertyMeta]);

  // Latest previous lease endDate for this tenant (preferring same unit if any) for Prerenewal
  const previousLeaseEndDate = useMemo(() => {
    const list = existingLeasesData?.data || [];
    if (list.length === 0) return '';
    const sameUnit = form.unitId ? list.filter((l) => l.unit?.id === form.unitId && l.endDate) : [];
    const pool = sameUnit.length > 0 ? sameUnit : list.filter((l) => Boolean(l.endDate));
    if (pool.length === 0) return '';
    const sorted = [...pool].sort(
      (a, b) => new Date(b.endDate).getTime() - new Date(a.endDate).getTime(),
    );
    return sorted[0]?.endDate || '';
  }, [existingLeasesData?.data, form.unitId]);

  useEffect(() => {
    if (form.predefinedType !== 'prerenewal' || !previousLeaseEndDate) return;
    const nextStart = addDaysIso(previousLeaseEndDate, 1);
    const nextEnd = nextStart ? calcEndDateFromStartAndCycle(nextStart, form.billingCycle) : '';
    if (!nextStart || !nextEnd) return;
    setForm((f) => {
      if (f.startDate === nextStart && f.endDate === nextEnd) return f;
      return {
        ...f,
        startDate: nextStart,
        endDate: nextEnd,
        rentalAgreement: {
          ...f.rentalAgreement,
          contractStartDate: nextStart,
          contractEndDate: nextEnd,
        },
      };
    });
  }, [form.predefinedType, previousLeaseEndDate, form.billingCycle]);

  // Auto-prefill Property, Tenant, Dates, Shop Name & Notes from Lead Pipeline
  const prefilledLeadRef = useRef<string>('');
  useEffect(() => {
    if (!leadData?.data) return;
    const l = leadData.data as any;
    if (prefilledLeadRef.current === l.id) return;
    prefilledLeadRef.current = l.id;

    const shop = l.loiDetails?.shopName || l.companyName || '';
    const moveInIso = l.moveInDate ? String(l.moveInDate).slice(0, 10) : '';
    let computedEndIso = '';
    if (moveInIso && l.leaseTermMonths && Number(l.leaseTermMonths) > 0) {
      const m = moveInIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m) {
        const y = Number(m[1]);
        const mo = Number(m[2]) - 1 + Number(l.leaseTermMonths);
        const d = Number(m[3]);
        const targetY = y + Math.floor(mo / 12);
        const targetM = mo % 12;
        const maxD = new Date(Date.UTC(targetY, targetM + 1, 0)).getUTCDate();
        computedEndIso = new Date(Date.UTC(targetY, targetM, Math.min(d, maxD) - 1)).toISOString().slice(0, 10);
      }
    }

    setForm((f) => ({
      ...f,
      propertyId: f.propertyId || l.property?.id || '',
      propertyCode: f.propertyCode || l.property?.code || l.property?.name || '',
      tenantId: f.tenantId || l.convertedTenant?.id || '',
      startDate: moveInIso || f.startDate,
      endDate: computedEndIso || f.endDate,
      notes: f.notes || l.notes || '',
      rentalAgreement: {
        ...f.rentalAgreement,
        shopName: f.rentalAgreement.shopName || shop,
        contractStartDate: moveInIso || f.rentalAgreement.contractStartDate,
        contractEndDate: computedEndIso || f.rentalAgreement.contractEndDate,
      },
    }));
  }, [leadData]);

  // Auto-bind Landlord Company Data to Renter
  useEffect(() => {
    if (!companyData?.data) return;
    const c = companyData.data as any;
    const compAddress = [c.addressLine1, c.addressLine2, c.city, c.state, c.postalCode, c.country].filter(Boolean).join(', ');
    setForm((f) => ({
      ...f,
      rentalAgreement: {
        ...f.rentalAgreement,
        renterAddress: f.rentalAgreement.renterAddress || compAddress,
      },
    }));
  }, [companyData]);

  // Auto-bind Tenant Data to Customer (Company Name, Address, NRC)
  useEffect(() => {
    if (!tenantData?.data) return;
    const t = tenantData.data;
    const tenantName = (t.tenantType === 'company' || t.tenantType === 'corporate')
      ? (t.companyName || t.displayName || '')
      : (t.lastName || t.displayName || '');
    const tenantAddress = [t.addressLine1, t.addressLine2, t.city, t.state, t.postalCode, t.country].filter(Boolean).join(', ');
    const nrc = t.idNumber || '';
    setForm((f) => ({
      ...f,
      rentalAgreement: {
        ...f.rentalAgreement,
        companyName: tenantName,
        customerAddress: tenantAddress,
        customerNirc: f.rentalAgreement.customerNirc || nrc,
      },
    }));
  }, [tenantData]);

  // Baseline unit charges, so we can tell which amounts the user actually edited
  // in the Financial Terms step and only push those back to the unit once the
  // lease has been created (not while the wizard is still in progress).
  const { data: unitChargesData } = useGetUnitChargesQuery(
    form.propertyId && form.unitId ? { propertyId: form.propertyId, unitId: form.unitId } : skipToken,
  );
  const [updateUnitCharge] = useUpdateUnitChargeMutation();

  const set = (k: keyof FormState, v: unknown) => setForm((f) => ({ ...f, [k]: v }));

  const templates = templatesData?.data || [];
  const clauses   = clausesData?.data  || [];

  const canProceed = (): boolean => {
    if (step === 1) return !!(form.propertyId && form.unitId && form.tenantId);
    if (step === 2) return !!(form.startDate && form.endDate && form.startDate < form.endDate);
    if (step === 3) {
      if (!form.rentAmount || Number(form.rentAmount) <= 0) return false;
      if (form.paymentType === 'partially') {
        const bd = calcPartialBreakdown(form.startDate, form.endDate, form.billingCycle, form.rentAmount, form.partialPaymentPercent);
        if (!form.partialPaymentPercent || Number(form.partialPaymentPercent) <= 0 || Number(form.partialPaymentPercent) > bd.totalRent) {
          return false;
        }
      }
      return true;
    }
    if (step === 4) {
      const ra = form.rentalAgreement;
      return !!(ra.renterName && ra.renterSignedName && ra.renterNirc && ra.renterDate
        && ra.companyName && ra.customerSignedName && ra.customerNirc && ra.customerDate);
    }
    return true;
  };

  const handleSubmit = async () => {
    const ra = form.rentalAgreement;
    const payload: Record<string, unknown> = {
      propertyId: form.propertyId, unitId: form.unitId, tenantId: form.tenantId,
      templateId: form.templateId || undefined,
      startDate: form.startDate, endDate: form.endDate,
      handoverDate: form.handoverDate || undefined,
      predefinedType: form.predefinedType || undefined,
      billingCycle: form.billingCycle, billingDay: form.billingDay, paymentDueDays: form.paymentDueDays,
      rentAmount: Number(form.rentAmount), currency: form.currency,
      securityDeposit: form.securityDeposit ? Number(form.securityDeposit) : 0,
      paymentType: form.paymentType || 'fully',
      partialAmount: form.paymentType === 'partially' && form.partialPaymentPercent
        ? Number(form.partialPaymentPercent) : undefined,
      escalationType:   form.escalationType   || undefined,
      escalationValue:  form.escalationValue  ? Number(form.escalationValue) : undefined,
      escalationFrequency: form.escalationFrequency,
      escalationMonth:  form.escalationMonth  ? Number(form.escalationMonth) : undefined,
      escalationDay:    form.escalationDay    ? Number(form.escalationDay)   : undefined,
      clauses: form.clauses, specialConditions: form.specialConditions || undefined, notes: form.notes || undefined,
      leaseCharges: form.leaseCharges.length
        ? form.leaseCharges.map(c => ({ chargeTypeId: c.chargeTypeId, amount: Number(c.amount) }))
        : undefined,
      contractStartDate: ra.contractStartDate || undefined,
      contractEndDate: ra.contractEndDate || undefined,
      shopName: ra.shopName || undefined,
      companyName: ra.companyName || undefined,
      renterName: ra.renterName || undefined,
      renterAddress: ra.renterAddress || undefined,
      renterSignedName: ra.renterSignedName || undefined,
      renterNirc: ra.renterNirc || undefined,
      renterDate: ra.renterDate || undefined,
      customerAddress: ra.customerAddress || undefined,
      customerSignedName: ra.customerSignedName || undefined,
      customerNirc: ra.customerNirc || undefined,
      customerDate: ra.customerDate || undefined,
    };

    try {
      const result = await createLease(payload).unwrap();

      // Now that the lease exists, sync back any charge amounts or rates the user edited
      // in Financial Terms to the unit's own charge records.
      const baselineCharges = unitChargesData?.data || [];
      const changedCharges = form.leaseCharges.filter((c) => {
        const uc = baselineCharges.find((b) => b.chargeType.id === c.chargeTypeId);
        if (!uc) return false;
        const amountChanged = Number(uc.amount) !== Number(c.amount);
        const isPerSqft = (c.calculationType || uc.calculationType) === 'per_sqft';
        const rateChanged = isPerSqft && c.rate != null && Number(uc.rate ?? 0) !== Number(c.rate);
        return amountChanged || rateChanged;
      });
      if (changedCharges.length > 0) {
        await Promise.allSettled(changedCharges.map((c) => {
          const uc = baselineCharges.find((b) => b.chargeType.id === c.chargeTypeId)!;
          const isPerSqft = (c.calculationType || uc.calculationType) === 'per_sqft';
          return updateUnitCharge({
            propertyId: form.propertyId, unitId: form.unitId, chargeId: uc.id,
            data: {
              amount: Number(c.amount),
              ...(isPerSqft && c.rate != null ? { calculationType: 'per_sqft', rate: Number(c.rate) } : {}),
            },
          }).unwrap();
        }));
      }

      // Sync Shop Name (from Rental Agreement or Lead) to the P-Unit so it shows in P-Unit Info
      const shopNameToSync = (
        form.rentalAgreement.shopName
        || leadData?.data?.shopName
        || leadData?.data?.companyName
        || ''
      ).trim();
      if (shopNameToSync && form.propertyId && form.unitId) {
        try {
          await updateUnit({
            propertyId: form.propertyId,
            unitId: form.unitId,
            data: { shopName: shopNameToSync } as any,
          }).unwrap();
        } catch {
          // Non-blocking if unit update fails
        }
      }

      toast.success(`Lease ${result.data.leaseNumber} created`);

      if (prefillLeadId) {
        try {
          await convertLead({ id: prefillLeadId, leaseId: result.data.id, tenantId: form.tenantId }).unwrap();
        } catch {
          toast.error('Lease created, but the lead could not be marked as converted');
        }
      }

      navigate(`/admin/leases/${result.data.id}`);
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> }; message?: string };
      const msg = _eObj.data?.errors?.[0]?.message || _eObj.data?.message || _eObj.message || 'Failed to create lease';
      toast.error(msg);
    }
  };

  return (
    <div className="create-lease-page">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <ClipboardList size={22} />
          </div>
          <div>
            <h1>New Lease</h1>
            {leadData?.data && (
              <p>
                Lead: {leadData.data.leadNumber || [leadData.data.firstName, leadData.data.lastName].filter(Boolean).join(' ') || leadData.data.companyName}
              </p>
            )}
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/admin/leases')}
          >
            Close
          </button>
        </div>
      </div>

      <div className="ud-body cl-frame">
        <div className="cl-wizard-shell">
          {/* Steps */}
          <div className="cl-steps">
            {STEPS.map((s) => (
              <>
                <div key={s.n} className={`cl-step ${step === s.n ? 'active' : step > s.n ? 'done' : ''}`}>
                  <div className="step-dot">{step > s.n ? <Check size={13} /> : s.icon}</div>
                  <span className="step-label">{s.label}</span>
                </div>
                {s.n < 6 && <div className="step-line" />}
              </>
            ))}
          </div>

          {/* Step content */}
          <div className="cl-body">
            {step === 1 && <UnitTenantStep form={form} set={set} templates={templates} />}
            {step === 2 && <DatesBillingStep form={form} set={set} previousLeaseEndDate={previousLeaseEndDate} />}
            {step === 3 && <FinancialsStep form={form} set={set} />}
            {step === 4 && <RentalAgreementStep form={form} set={set} />}
            {step === 5 && <ClausesStep form={form} set={set} libraryClauseList={clauses} />}
            {step === 6 && <ReviewSubmitStep form={form} />}
          </div>

          {/* Footer */}
          <div className="cl-footer">
            {step > 1 && <button className="btn-ghost" onClick={() => setStep((s) => (s - 1) as Step)}>Back</button>}
            <div className="footer-right">
              {step < 6 ? (
                <button className="btn-primary" disabled={!canProceed()} onClick={() => setStep((s) => (s + 1) as Step)}>
                  Next
                </button>
              ) : (
                <PermissionGuard permission="leases.create">
                  <button className="btn-primary" onClick={handleSubmit} disabled={isLoading}>
                    {isLoading ? 'Creating…' : 'Create Lease'}
                  </button>
                </PermissionGuard>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
