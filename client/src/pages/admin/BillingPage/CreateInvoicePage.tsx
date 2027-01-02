import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query';
import {
  useGetChargeTypesQuery,
  useGetChargeCategoriesQuery,
  useGetInvoiceQuery,
  useCreateInvoiceMutation,
  useUpdateDraftInvoiceMutation,
  useGetCurrencyRatesQuery,
  INVOICE_BILL_TYPE_OPTIONS,
  type InvoiceBillType,
} from '../../../store/api/billingApi';
import { useGetDepartmentCentersQuery, useGetCostCentersQuery } from '../../../store/api/glApi';
import { useGetPropertiesQuery, useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useGetTenantsQuery } from '../../../store/api/tenantsApi';
import { useGetLeasesQuery } from '../../../store/api/leasesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import { Receipt, Plus, Trash2 } from 'lucide-react';
import { InvoiceRecapModal } from './components/InvoiceRecapModal';
import { useAlertDialog } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import ComboBox from '../../../components/ComboBox';
import { ChargeTypeBrowser } from '../../../components/common/ChargeTypeBrowser';
import { TenantBrowser, tenantToBrowserItem } from '../../../components/common/TenantBrowser';
import toast from 'react-hot-toast';
import './BillingPage.css';
import { formatLocalIsoDate } from '../../../utils/formatDate';

interface LineItem {
  chargeTypeId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  maintenanceFee: number;
  taxRate: number;
}

const formatAmount = (amount: number) =>
  Number(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatRate = (rate: string | number) => {
  const n = Number(rate);
  if (isNaN(n)) return String(rate);
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
};

export default function CreateInvoicePage() {
  const { id: editId } = useParams<{ id?: string }>();
  const isEditMode = Boolean(editId);
  const navigate = useNavigate();
  const { data: existingInvData, isLoading: loadingDraft } = useGetInvoiceQuery(editId ?? skipToken);
  const existingDraft = existingInvData?.data;
  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 100 });
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const [createInvoice, { isLoading: creating }] = useCreateInvoiceMutation();
  const [updateDraftInvoice, { isLoading: updating }] = useUpdateDraftInvoiceMutation();
  const isLoading = creating || updating;
  const alertDialog = useAlertDialog();
  const hydratedDraftIdRef = useRef<string | null>(null);

  const properties = propertiesData?.data || [];
  const scopeProperties = scopeData?.data || [];

  const activeProperty = useSelectedPropertyFilter();
  const effectivePropertyId = activeProperty || properties[0]?.id || scopeProperties[0]?.id || '';

  const [form, setForm] = useState({
    propertyId: '', tenantId: '', unitId: '', leaseId: '',
    departmentCenterId: '', costCenterId: '',
    billType: '' as InvoiceBillType | '',
    invoiceDate: formatLocalIsoDate(),
    dueDate: '', secondRef: '', notes: '',
  });
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [showRecapModal, setShowRecapModal] = useState(false);

  const resolvedPropertyId = form.propertyId || effectivePropertyId;
  const { isAccountingIntegrationActive } = useV6IntegrationStatus(resolvedPropertyId || undefined);

  const { data: chargeTypesData } = useGetChargeTypesQuery(
    resolvedPropertyId ? { propertyId: resolvedPropertyId } : undefined,
  );
  const { data: chargeCategoriesData } = useGetChargeCategoriesQuery(
    resolvedPropertyId ? { propertyId: resolvedPropertyId } : undefined,
  );
  const { data: departmentCentersData = [] } = useGetDepartmentCentersQuery(
    {
      isActive: true,
      propertyId: resolvedPropertyId || undefined,
    },
    { skip: !isAccountingIntegrationActive },
  );
  const { data: costCentersData = [] } = useGetCostCentersQuery(
    {
      isActive: true,
      propertyId: resolvedPropertyId || undefined,
    },
    { skip: !isAccountingIntegrationActive },
  );

  const chargeTypes = chargeTypesData?.data || [];
  const departmentCenters = departmentCentersData;
  const costCenters = costCentersData;

  // Tenants scoped to the selected property
  const { data: tenantsData } = useGetTenantsQuery(
    resolvedPropertyId
      ? { propertyId: resolvedPropertyId, page: 1, limit: 5000 }
      : skipToken,
  );
  const tenants = tenantsData?.data || [];

  // Fetch active leases for the selected tenant to populate the P Unit dropdown
  const { data: activeLeasesData } = useGetLeasesQuery(
    { tenantId: form.tenantId, status: 'active', limit: 100 },
    { skip: !form.tenantId }
  );

  // Active lease matching the selected unit (or single active lease for tenant)
  const activeLeases = activeLeasesData?.data || [];
  const selectedLease = activeLeases.find(l => l.unit?.id === form.unitId)
    || (form.tenantId && !form.unitId && activeLeases.length === 1 ? activeLeases[0] : null);

  // Deduplicate units from the tenant's active leases
  const unitOptions = (() => {
    const seen = new Set<string>();
    return activeLeases
      .filter(l => l.unit && !seen.has(l.unit.id) && seen.add(l.unit.id))
      .map(l => ({ id: l.unit.id, unitNumber: l.unit.unitNumber }));
  })();

  // Fetch currency rates for the selected property to determine currency exchange rates.
  const { data: currencyRatesData, isFetching: isRatesLoading } = useGetCurrencyRatesQuery(
    resolvedPropertyId ? { propertyId: resolvedPropertyId } : skipToken,
  );
  const currencyRates = currencyRatesData?.data ?? [];

  // Tenant's preferred currency — used directly for all amounts, no conversion.
  const selectedTenant = tenants.find(t => t.id === form.tenantId);
  const tenantCurrency = selectedTenant?.currency || '';
  const effectiveCurrency = tenantCurrency || 'USD';

  // Currency rate matching the selected tenant's currency
  const tenantRateRow = currencyRates.find(r => r.currency === tenantCurrency);
  const baseCurrencyRow = currencyRates.find(r => r.isBaseCurrency);
  const baseCurrencyCode = baseCurrencyRow?.currency || '';
  const effectiveRate = tenantRateRow?.rate != null && Number(tenantRateRow.rate) > 0
    ? Number(tenantRateRow.rate)
    : (tenantCurrency && baseCurrencyCode && tenantCurrency === baseCurrencyCode ? 1 : null);

  const rateHint = (() => {
    if (!form.tenantId) return '';
    if (!tenantCurrency) return 'No currency assigned to tenant';
    if (isRatesLoading) return 'Loading rate…';
    if (tenantRateRow?.isBaseCurrency || tenantCurrency === baseCurrencyCode) {
      return `Base currency (${baseCurrencyCode || tenantCurrency})`;
    }
    if (tenantRateRow) {
      return tenantRateRow.operator === 'divide'
        ? `1 ${baseCurrencyCode} = ${formatRate(tenantRateRow.rate)} ${tenantCurrency}`
        : `1 ${tenantCurrency} = ${formatRate(tenantRateRow.rate)} ${baseCurrencyCode}`;
    }
    return 'No exchange rate configured';
  })();

  useEffect(() => {
    if (isEditMode) return;
    if (effectivePropertyId && form.propertyId !== effectivePropertyId) {
      setForm((f) => ({ ...f, propertyId: effectivePropertyId, tenantId: '', unitId: '', leaseId: '' }));
    } else if (!effectivePropertyId && form.propertyId) {
      setForm((f) => ({ ...f, propertyId: '', tenantId: '', unitId: '', leaseId: '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectivePropertyId, isEditMode]);

  // Reset unit selection whenever tenant changes (units are tenant-specific)
  const prevTenantIdRef = useRef(form.tenantId);
  useEffect(() => {
    if (prevTenantIdRef.current !== form.tenantId) {
      setForm((f) => ({ ...f, unitId: '', leaseId: '' }));
      prevTenantIdRef.current = form.tenantId;
    }
  }, [form.tenantId]);

  const monthlyCategoryCodes = useMemo(() => {
    const best = new Map<string, { priority: number; monthly: boolean }>();
    for (const c of chargeCategoriesData?.data ?? []) {
      if (!c.isActive) continue;
      const key = c.code.trim().toLowerCase();
      const priority = resolvedPropertyId && c.propertyId === resolvedPropertyId ? 2 : 1;
      const prev = best.get(key);
      if (!prev || priority > prev.priority) {
        best.set(key, { priority, monthly: Boolean(c.monthly) });
      }
    }
    const set = new Set<string>();
    for (const [k, v] of best.entries()) {
      if (v.monthly) set.add(k);
    }
    return set;
  }, [chargeCategoriesData, resolvedPropertyId]);

  const classifyChargeType = useMemo(() => {
    return (ct?: { code?: string | null; category?: string | null } | null): InvoiceBillType => {
      if (!ct) return 'other';
      const cat = (ct.category || '').trim().toLowerCase();
      if (cat) {
        if (monthlyCategoryCodes.has(cat)) return 'monthly';
        if (cat === 'rent') return 'rental';
        if (cat === 'deposit') return 'deposit';
        return 'other';
      }
      const code = (ct.code || '').trim().toUpperCase();
      if (code === 'RENT') return 'rental';
      if (code === 'DEPOSIT' || code === 'SECURITY_DEPOSIT') return 'deposit';
      return 'other';
    };
  }, [monthlyCategoryCodes]);

  const filteredChargeTypes = useMemo(() => {
    let list = chargeTypes.filter((ct) => ct.isActive !== false);
    if (isAccountingIntegrationActive) {
      if (!form.departmentCenterId && !form.costCenterId) return [];
      list = list.filter((ct) => {
        const ctDeptId = ct.departmentCenterId || ct.departmentCenter?.id || '';
        const ctCcId = ct.costCenterId || ct.costCenter?.id || '';
        if (form.departmentCenterId && ctDeptId !== form.departmentCenterId) return false;
        if (form.costCenterId && ctCcId !== form.costCenterId) return false;
        return true;
      });
    }
    if (form.billType) {
      list = list.filter((ct) => classifyChargeType(ct) === form.billType);
    }
    return list;
  }, [isAccountingIntegrationActive, chargeTypes, form.departmentCenterId, form.costCenterId, form.billType, classifyChargeType]);

  const [lines, setLines] = useState<LineItem[]>([
    { chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, maintenanceFee: 0, taxRate: 0 },
  ]);
  const linesFooterRef = useRef<HTMLDivElement>(null);
  const [editingPriceIdx, setEditingPriceIdx] = useState<number | null>(null);
  const [editingPriceText, setEditingPriceText] = useState('');
  const [editingMaintIdx, setEditingMaintIdx] = useState<number | null>(null);
  const [editingMaintText, setEditingMaintText] = useState('');

  // Clear any line's fields if its chargeTypeId is no longer valid for the selected Department / Cost Center / Invoice Type
  useEffect(() => {
    if (isEditMode && chargeTypes.length === 0) return;
    const validIds = new Set(filteredChargeTypes.map((ct) => ct.id));
    setLines((prev) => {
      const needsUpdate = prev.some((l) => l.chargeTypeId && !validIds.has(l.chargeTypeId));
      if (!needsUpdate) return prev;
      return prev.map((l) =>
        l.chargeTypeId && !validIds.has(l.chargeTypeId)
          ? { ...l, chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, maintenanceFee: 0, taxRate: 0 }
          : l
      );
    });
  }, [filteredChargeTypes, isEditMode, chargeTypes.length]);

  const handleBillTypeChange = (nextVal: string) => {
    const nextBillType = (nextVal as InvoiceBillType) || '';
    setForm((f) => ({ ...f, billType: nextBillType }));

    let eligible = chargeTypes.filter((ct) => ct.isActive !== false);
    if (isAccountingIntegrationActive) {
      if (!form.departmentCenterId && !form.costCenterId) {
        eligible = [];
      } else {
        eligible = eligible.filter((ct) => {
          const ctDeptId = ct.departmentCenterId || ct.departmentCenter?.id || '';
          const ctCcId = ct.costCenterId || ct.costCenter?.id || '';
          if (form.departmentCenterId && ctDeptId !== form.departmentCenterId) return false;
          if (form.costCenterId && ctCcId !== form.costCenterId) return false;
          return true;
        });
      }
    }
    if (nextBillType) {
      eligible = eligible.filter((ct) => classifyChargeType(ct) === nextBillType);
    }

    if (selectedLease && nextBillType === 'rental') {
      const rentCt =
        eligible.find(
          (c) =>
            c.code?.toUpperCase() === 'RENT' ||
            c.name?.toLowerCase() === 'rent' ||
            c.category?.toLowerCase() === 'rent',
        ) || eligible[0];
      if (rentCt) {
        setLines([
          {
            chargeTypeId: rentCt.id,
            description: selectedLease.unit?.unitNumber
              ? `${rentCt.name || 'Rent'} — Unit ${selectedLease.unit.unitNumber}`
              : rentCt.name || 'Rent',
            quantity: selectedLease.leaseTermMonths || 1,
            unitPrice: Number(selectedLease.rentAmount) || 0,
            maintenanceFee: 0,
            taxRate: rentCt.isTaxable ? Number(rentCt.taxRate) || 0 : 0,
          },
        ]);
        return;
      }
    }

    if (selectedLease && nextBillType === 'deposit') {
      const depCt =
        eligible.find(
          (c) =>
            c.category?.toLowerCase() === 'deposit' ||
            c.code?.toUpperCase() === 'DEPOSIT' ||
            c.code?.toUpperCase() === 'SECURITY_DEPOSIT',
        ) || eligible[0];
      const depAmount = Number((selectedLease as any).securityDeposit) || 0;
      if (depCt) {
        setLines([
          {
            chargeTypeId: depCt.id,
            description: selectedLease.unit?.unitNumber
              ? `${depCt.name || 'Security Deposit'} — Unit ${selectedLease.unit.unitNumber}`
              : depCt.name || 'Security Deposit',
            quantity: 1,
            unitPrice: depAmount,
            maintenanceFee: 0,
            taxRate: depCt.isTaxable ? Number(depCt.taxRate) || 0 : 0,
          },
        ]);
        return;
      }
    }

    const validIds = new Set(eligible.map((ct) => ct.id));
    setLines((prev) =>
      prev.map((l) =>
        !l.chargeTypeId || !validIds.has(l.chargeTypeId)
          ? { chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, maintenanceFee: 0, taxRate: 0 }
          : l,
      ),
    );
  };

  // When selectedLease changes (tenant/unit chosen), auto-fill Qty with Lease Term and unitPrice with rent
  const prevSelectedLeaseIdRef = useRef<string | null>(null);

  // Hydrate existing draft invoice in Edit mode
  useEffect(() => {
    if (!isEditMode || !existingDraft) return;
    if (existingDraft.status !== 'draft' || existingDraft.invoiceType !== 'invoice') {
      toast.error('Only draft invoices can be edited.');
      navigate(`/admin/billing/invoices/${existingDraft.id}`, { replace: true });
      return;
    }
    if (hydratedDraftIdRef.current === existingDraft.id) return;
    hydratedDraftIdRef.current = existingDraft.id;

    const draftTenantId = existingDraft.tenant?.id || '';
    const draftLeaseId = existingDraft.lease?.id || '';
    prevTenantIdRef.current = draftTenantId;
    prevSelectedLeaseIdRef.current = draftLeaseId || '__hydrated_draft__';

    setForm({
      propertyId: existingDraft.property?.id || '',
      tenantId: draftTenantId,
      unitId: existingDraft.unit?.id || '',
      leaseId: draftLeaseId,
      departmentCenterId: existingDraft.departmentCenterId || existingDraft.departmentCenter?.id || '',
      costCenterId: existingDraft.costCenterId || existingDraft.costCenter?.id || '',
      billType: (existingDraft.billType as InvoiceBillType) || '',
      invoiceDate: existingDraft.invoiceDate ? existingDraft.invoiceDate.split('T')[0] : formatLocalIsoDate(),
      dueDate: existingDraft.dueDate ? existingDraft.dueDate.split('T')[0] : '',
      secondRef: existingDraft.secondRef || '',
      notes: existingDraft.notes || '',
    });

    if (existingDraft.lines && existingDraft.lines.length > 0) {
      setLines(
        existingDraft.lines.map((l) => ({
          chargeTypeId: l.chargeType?.id || '',
          description: l.description || '',
          quantity: l.quantity != null ? Number(l.quantity) : 1,
          unitPrice: Number(l.unitPrice) || 0,
          maintenanceFee: Number(l.maintenanceFee) || 0,
          taxRate: Number(l.taxRate) || 0,
        })),
      );
    }
  }, [isEditMode, existingDraft, navigate]);

  useEffect(() => {
    if (!selectedLease) {
      if (!isEditMode) prevSelectedLeaseIdRef.current = null;
      return;
    }
    if (prevSelectedLeaseIdRef.current === selectedLease.id) return;
    if (isEditMode && prevSelectedLeaseIdRef.current === '__hydrated_draft__') {
      prevSelectedLeaseIdRef.current = selectedLease.id;
      return;
    }
    prevSelectedLeaseIdRef.current = selectedLease.id;

    if (form.leaseId !== selectedLease.id) {
      const dueDays = selectedLease.paymentDueDays || 7;
      const invD = new Date(form.invoiceDate || new Date());
      invD.setDate(invD.getDate() + dueDays);
      const autoDue = invD.toISOString().split('T')[0];
      setForm((f) => ({ ...f, leaseId: selectedLease.id, dueDate: f.dueDate || autoDue }));
    }

    const leaseTerm = selectedLease.leaseTermMonths || 1;
    const leaseRent = Number(selectedLease.rentAmount) || 0;

    if (form.billType === 'deposit') {
      const depCt = filteredChargeTypes.find(
        (c) =>
          c.category?.toLowerCase() === 'deposit' ||
          c.code?.toUpperCase() === 'DEPOSIT' ||
          c.code?.toUpperCase() === 'SECURITY_DEPOSIT',
      ) || filteredChargeTypes[0];
      if (depCt) {
        setLines([
          {
            chargeTypeId: depCt.id,
            description: selectedLease.unit?.unitNumber
              ? `${depCt.name || 'Security Deposit'} — Unit ${selectedLease.unit.unitNumber}`
              : depCt.name || 'Security Deposit',
            quantity: 1,
            unitPrice: Number((selectedLease as any).securityDeposit) || 0,
            maintenanceFee: 0,
            taxRate: depCt.isTaxable ? Number(depCt.taxRate) || 0 : 0,
          },
        ]);
      }
      return;
    }

    const rentCt = filteredChargeTypes.find(c => c.code?.toUpperCase() === 'RENT' || c.name?.toLowerCase() === 'rent' || c.category?.toLowerCase() === 'rent');

    if (rentCt) {
      const rentBillType = classifyChargeType(rentCt);
      if (!form.billType) {
        setForm((f) => (f.billType ? f : { ...f, billType: rentBillType }));
      }
      setLines((prev) => {
        if (prev.length === 1 && (!prev[0].chargeTypeId || prev[0].chargeTypeId === rentCt.id)) {
          return [{
            chargeTypeId: rentCt.id,
            description: selectedLease.unit?.unitNumber
              ? `Rent — Unit ${selectedLease.unit.unitNumber}`
              : (rentCt.name || 'Rent'),
            quantity: leaseTerm,
            unitPrice: leaseRent,
            maintenanceFee: 0,
            taxRate: rentCt.isTaxable ? (Number(rentCt.taxRate) || 0) : 0,
          }];
        }
        return prev.map((l) => ({
          ...l,
          quantity: l.quantity === 1 ? leaseTerm : l.quantity,
          unitPrice: l.chargeTypeId === rentCt.id && l.unitPrice === 0 ? leaseRent : l.unitPrice,
        }));
      });
    }
  }, [selectedLease, form.leaseId, form.billType, filteredChargeTypes, classifyChargeType]);

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      { chargeTypeId: '', description: '', quantity: selectedLease?.leaseTermMonths || 1, unitPrice: 0, maintenanceFee: 0, taxRate: 0 },
    ]);
    requestAnimationFrame(() => {
      linesFooterRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
  };
  const removeLine = (idx: number) => setLines(lines.filter((_, i) => i !== idx));
  const updateLine = (idx: number, field: string, value: unknown) => {
    const updated = [...lines];
    (updated[idx] as any)[field] = value;

    // Auto-fill Invoice Type, description and taxRate from charge type; auto-fill Unit Price & Qty if Rent
    if (field === 'chargeTypeId') {
      const ct = chargeTypes.find(c => c.id === value);
      if (ct && !form.billType) {
        setForm((f) => (f.billType ? f : { ...f, billType: classifyChargeType(ct) }));
      }
      if (ct && !updated[idx].description) {
        updated[idx].description = selectedLease?.unit?.unitNumber
          ? `${ct.name} — Unit ${selectedLease.unit.unitNumber}`
          : ct.name;
      }
      if (ct && ct.isTaxable && updated[idx].taxRate === 0) {
        updated[idx].taxRate = Number(ct.taxRate) || 0;
      }
      const isRent = ct && (ct.code?.toUpperCase() === 'RENT' || ct.name?.toLowerCase() === 'rent' || ct.category === 'rent');
      if (isRent && selectedLease?.rentAmount && (!updated[idx].unitPrice || updated[idx].unitPrice === 0)) {
        updated[idx].unitPrice = Number(selectedLease.rentAmount);
      }
      if (isRent && selectedLease?.leaseTermMonths && (!updated[idx].quantity || updated[idx].quantity === 1)) {
        updated[idx].quantity = selectedLease.leaseTermMonths;
      }
    }
    setLines(updated);
  };

  // Live totals
  const subtotal = lines.reduce((s, l) => s + l.quantity * l.unitPrice + (l.maintenanceFee || 0), 0);
  const tax = lines.reduce((s, l) => s + (l.quantity * l.unitPrice + (l.maintenanceFee || 0)) * l.taxRate, 0);
  const total = subtotal + tax;

  const isTenantMissing = hasAttemptedSubmit && !form.tenantId;
  const isInvoiceDateMissing = hasAttemptedSubmit && !form.invoiceDate;
  const isDueDateMissing = hasAttemptedSubmit && !form.dueDate;
  const isDeptMissing = hasAttemptedSubmit && isAccountingIntegrationActive && !form.departmentCenterId;
  const isCostCenterMissing = hasAttemptedSubmit && isAccountingIntegrationActive && !form.costCenterId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    const hasLineErrors = lines.length === 0 || lines.some(l => !l.chargeTypeId || !l.description.trim());
    const hasAccountingErrors = isAccountingIntegrationActive && (!form.departmentCenterId || !form.costCenterId);
    if (!resolvedPropertyId || !form.tenantId || !form.invoiceDate || !form.dueDate || hasAccountingErrors || hasLineErrors) {
      toast.error(!resolvedPropertyId ? 'Please select a property from the sidebar first' : 'Please fill in all required fields');
      return;
    }
    try {
      const payload = {
        ...form,
        propertyId: resolvedPropertyId,
        unitId: form.unitId || null,
        departmentCenterId: form.departmentCenterId || null,
        costCenterId: form.costCenterId || null,
        billType: form.billType || null,
        secondRef: form.secondRef.trim() || null,
        notes: form.notes || null,
        leaseId: selectedLease?.id || form.leaseId || null,
        currency: effectiveCurrency,
        currencyRate: effectiveRate,
        lines: lines.map(l => ({
          chargeTypeId: l.chargeTypeId,
          description: l.description,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          maintenanceFee: l.maintenanceFee || 0,
          taxRate: l.taxRate,
        })),
      };
      if (isEditMode && editId) {
        const result = await updateDraftInvoice({ id: editId, data: payload }).unwrap();
        toast.success(`Draft invoice ${result.data.invoiceNumber} updated.`);
        navigate(`/admin/billing/invoices/${result.data.id}`);
      } else {
        const result = await createInvoice(payload).unwrap();
        toast.success(`Invoice ${result.data.invoiceNumber} saved as draft.`);
        navigate(`/admin/billing/invoices/${result.data.id}`);
      }
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || (isEditMode ? 'Failed to update draft invoice' : 'Failed to save draft invoice'));
    }
  };


  return (
    <div className="billing-page create-invoice-page">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Receipt size={22} />
          </div>
          <div>
            <h1>{isEditMode ? 'Edit Draft Invoice' : 'Create Invoice'}</h1>
            {isEditMode && existingDraft?.invoiceNumber && <p>{existingDraft.invoiceNumber}</p>}
          </div>
        </div>
        <div className="pms-action-bar">
          {isAccountingIntegrationActive && (
            <button
              type="button"
              className="pms-act-btn pms-act-btn--accent-soft"
              onClick={() => setShowRecapModal(true)}
            >
              Recap
            </button>
          )}
          <PermissionGuard permission="billing-invoices.write">
            <button
              type="submit"
              form="create-invoice-form"
              className="pms-act-btn pms-act-btn--primary"
              disabled={isLoading || (isEditMode && loadingDraft)}
            >
              {isLoading ? 'Saving…' : isEditMode ? 'Update Draft' : 'Save as Draft'}
            </button>
          </PermissionGuard>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate(isEditMode && editId ? `/admin/billing/invoices/${editId}` : '/admin/billing/invoices')}
          >
            Close
          </button>
        </div>
      </div>

      <section className="ud-body ci-frame">
      <form id="create-invoice-form" className="ci-form" onSubmit={handleSubmit} noValidate>
        {/* ── Section 1: Invoice Details ── */}
        <div className="ci-section">
          <div className="ci-section-head">
            <h3>Invoice Details</h3>
            {form.tenantId && (
              <div className="ci-meta-pills">
                <span className={`ci-meta-pill ${tenantCurrency ? 'ci-meta-pill--accent' : 'ci-meta-pill--muted'}`}>
                  {tenantCurrency || 'No currency'}
                </span>
                <span className="ci-meta-pill" title={rateHint || undefined}>
                  Rate:{' '}
                  <strong>
                    {effectiveRate != null
                      ? formatRate(effectiveRate)
                      : (isRatesLoading ? '…' : '—')}
                  </strong>
                </span>
                {selectedLease && (
                  <span className="ci-meta-pill">
                    {selectedLease.leaseNumber} · {selectedLease.leaseTermMonths}{' '}
                    {selectedLease.leaseTermMonths === 1 ? 'mo' : 'mos'}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="ci-form-grid">
            <div className={`inv-field ${isTenantMissing ? 'inv-field-error' : ''}`}>
              <label>Tenant <span className="req">*</span></label>
              <TenantBrowser
                id="invoice-tenant"
                value={form.tenantId}
                disabled={!resolvedPropertyId}
                error={isTenantMissing}
                placeholder={!resolvedPropertyId ? 'Select property first' : 'Select tenant…'}
                emptyMessage="No tenants found for this property"
                items={tenants.map((t) => tenantToBrowserItem(t))}
                onChange={(val) => setForm({ ...form, tenantId: val })}
              />
              {isTenantMissing && <span className="inv-error-text">Tenant is required</span>}
            </div>

            <div className="inv-field">
              <label>P Unit</label>
              <select
                value={form.unitId}
                disabled={!form.tenantId || unitOptions.length === 0}
                onChange={e => setForm({ ...form, unitId: e.target.value })}
              >
                <option value="">
                  {!form.tenantId
                    ? 'Select tenant first'
                    : unitOptions.length === 0
                    ? 'No active lease units'
                    : 'Select unit…'}
                </option>
                {unitOptions.map(u => (
                  <option key={u.id} value={u.id}>{u.unitNumber}</option>
                ))}
              </select>
            </div>

            <div className="inv-field">
              <label>Invoice Type</label>
              <ComboBox
                id="invoice-bill-type"
                value={form.billType}
                placeholder="Auto-detect from charge type…"
                emptyText="No invoice types"
                options={INVOICE_BILL_TYPE_OPTIONS}
                onChange={handleBillTypeChange}
              />
            </div>

            <div className="inv-field">
              <label>Second Ref.</label>
              <input
                type="text"
                maxLength={100}
                placeholder="Optional reference…"
                value={form.secondRef}
                onChange={e => setForm({ ...form, secondRef: e.target.value })}
              />
            </div>

            <div className="inv-field">
              <label>Invoice Date <span className="req">*</span></label>
              <input
                type="date"
                className={isInvoiceDateMissing ? 'inv-input-error' : ''}
                value={form.invoiceDate}
                onChange={e => {
                  const newInvDate = e.target.value;
                  const dueDays = selectedLease?.paymentDueDays ?? 7;
                  let newDueDate = form.dueDate;
                  if (newInvDate) {
                    const d = new Date(newInvDate);
                    if (!isNaN(d.getTime())) {
                      d.setDate(d.getDate() + dueDays);
                      newDueDate = d.toISOString().split('T')[0];
                    }
                  }
                  setForm({ ...form, invoiceDate: newInvDate, dueDate: newDueDate });
                }}
              />
              {isInvoiceDateMissing && <span className="inv-error-text">Invoice date is required</span>}
            </div>

            <div className="inv-field">
              <label>Due Date <span className="req">*</span></label>
              <input
                type="date"
                className={isDueDateMissing ? 'inv-input-error' : ''}
                value={form.dueDate}
                onChange={e => setForm({ ...form, dueDate: e.target.value })}
              />
              {isDueDateMissing && <span className="inv-error-text">Due date is required</span>}
            </div>

            {isAccountingIntegrationActive ? (
              <>
                <div className={`inv-field ${isDeptMissing ? 'inv-field-error' : ''}`}>
                  <label>Department <span className="req">*</span></label>
                  <select
                    className={isDeptMissing ? 'inv-input-error' : ''}
                    value={form.departmentCenterId}
                    onChange={e => setForm({ ...form, departmentCenterId: e.target.value, costCenterId: '' })}
                  >
                    <option value="">Select department…</option>
                    {departmentCenters.filter((d) => d.isActive !== false).map((d) => (
                      <option key={d.id} value={d.id}>{d.code}</option>
                    ))}
                  </select>
                  {isDeptMissing && <span className="inv-error-text">Department is required</span>}
                </div>

                <div className={`inv-field ${isCostCenterMissing ? 'inv-field-error' : ''}`}>
                  <label>Cost Center <span className="req">*</span></label>
                  <select
                    className={isCostCenterMissing ? 'inv-input-error' : ''}
                    value={form.costCenterId}
                    onChange={e => setForm({ ...form, costCenterId: e.target.value })}
                  >
                    <option value="">Select cost center…</option>
                    {costCenters
                      .filter((c) => {
                        if (c.isActive === false) return false;
                        return !form.departmentCenterId || !c.departmentCenterId || c.departmentCenterId === form.departmentCenterId;
                      })
                      .map((c) => (
                        <option key={c.id} value={c.id}>{c.code}</option>
                      ))}
                  </select>
                  {isCostCenterMissing && <span className="inv-error-text">Cost Center is required</span>}
                </div>

                <div className="inv-field ci-span-4">
                  <label>Notes</label>
                  <input
                    type="text"
                    placeholder="Optional notes for this invoice…"
                    value={form.notes}
                    onChange={e => setForm({ ...form, notes: e.target.value })}
                  />
                </div>
              </>
            ) : (
              <div className="inv-field ci-span-2">
                <label>Notes</label>
                <input
                  type="text"
                  placeholder="Optional notes for this invoice…"
                  value={form.notes}
                  onChange={e => setForm({ ...form, notes: e.target.value })}
                />
              </div>
            )}
          </div>
        </div>

        {/* ── Section 2: Line Items & Totals ── */}
        <div className="ci-section ci-section--lines">
          <div className="ci-section-head">
            <h3>
              Line Items
              <span className="ci-line-count">{lines.length}</span>
            </h3>
          </div>

          <div className="ci-lines-wrap">
            <table className="inv-lines-table ci-lines-table">
              <thead>
                <tr>
                  <th style={{ width: 40, textAlign: 'center' }}>No.</th>
                  <th style={{ width: '19%' }}>Charge Type</th>
                  <th style={{ width: '23%' }}>Description</th>
                  <th style={{ width: '8%', textAlign: 'right' }}>
                    Qty{selectedLease?.leaseTermMonths ? ` (${selectedLease.leaseTermMonths}m)` : ''}
                  </th>
                  <th style={{ width: '13%', textAlign: 'right' }}>
                    Unit Price{form.tenantId && tenantCurrency ? ` (${tenantCurrency})` : ''}
                  </th>
                  <th style={{ width: '12%', textAlign: 'right' }}>
                    Maint. Fee{form.tenantId && tenantCurrency ? ` (${tenantCurrency})` : ''}
                  </th>
                  <th style={{ width: '8%', textAlign: 'right' }}>Tax %</th>
                  <th style={{ width: '13%', textAlign: 'right' }}>
                    Total{form.tenantId && tenantCurrency ? ` (${tenantCurrency})` : ''}
                  </th>
                  <th style={{ width: 34 }}></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, idx) => {
                  const lineAmt = line.quantity * line.unitPrice + (line.maintenanceFee || 0);
                  const lineTax = lineAmt * line.taxRate;
                  const lineTotal = lineAmt + lineTax;
                  const lineChargeTypeMissing = hasAttemptedSubmit && !line.chargeTypeId;
                  const lineDescMissing = hasAttemptedSubmit && !line.description.trim();
                  return (
                    <tr key={idx}>
                      <td className="ci-line-idx">{idx + 1}</td>
                      <td>
                        <ChargeTypeBrowser
                          variant="line"
                          chargeTypes={filteredChargeTypes}
                          value={line.chargeTypeId}
                          onChange={(id) => updateLine(idx, 'chargeTypeId', id)}
                          disabled={isAccountingIntegrationActive && !form.departmentCenterId && !form.costCenterId}
                          error={lineChargeTypeMissing}
                          placeholder={
                            isAccountingIntegrationActive && !form.departmentCenterId && !form.costCenterId
                              ? 'Select Dept / CC first…'
                              : filteredChargeTypes.length === 0
                              ? 'No matching charge types'
                              : 'Select…'
                          }
                          emptyMessage="No matching charge types for the selected criteria"
                        />
                        {lineChargeTypeMissing && <span className="inv-error-text">Required</span>}
                      </td>
                      <td>
                        <input
                          className={`line-input ${lineDescMissing ? 'inv-input-error' : ''}`}
                          placeholder="Charge description"
                          value={line.description}
                          onChange={e => updateLine(idx, 'description', e.target.value)}
                        />
                        {lineDescMissing && <span className="inv-error-text">Required</span>}
                      </td>
                      <td>
                        <input
                          type="number"
                          className="line-input"
                          min={0}
                          step={1}
                          value={line.quantity}
                          onChange={e => updateLine(idx, 'quantity', Number(e.target.value))}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          inputMode="decimal"
                          className="line-input"
                          style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                          value={editingPriceIdx === idx ? editingPriceText : formatAmount(line.unitPrice)}
                          onFocus={(e) => {
                            setEditingPriceIdx(idx);
                            setEditingPriceText(line.unitPrice ? String(line.unitPrice) : '');
                            e.currentTarget.select();
                          }}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/,/g, '');
                            if (raw === '' || /^\d*\.?\d{0,2}$/.test(raw)) {
                              setEditingPriceText(raw);
                              const num = Number(raw);
                              updateLine(idx, 'unitPrice', Number.isFinite(num) && num >= 0 ? num : 0);
                            }
                          }}
                          onBlur={() => {
                            setEditingPriceIdx(null);
                            setEditingPriceText('');
                          }}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          inputMode="decimal"
                          className="line-input"
                          style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                          value={editingMaintIdx === idx ? editingMaintText : formatAmount(line.maintenanceFee || 0)}
                          onFocus={(e) => {
                            setEditingMaintIdx(idx);
                            setEditingMaintText(line.maintenanceFee ? String(line.maintenanceFee) : '');
                            e.currentTarget.select();
                          }}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/,/g, '');
                            if (raw === '' || /^\d*\.?\d{0,2}$/.test(raw)) {
                              setEditingMaintText(raw);
                              const num = Number(raw);
                              updateLine(idx, 'maintenanceFee', Number.isFinite(num) && num >= 0 ? num : 0);
                            }
                          }}
                          onBlur={() => {
                            setEditingMaintIdx(null);
                            setEditingMaintText('');
                          }}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="line-input"
                          min={0}
                          max={100}
                          step={0.1}
                          value={Math.round(line.taxRate * 10000) / 100}
                          onChange={e => updateLine(idx, 'taxRate', Number(e.target.value) / 100)}
                        />
                      </td>
                      <td>
                        <div className="line-total">{formatAmount(lineTotal)}</div>
                      </td>
                      <td className="ci-line-action">
                        {lines.length > 1 && (
                          <button type="button" className="line-remove-btn" onClick={() => removeLine(idx)} title="Remove line">
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="ci-lines-footer" ref={linesFooterRef}>
            <div className="ci-add-line-wrap">
              <button type="button" className="add-line-btn" onClick={addLine}>
                <Plus size={13} /> Add Line
              </button>
            </div>
            <div className="ci-totals">
              <div className="ci-totals-row">
                <span className="t-label">Subtotal</span>
                <span className="t-value">{formatAmount(subtotal)}</span>
              </div>
              <div className="ci-totals-row">
                <span className="t-label">Tax</span>
                <span className="t-value">{formatAmount(tax)}</span>
              </div>
              <div className="ci-totals-row total-grand">
                <span className="t-label">Total</span>
                <span className="t-value">{formatAmount(total)}</span>
              </div>
            </div>
          </div>
        </div>

      </form>
      </section>

      {isAccountingIntegrationActive && (
        <InvoiceRecapModal
          open={showRecapModal}
          onClose={() => setShowRecapModal(false)}
          propertyId={resolvedPropertyId || undefined}
          invoiceNumber={existingDraft?.invoiceNumber || null}
          currency={effectiveCurrency}
          currencyRate={effectiveRate}
          tenantGlAccountCode={selectedTenant?.glAccountCode}
          departmentCenter={departmentCenters.find((d) => d.id === form.departmentCenterId) || null}
          costCenter={costCenters.find((c) => c.id === form.costCenterId) || null}
          totalAmount={total}
          taxAmount={tax}
          lines={lines.flatMap((line) => {
            const ct = chargeTypes.find((c) => c.id === line.chargeTypeId);
            const meterMaintCt = chargeTypes.find(
              (c) => (c.code || '').trim().toUpperCase() === 'METER_MAINTENANCE',
            );
            const usageAmt = Math.round(line.quantity * line.unitPrice * 100) / 100;
            const maintFee = Math.round(Math.max(0, line.maintenanceFee || 0) * 100) / 100;
            const isMaintOnly = (ct?.code || '').trim().toUpperCase() === 'METER_MAINTENANCE';
            const defaultDept = departmentCenters.find((d) => d.id === form.departmentCenterId) || null;
            const defaultCc = costCenters.find((c) => c.id === form.costCenterId) || null;
            const entries = [];
            if (usageAmt > 0 || maintFee === 0) {
              entries.push({
                description: line.description,
                amount: usageAmt,
                lineTotal: usageAmt + usageAmt * line.taxRate,
                glAccountCode: ct?.glAccountCode ?? null,
                chargeTypeName: ct?.name ?? null,
                departmentCenter: ct?.departmentCenter || defaultDept,
                costCenter: ct?.costCenter || defaultCc,
              });
            }
            if (maintFee > 0) {
              entries.push({
                description: isMaintOnly ? line.description : `${meterMaintCt?.name || 'Meter Maintenance Fee'} (${line.description})`,
                amount: maintFee,
                lineTotal: maintFee + maintFee * line.taxRate,
                glAccountCode: (isMaintOnly ? ct?.glAccountCode : meterMaintCt?.glAccountCode) ?? ct?.glAccountCode ?? null,
                chargeTypeName: (isMaintOnly ? ct?.name : meterMaintCt?.name) ?? 'Meter Maintenance Fee',
                departmentCenter: (isMaintOnly ? ct?.departmentCenter : meterMaintCt?.departmentCenter) || ct?.departmentCenter || defaultDept,
                costCenter: (isMaintOnly ? ct?.costCenter : meterMaintCt?.costCenter) || ct?.costCenter || defaultCc,
              });
            }
            return entries;
          })}
        />
      )}
    </div>
  );
}
