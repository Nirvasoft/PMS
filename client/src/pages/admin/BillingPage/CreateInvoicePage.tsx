import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query';
import {
  useGetChargeTypesQuery,
  useGetChargeCategoriesQuery,
  useCreateInvoiceMutation,
  useGetCurrencyRatesQuery,
  INVOICE_BILL_TYPE_OPTIONS,
  type InvoiceBillType,
} from '../../../store/api/billingApi';
import { useGetDepartmentCentersQuery, useGetCostCentersQuery, useGetGlAccountsQuery, type GlAccount } from '../../../store/api/glApi';
import { useGetPropertiesQuery, useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useGetTenantsQuery } from '../../../store/api/tenantsApi';
import { useGetLeasesQuery } from '../../../store/api/leasesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import { ArrowLeft, Plus, Trash2, FileText, Receipt, ClipboardList, Building2, Send, Table2 } from 'lucide-react';
import { InvoiceRecapModal } from './components/InvoiceRecapModal';
import { useAlertDialog } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import ComboBox from '../../../components/ComboBox';
import { ChargeTypeBrowser } from '../../../components/common/ChargeTypeBrowser';
import toast from 'react-hot-toast';
import './BillingPage.css';

interface LineItem {
  chargeTypeId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
}

import { formatCurrency as formatCurrencyHelper } from '../../../utils/formatCurrency';

const formatCurrency = (amount: number, currency = 'USD') =>
  formatCurrencyHelper(amount, currency, 'code');

const formatRate = (rate: string | number) => {
  const n = Number(rate);
  if (isNaN(n)) return String(rate);
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
};

export default function CreateInvoicePage() {
  const navigate = useNavigate();
  const { data: propertiesData } = useGetPropertiesQuery({ page: 1, limit: 100 });
  const { data: scopeData } = useGetMyPropertyScopeQuery();
  const [createInvoice, { isLoading }] = useCreateInvoiceMutation();
  const alertDialog = useAlertDialog();

  const properties = propertiesData?.data || [];
  const scopeProperties = scopeData?.data || [];

  const activeProperty = useSelectedPropertyFilter();
  const effectivePropertyId = activeProperty || properties[0]?.id || scopeProperties[0]?.id || '';

  const [form, setForm] = useState({
    propertyId: '', tenantId: '', unitId: '', leaseId: '',
    departmentCenterId: '', costCenterId: '',
    billType: '' as InvoiceBillType | '',
    invoiceDate: new Date().toISOString().split('T')[0],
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
  const { data: glAccounts = [] } = useGetGlAccountsQuery(
    resolvedPropertyId ? { propertyId: resolvedPropertyId } : {},
    { skip: !isAccountingIntegrationActive },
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

  const glAccountByCode = useMemo(() => {
    const map = new Map<string, GlAccount>();
    glAccounts.forEach((a) => map.set(a.code, a));
    return map;
  }, [glAccounts]);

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
    if (effectivePropertyId && form.propertyId !== effectivePropertyId) {
      setForm((f) => ({ ...f, propertyId: effectivePropertyId, tenantId: '', unitId: '', leaseId: '' }));
    } else if (!effectivePropertyId && form.propertyId) {
      setForm((f) => ({ ...f, propertyId: '', tenantId: '', unitId: '', leaseId: '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectivePropertyId]);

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
    { chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0 },
  ]);

  // Clear any line's fields if its chargeTypeId is no longer valid for the selected Department / Cost Center / Invoice Type
  useEffect(() => {
    const validIds = new Set(filteredChargeTypes.map((ct) => ct.id));
    setLines((prev) => {
      const needsUpdate = prev.some((l) => l.chargeTypeId && !validIds.has(l.chargeTypeId));
      if (!needsUpdate) return prev;
      return prev.map((l) =>
        l.chargeTypeId && !validIds.has(l.chargeTypeId)
          ? { ...l, chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0 }
          : l
      );
    });
  }, [filteredChargeTypes]);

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
          ? { chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0 }
          : l,
      ),
    );
  };

  // When selectedLease changes (tenant/unit chosen), auto-fill Qty with Lease Term and unitPrice with rent
  const prevSelectedLeaseIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedLease) {
      prevSelectedLeaseIdRef.current = null;
      return;
    }
    if (prevSelectedLeaseIdRef.current === selectedLease.id) return;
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

  const addLine = () => setLines([
    ...lines,
    { chargeTypeId: '', description: '', quantity: selectedLease?.leaseTermMonths || 1, unitPrice: 0, taxRate: 0 },
  ]);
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
  const subtotal = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  const tax = lines.reduce((s, l) => s + l.quantity * l.unitPrice * l.taxRate, 0);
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
      const result = await createInvoice({
        ...form,
        propertyId: resolvedPropertyId,
        unitId: form.unitId || undefined,
        departmentCenterId: form.departmentCenterId || undefined,
        costCenterId: form.costCenterId || undefined,
        billType: form.billType || undefined,
        secondRef: form.secondRef.trim() || undefined,
        leaseId: selectedLease?.id || form.leaseId || undefined,
        currency: effectiveCurrency,
        currencyRate: effectiveRate,
        lines: lines.map(l => ({
          chargeTypeId: l.chargeTypeId,
          description: l.description,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          taxRate: l.taxRate,
        })),
      }).unwrap();
      navigate(`/admin/billing/invoices/${result.data.id}`);
    } catch (err: any) {
      alertDialog(err?.data?.errors?.[0]?.message || 'Failed to create invoice');
    }
  };


  return (
    <div className="billing-page">
      <button className="inv-back-btn" onClick={() => navigate('/admin/billing/invoices')}>
        <ArrowLeft size={14} /> Back to Invoices
      </button>

      <div className="page-header" style={{ marginBottom: 28, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="page-title-row">
          <div className="page-icon-lg" style={{ background: 'rgba(16, 185, 129, 0.15)', color: 'var(--accent)', borderRadius: 12 }}>
            <Receipt size={22} />
          </div>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Create Invoice</h1>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>Create a manual ad-hoc invoice for a tenant</p>
          </div>
        </div>
        {isAccountingIntegrationActive && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowRecapModal(true)}
            style={{ display: 'flex', alignItems: 'center', gap: 6 }}
          >
            <Table2 size={14} /> Recap
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate>
        {/* ── Section 1: Invoice Details ── */}
        <div className="inv-form-section">
          <div className="inv-form-section-header">
            <div className="section-icon" style={{ background: 'rgba(99,102,241,0.12)', color: '#818cf8' }}>
              <Building2 size={16} />
            </div>
            <div>
              <h3>Invoice Details</h3>
              <p>Select the tenant and billing dates</p>
            </div>
          </div>

          <div className="inv-form-grid">
            <div className={`inv-field ${isTenantMissing ? 'inv-field-error' : ''}`}>
              <label>Tenant <span className="req">*</span></label>
              <ComboBox
                id="invoice-tenant"
                value={form.tenantId}
                disabled={!resolvedPropertyId}
                placeholder={!resolvedPropertyId ? 'Select property first' : 'Select tenant'}
                emptyText="No tenants found for this property"
                options={tenants
                  .map((t: any) => {
                    const topLine = (t.lastName || t.companyName || t.displayName || t.firstName || '').trim();
                    const firstName = (t.firstName || '').trim();
                    return {
                      id: t.id,
                      label: topLine,
                      sublabel: firstName && firstName !== topLine ? firstName : undefined,
                    };
                  })
                  .filter(t => t.label !== '')}
                onChange={val => setForm({ ...form, tenantId: val })}
              />
              {isTenantMissing && <span className="inv-error-text">Tenant is required</span>}
            </div>
            <div className="inv-field">
              <label>Currency</label>
              <input
                type="text"
                readOnly
                disabled
                value={form.tenantId ? (tenantCurrency || 'Not set') : ''}
                placeholder={form.tenantId ? 'Not set' : 'Select tenant first'}
                style={{
                  background: 'var(--bg-tertiary)',
                  color: form.tenantId && tenantCurrency ? 'var(--text-primary)' : 'var(--text-muted)',
                  cursor: 'not-allowed',
                  fontWeight: form.tenantId && tenantCurrency ? 600 : 400,
                }}
              />
            </div>
            <div className="inv-field">
              <label>Rate</label>
              <input
                type="text"
                readOnly
                disabled
                value={
                  form.tenantId
                    ? (effectiveRate != null
                        ? formatRate(effectiveRate)
                        : (isRatesLoading ? 'Loading…' : (tenantCurrency ? '—' : '—')))
                    : ''
                }
                placeholder={form.tenantId ? (isRatesLoading ? 'Loading…' : '—') : 'Select tenant first'}
                title={rateHint || undefined}
                style={{
                  background: 'var(--bg-tertiary)',
                  color: form.tenantId && effectiveRate != null ? 'var(--text-primary)' : 'var(--text-muted)',
                  cursor: 'not-allowed',
                  fontWeight: form.tenantId && effectiveRate != null ? 600 : 400,
                }}
              />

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
              {selectedLease && (
                <span className="field-hint" style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 4, display: 'block' }}>
                  Lease {selectedLease.leaseNumber} · Term: {selectedLease.leaseTermMonths} {selectedLease.leaseTermMonths === 1 ? 'month' : 'months'}
                </span>
              )}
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
              <label>Second Ref. <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>(optional)</span></label>
              <input
                type="text"
                maxLength={100}
                placeholder="Optional second reference…"
                value={form.secondRef}
                onChange={e => setForm({ ...form, secondRef: e.target.value })}
              />
            </div>
            {isAccountingIntegrationActive && (
              <>
                <div className={`inv-field ${isDeptMissing ? 'inv-field-error' : ''}`}>
                  <label>Department <span className="req">*</span></label>
                  <select
                    className={isDeptMissing ? 'inv-input-error' : ''}
                    value={form.departmentCenterId}
                    onChange={e => setForm({ ...form, departmentCenterId: e.target.value, costCenterId: '' })}
                  >
                    <option value="">— Select —</option>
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
                    <option value="">— Select —</option>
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
              </>
            )}
          </div>

          <div className="inv-form-grid cols-1" style={{ marginTop: 16 }}>
            <div className="inv-field">
              <label>Notes</label>
              <textarea rows={2} placeholder="Optional notes for this invoice…" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>
        </div>

        {/* ── Section 2: Line Items ── */}
        <div className="inv-form-section">
          <div className="inv-form-section-header" style={{ justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className="section-icon" style={{ background: 'rgba(16,185,129,0.12)', color: '#34d399' }}>
                <ClipboardList size={16} />
              </div>
              <div>
                <h3>Line Items</h3>
                <p>Add charges to this invoice</p>
              </div>
            </div>
            <button type="button" className="add-line-btn" onClick={addLine}>
              <Plus size={13} /> Add Line
            </button>
          </div>

          <table className="inv-lines-table">
            <thead>
              <tr>
                <th style={{ width: '18%' }}>Charge Type</th>
                <th style={{ width: '28%' }}>Description</th>
                <th style={{ width: '10%', textAlign: 'right' }}>
                  Qty{selectedLease?.leaseTermMonths ? ` (${selectedLease.leaseTermMonths}m)` : ''}
                </th>
                <th style={{ width: '15%', textAlign: 'right' }}>Unit Price</th>
                <th style={{ width: '10%', textAlign: 'right' }}>Tax %</th>
                <th style={{ width: '14%', textAlign: 'right' }}>
                  Total{form.tenantId && tenantCurrency ? ` (${tenantCurrency})` : ''}
                </th>
                <th style={{ width: '5%' }}></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, idx) => {
                const lineAmt = line.quantity * line.unitPrice;
                const lineTax = lineAmt * line.taxRate;
                const lineTotal = lineAmt + lineTax;
                const lineChargeTypeMissing = hasAttemptedSubmit && !line.chargeTypeId;
                const lineDescMissing = hasAttemptedSubmit && !line.description.trim();
                return (
                  <tr key={idx}>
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
                      <input type="number" className="line-input" min={0} step={1} value={line.quantity} onChange={e => updateLine(idx, 'quantity', Number(e.target.value))} />
                    </td>
                    <td>
                      <input type="number" className="line-input" min={0} step={0.01} value={line.unitPrice} onChange={e => updateLine(idx, 'unitPrice', Number(e.target.value))} />
                    </td>
                    <td>
                      <input type="number" className="line-input" min={0} max={100} step={0.1} value={Math.round(line.taxRate * 10000) / 100}
                        onChange={e => updateLine(idx, 'taxRate', Number(e.target.value) / 100)} />
                    </td>
                    <td>
                      <div className="line-total">{formatCurrency(lineTotal, effectiveCurrency)}</div>
                    </td>
                    <td>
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

        {/* ── Footer: Totals + Submit ── */}
        <div className="inv-form-footer">
          <div className="inv-totals-card">
            <div className="inv-totals-row">
              <span className="t-label">Subtotal</span>
              <span className="t-value">{formatCurrency(subtotal, effectiveCurrency)}</span>
            </div>
            <div className="inv-totals-row">
              <span className="t-label">Tax</span>
              <span className="t-value">{formatCurrency(tax, effectiveCurrency)}</span>
            </div>
            <div className="inv-totals-row total-grand">
              <span className="t-label">Total</span>
              <span className="t-value">{formatCurrency(total, effectiveCurrency)}</span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {isAccountingIntegrationActive && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowRecapModal(true)}
                style={{ display: 'flex', alignItems: 'center', gap: 6, height: 42, padding: '0 18px' }}
              >
                <Table2 size={15} /> Recap
              </button>
            )}
            <PermissionGuard permission="billing-invoices.write">
            <button type="submit" className="inv-submit-btn" disabled={isLoading}>
              <Send size={16} />
              {isLoading ? 'Creating…' : 'Create Invoice'}
            </button>
            </PermissionGuard>
          </div>
        </div>
      </form>

      {isAccountingIntegrationActive && (
        <InvoiceRecapModal
          open={showRecapModal}
          onClose={() => setShowRecapModal(false)}
          propertyId={resolvedPropertyId || undefined}
          invoiceNumber={null}
          currency={effectiveCurrency}
          currencyRate={effectiveRate}
          tenantGlAccountCode={selectedTenant?.glAccountCode}
          departmentCenter={departmentCenters.find((d) => d.id === form.departmentCenterId) || null}
          costCenter={costCenters.find((c) => c.id === form.costCenterId) || null}
          totalAmount={total}
          taxAmount={tax}
          lines={lines.map((line) => {
            const ct = chargeTypes.find((c) => c.id === line.chargeTypeId);
            const lineAmt = line.quantity * line.unitPrice;
            const lineTax = lineAmt * line.taxRate;
            return {
              description: line.description,
              amount: lineAmt,
              lineTotal: lineAmt + lineTax,
              glAccountCode: ct?.glAccountCode ?? null,
              chargeTypeName: ct?.name ?? null,
              departmentCenter: ct?.departmentCenter || departmentCenters.find((d) => d.id === form.departmentCenterId) || null,
              costCenter: ct?.costCenter || costCenters.find((c) => c.id === form.costCenterId) || null,
            };
          })}
        />
      )}
    </div>
  );
}
