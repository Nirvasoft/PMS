import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { skipToken } from '@reduxjs/toolkit/query/react';
import {
  useGetPaymentVouchersQuery, useCreatePaymentVoucherMutation, useUpdatePaymentVoucherMutation, useMarkVoucherPaidMutation,
  useGetApInvoicesQuery,
} from '../../../store/api/apApi';
import { useGetChargeTypesQuery } from '../../../store/api/billingApi';
import { useGetPaymentMethodsQuery } from '../../../store/api/glApi';
import { useGetMyPropertyScopeQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { useV6IntegrationStatus } from '../../../hooks/useV6IntegrationStatus';
import {
  CreditCard, Plus, X, DollarSign, FileText, Trash2,
  ChevronLeft, ChevronRight, Banknote, Pencil,
} from 'lucide-react';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import { ChargeTypeBrowser } from '../../../components/common/ChargeTypeBrowser';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { SortHeaderButton, cycleSortState, getAriaSort, type SortState } from '../../../components/common/SortHeaderButton';
import { useTableSettings, TableSettingsButton, type TableColumnDef } from '../../../components/common/TableSettings';
import { CURRENCIES } from '../../../constants/currencies';
import './APPage.css';

type VoucherColKey = 'voucherNumber' | 'voucherDate' | 'vendorName' | 'paymentMethod' | 'totalAmount' | 'allocations' | 'status' | 'paidAt';
const VOUCHER_COLUMNS: TableColumnDef[] = [
  { key: 'voucherNumber', label: 'Voucher No.', required: true },
  { key: 'voucherDate', label: 'Date' },
  { key: 'vendorName', label: 'Vendor' },
  { key: 'paymentMethod', label: 'Method' },
  { key: 'totalAmount', label: 'Amount' },
  { key: 'allocations', label: 'AP Invoices' },
  { key: 'status', label: 'Status' },
  { key: 'paidAt', label: 'Paid At' },
];

import { formatCompactAmount as fmt } from '../../../utils/formatCurrency';

interface LineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  chargeTypeId?: string;
  glAccountCode?: string;
}

const VOUCHER_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'pending', label: 'Pending' },
      { value: 'approved', label: 'Approved' },
      { value: 'paid', label: 'Paid' },
      { value: 'cancelled', label: 'Cancelled' },
    ],
  },
];

export default function PaymentVouchersPage() {
  const navigate = useNavigate();
  const tableSettings = useTableSettings('ap.vouchers', VOUCHER_COLUMNS);
  const [search, setSearch] = useState('');
  const [sortState, setSortState] = useState<SortState<VoucherColKey> | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const limit = 25;
  const [showCreate, setShowCreate] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<any | null>(null);
  const [viewingVoucher, setViewingVoucher] = useState<any | null>(null);
  const [hasAttemptedCreate, setHasAttemptedCreate] = useState(false);
  const [isCash, setIsCash] = useState(false);
  const [payId, setPayId] = useState<string | null>(null);
  const [payRef, setPayRef] = useState('');
  const [hasAttemptedPay, setHasAttemptedPay] = useState(false);

  // Active property from the sidebar — follows the same pattern as Parking Overview.
  const selectedProperty = useSelectedPropertyFilter();
  const { isV6PushActive: isV6Active, isAccountingIntegrationActive } = useV6IntegrationStatus(selectedProperty || undefined);
  const effectiveIsCash = !isV6Active ? true : isCash;
  const { data: propertiesData } = useGetMyPropertyScopeQuery();
  const properties = propertiesData?.data || [];
  const selectedPropertyName = properties.find((p) => p.id === selectedProperty)?.name || '';

  // Reset page and modal whenever the active property changes.
  useEffect(() => {
    setPage(1);
    setShowCreate(false);
    setEditingVoucher(null);
    setViewingVoucher(null);
    setHasAttemptedCreate(false);
    setIsCash(!isV6Active);
    setAllocations([]);
    setLines([{ chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0, glAccountCode: '' }]);
  }, [selectedProperty, isV6Active]);

  const { data: vouchersData, isLoading } = useGetPaymentVouchersQuery(
    selectedProperty
      ? {
          status: statusFilter || undefined,
          propertyId: selectedProperty,
          page: String(page),
          limit: String(limit),
        }
      : skipToken,
  );
  const { data: approvedInvoices } = useGetApInvoicesQuery(
    selectedProperty && isV6Active
      ? {
          status: 'approved',
          propertyId: selectedProperty,
          limit: '100',
        }
      : skipToken,
  );
  const { data: chargeTypesData } = useGetChargeTypesQuery(
    selectedProperty ? { propertyId: selectedProperty } : undefined,
  );
  const chargeTypes = useMemo(
    () => (chargeTypesData?.data || []).filter((ct) => ct.isActive !== false),
    [chargeTypesData],
  );
  const { data: paymentMethods = [] } = useGetPaymentMethodsQuery(
    selectedProperty ? { propertyId: selectedProperty } : skipToken,
  );
  const activePaymentMethods = useMemo(
    () => paymentMethods.filter((pm) => pm.isActive),
    [paymentMethods]
  );
  const paymentMethodMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const pm of paymentMethods) {
      map.set(pm.code.toLowerCase(), pm.name);
    }
    return map;
  }, [paymentMethods]);
  const formatPaymentMethod = (code: string) =>
    paymentMethodMap.get((code || '').toLowerCase()) || (code || '').replace(/_/g, ' ');
  const defaultPaymentMethodCode = useMemo(
    () =>
      activePaymentMethods.find((pm) => pm.code.toUpperCase() === 'BANK_TRANSFER')?.code ||
      activePaymentMethods[0]?.code ||
      '',
    [activePaymentMethods]
  );

  const [createPaymentVoucher, { isLoading: creating }] = useCreatePaymentVoucherMutation();
  const [updatePaymentVoucher, { isLoading: updating }] = useUpdatePaymentVoucherMutation();
  const [markVoucherPaid, { isLoading: marking }] = useMarkVoucherPaidMutation();
  const savingVoucher = creating || updating;

  const vouchers = vouchersData?.data || [];
  const meta = vouchersData?.meta;
  const availableInvoices = (approvedInvoices?.data || []).map((inv: any) => ({
    ...inv,
    outstanding: Number(inv.totalAmount) - Number(inv.paidAmount),
  })).filter((inv: any) => inv.outstanding > 0);

  // Create/Edit form
  const [form, setForm] = useState({
    voucherDate: format(new Date(), 'yyyy-MM-dd'),
    paymentMethod: '' as string,
    vendorName: '', vendorBankName: '', vendorBankAcc: '',
    amount: '',
    currency: 'USD', notes: '',
  });
  const [allocations, setAllocations] = useState<Array<{ apInvoiceId: string; amount: number }>>([]);
  const [lines, setLines] = useState<LineItem[]>([
    { chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0, glAccountCode: '' },
  ]);

  useEffect(() => {
    if (activePaymentMethods.length > 0 && (!form.paymentMethod || !activePaymentMethods.some((pm) => pm.code === form.paymentMethod))) {
      setForm((f) => ({ ...f, paymentMethod: defaultPaymentMethodCode }));
    } else if (activePaymentMethods.length === 0 && form.paymentMethod) {
      setForm((f) => ({ ...f, paymentMethod: '' }));
    }
  }, [activePaymentMethods, defaultPaymentMethodCode, form.paymentMethod]);

  const lineSubtotal = lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  const lineTax = lines.reduce((s, l) => s + l.quantity * l.unitPrice * l.taxRate, 0);
  const lineTotal = Math.round((lineSubtotal + lineTax) * 100) / 100;

  const totalAllocated = allocations.reduce((s, a) => s + a.amount, 0);
  const effectiveAmount = effectiveIsCash ? lineTotal : (parseFloat(form.amount) || totalAllocated);

  const addLine = () => setLines(prev => [
    ...prev,
    { chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0, glAccountCode: '' },
  ]);
  const removeLine = (idx: number) => setLines(prev => prev.filter((_, i) => i !== idx));
  const updateLine = (idx: number, field: keyof LineItem, value: string | number) => {
    setLines(prev => prev.map((l, i) => {
      if (i !== idx) return l;
      const next: LineItem = { ...l, [field]: value };
      if (field === 'chargeTypeId') {
        const ct = chargeTypes.find(c => c.id === value);
        if (ct) {
          const prevCt = chargeTypes.find(c => c.id === l.chargeTypeId);
          if (!l.description.trim() || (prevCt && l.description === prevCt.name)) {
            next.description = ct.name;
          }
          next.taxRate = ct.isTaxable ? (Number(ct.taxRate) || 0) : l.taxRate;
          next.glAccountCode = ct.glAccountCode || '';
        } else {
          next.glAccountCode = '';
        }
      }
      return next;
    }));
  };

  const addAllocation = (invId: string) => {
    if (effectiveIsCash || !isV6Active) return;
    const inv = availableInvoices.find((i: any) => i.id === invId);
    if (!inv || allocations.find(a => a.apInvoiceId === invId)) return;
    const nextAllocations = [...allocations, { apInvoiceId: invId, amount: inv.outstanding }];
    const nextSum = Math.round(nextAllocations.reduce((s, a) => s + a.amount, 0) * 100) / 100;
    setAllocations(nextAllocations);
    setForm(f => ({
      ...f,
      vendorName: f.vendorName || inv.vendorName,
      currency: f.vendorName ? f.currency : inv.currency,
      amount: String(nextSum),
    }));
  };

  const removeAllocation = (idx: number) => {
    const nextAllocations = allocations.filter((_, i) => i !== idx);
    const nextSum = Math.round(nextAllocations.reduce((s, a) => s + a.amount, 0) * 100) / 100;
    setAllocations(nextAllocations);
    setForm(f => ({ ...f, amount: nextSum > 0 ? String(nextSum) : '' }));
  };

  const handleOpenEdit = (pv: any) => {
    const pvIsCash = !isV6Active ? true : Boolean(pv.isCash ?? (pv.allocations?.length === 0 && !pv.vendorName));
    setEditingVoucher(pv);
    setHasAttemptedCreate(false);
    setIsCash(pvIsCash);
    setForm({
      voucherDate: pv.voucherDate ? format(new Date(pv.voucherDate), 'yyyy-MM-dd') : format(new Date(), 'yyyy-MM-dd'),
      paymentMethod: pv.paymentMethod || defaultPaymentMethodCode,
      vendorName: pv.vendorName || '',
      vendorBankName: pv.vendorBankName || '',
      vendorBankAcc: pv.vendorBankAcc || '',
      amount: pv.totalAmount ? String(Number(pv.totalAmount)) : '',
      currency: pv.currency || 'USD',
      notes: pv.notes || '',
    });
    if (pvIsCash) {
      if (Array.isArray(pv.lines) && pv.lines.length > 0) {
        setLines(
          pv.lines.map((l: any) => ({
            chargeTypeId: l.chargeTypeId || '',
            description: l.description || '',
            quantity: Number(l.quantity) || 1,
            unitPrice: Number(l.unitPrice) || 0,
            taxRate: Number(l.taxRate) || 0,
            glAccountCode: l.glAccountCode || '',
          })),
        );
      } else {
        setLines([
          {
            chargeTypeId: '',
            description: pv.notes || pv.voucherNumber || 'Cash payment',
            quantity: 1,
            unitPrice: Number(pv.totalAmount) || 0,
            taxRate: 0,
            glAccountCode: '',
          },
        ]);
      }
      setAllocations([]);
    } else {
      setAllocations(
        (pv.allocations || []).map((a: any) => ({
          apInvoiceId: a.apInvoice?.id || a.apInvoiceId,
          amount: Number(a.amount) || 0,
        })),
      );
      setLines([{ chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0, glAccountCode: '' }]);
    }
    setShowCreate(true);
  };

  const handleCreate = async () => {
    setHasAttemptedCreate(true);
    if (!selectedProperty) return toast.error('Please select a property from the sidebar first');
    if (effectiveIsCash) {
      if (lines.some(l => (isAccountingIntegrationActive && !l.chargeTypeId) || !l.description.trim() || !(l.unitPrice > 0))) {
        return toast.error(
          isAccountingIntegrationActive
            ? 'All line items must have a charge type, description, and positive unit price'
            : 'All line items must have description and positive unit price',
        );
      }
    }
    if (!form.voucherDate || !form.paymentMethod || (!effectiveIsCash && !form.vendorName.trim()) || effectiveAmount <= 0) {
      return toast.error('Please fill in all required fields');
    }
    if (isAccountingIntegrationActive) {
      const selectedPm = activePaymentMethods.find((pm) => pm.code === form.paymentMethod);
      if (!selectedPm?.glAccountCode?.trim() || !selectedPm?.departmentCenterId || !selectedPm?.costCenterId) {
        return toast.error('Selected payment method must have GL Account, Department, and Cost Center configured');
      }
      if (effectiveIsCash) {
        const missingAcctCt = lines
          .map((l) => chargeTypes.find((ct) => ct.id === l.chargeTypeId))
          .find((ct) => !ct?.glAccountCode?.trim() || !ct?.departmentCenterId || !ct?.costCenterId);
        if (missingAcctCt) {
          return toast.error(`Charge "${missingAcctCt.name}" must have GL Account, Department, and Cost Center configured`);
        }
      }
    }
    if (!effectiveIsCash && allocations.length === 0) return toast.error('At least one AP invoice allocation is required');
    try {
      const cleanedLines = lines.map((l) => ({
        description: l.description.trim(),
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        taxRate: l.taxRate,
        ...(l.chargeTypeId ? { chargeTypeId: l.chargeTypeId } : {}),
        ...(l.glAccountCode ? { glAccountCode: l.glAccountCode } : {}),
      }));
      const payload = {
        ...form,
        propertyId: selectedProperty,
        isCash: effectiveIsCash,
        amount: effectiveAmount,
        vendorName: effectiveIsCash ? '' : form.vendorName.trim(),
        allocations: effectiveIsCash ? [] : allocations,
        lines: effectiveIsCash ? cleanedLines : [],
      };
      if (editingVoucher) {
        await updatePaymentVoucher({ id: editingVoucher.id, body: payload }).unwrap();
        toast.success('Payment Voucher updated');
      } else {
        await createPaymentVoucher(payload).unwrap();
        toast.success('Payment Voucher created');
      }
      setShowCreate(false);
      setEditingVoucher(null);
      setHasAttemptedCreate(false);
      setIsCash(!isV6Active);
      setForm({ voucherDate: format(new Date(), 'yyyy-MM-dd'), paymentMethod: defaultPaymentMethodCode, vendorName: '', vendorBankName: '', vendorBankAcc: '', amount: '', currency: 'USD', notes: '' });
      setAllocations([]);
      setLines([{ chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0, glAccountCode: '' }]);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: { message?: string }; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.error?.message || _errObj.data?.message || (editingVoucher ? 'Failed to update payment voucher' : 'Failed to create payment voucher'));
    }
  };

  const handleMarkPaid = async () => {
    setHasAttemptedPay(true);
    if (!payId || !payRef.trim()) {
      toast.error('Payment reference is required');
      return;
    }
    try {
      await markVoucherPaid({ id: payId, paymentReference: payRef }).unwrap();
      toast.success('Voucher marked as paid');
      setPayId(null);
      setPayRef('');
      setHasAttemptedPay(false);
    } catch { toast.error('Failed to mark paid'); }
  };

  return (
    <div className="ap-page">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <CreditCard size={22} />
          </div>
          <div>
            <h1>Payment Vouchers</h1>
            <p>{meta?.total ?? vouchers.length} total</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission={['ap-vouchers.create', 'ap-vouchers.write']}>
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => {
                const propertyCurrency = properties.find((p) => p.id === selectedProperty)?.currency;
                setEditingVoucher(null);
                setForm({
                  voucherDate: format(new Date(), 'yyyy-MM-dd'),
                  paymentMethod: defaultPaymentMethodCode,
                  vendorName: '',
                  vendorBankName: '',
                  vendorBankAcc: '',
                  amount: '',
                  currency: propertyCurrency || 'USD',
                  notes: '',
                });
                setIsCash(!isV6Active);
                setAllocations([]);
                setLines([{ chargeTypeId: '', description: '', quantity: 1, unitPrice: 0, taxRate: 0, glAccountCode: '' }]);
                setHasAttemptedCreate(false);
                setShowCreate(true);
              }}
              disabled={!selectedProperty}
              title={!selectedProperty ? 'Select a property from the sidebar first' : undefined}
            >
              New
            </button>
          </PermissionGuard>
          <TableSettingsButton settings={tableSettings} />
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Filter */}
      <div className="ap-filters">
        <SearchInput value={search} onChange={setSearch} />
        <AddFilterBar
          fields={VOUCHER_FILTER_FIELDS}
          values={{ status: statusFilter }}
          onChange={(key, value) => {
            if (key === 'status') { setStatusFilter(value); setPage(1); }
          }}
          onClearAll={() => {
            setStatusFilter('');
            setPage(1);
          }}
        />
      </div>

      {/* Table */}
      <div className="ap-table-wrap">
        <TableScrollWrapper>
          {(() => {
            const visibleCols = (tableSettings.visibleKeys as VoucherColKey[]).filter(
              (k) => isV6Active || (k !== 'vendorName' && k !== 'allocations'),
            );
            const q = search.trim().toLowerCase();
            const list = q
              ? vouchers.filter((pv: any) =>
                  (pv.voucherNumber || '').toLowerCase().includes(q) ||
                  (pv.vendorName || '').toLowerCase().includes(q) ||
                  formatPaymentMethod(pv.paymentMethod).toLowerCase().includes(q))
              : vouchers;
            const sortedVouchers = !sortState ? list : [...list].sort((a: any, b: any) => {
              const mult = sortState.order === 'asc' ? 1 : -1;
              switch (sortState.field) {
                case 'voucherNumber': return (a.voucherNumber || '').localeCompare(b.voucherNumber || '', undefined, { sensitivity: 'base' }) * mult;
                case 'voucherDate': return (new Date(a.voucherDate).getTime() - new Date(b.voucherDate).getTime()) * mult;
                case 'vendorName': return (a.vendorName || '').localeCompare(b.vendorName || '', undefined, { sensitivity: 'base' }) * mult;
                case 'paymentMethod': return formatPaymentMethod(a.paymentMethod).localeCompare(formatPaymentMethod(b.paymentMethod), undefined, { sensitivity: 'base' }) * mult;
                case 'totalAmount': return (Number(a.totalAmount) - Number(b.totalAmount)) * mult;
                case 'status': return (a.status || '').localeCompare(b.status || '', undefined, { sensitivity: 'base' }) * mult;
                case 'paidAt': return ((a.paidAt ? new Date(a.paidAt).getTime() : 0) - (b.paidAt ? new Date(b.paidAt).getTime() : 0)) * mult;
                default: return 0;
              }
            });
            return (
          <table className="ap-table">
            <thead>
              <tr>
                {visibleCols.map((colKey) => {
                  const colOrder = sortState?.field === colKey ? sortState.order : null;
                  switch (colKey) {
                    case 'voucherNumber':
                      return <th key="voucherNumber" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Voucher No." order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'voucherNumber'))} /></th>;
                    case 'voucherDate':
                      return <th key="voucherDate" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Date" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'voucherDate'))} kind="date" /></th>;
                    case 'vendorName':
                      return <th key="vendorName" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Vendor" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'vendorName'))} /></th>;
                    case 'paymentMethod':
                      return <th key="paymentMethod" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Method" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'paymentMethod'))} /></th>;
                    case 'totalAmount':
                      return <th key="totalAmount" className="text-right" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Amount" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'totalAmount'))} kind="number" align="right" /></th>;
                    case 'allocations':
                      return <th key="allocations">AP Invoices</th>;
                    case 'status':
                      return <th key="status" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Status" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'status'))} /></th>;
                    case 'paidAt':
                      return <th key="paidAt" aria-sort={getAriaSort(colOrder)}><SortHeaderButton label="Paid At" order={colOrder} onClick={() => setSortState((p) => cycleSortState(p, 'paidAt'))} kind="date" /></th>;
                    default:
                      return null;
                  }
                })}
                <th />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeletonRows columns={visibleCols.length + 1} />
              ) : sortedVouchers.length === 0 ? (
                <tr><td colSpan={visibleCols.length + 1}><div className="ap-empty"><CreditCard size={40} /><p>No payment vouchers found</p></div></td></tr>
              ) : sortedVouchers.map((pv: any) => (
                <tr key={pv.id}>
                  {visibleCols.map((colKey) => {
                    switch (colKey) {
                      case 'voucherNumber':
                        return (
                          <td key="voucherNumber">
                            <span
                              className="user-name-link"
                              onClick={() => setViewingVoucher(pv)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setViewingVoucher(pv);
                                }
                              }}
                            >
                              {pv.voucherNumber}
                            </span>
                          </td>
                        );
                      case 'voucherDate':
                        return <td key="voucherDate">{format(new Date(pv.voucherDate), 'dd MMM yyyy')}</td>;
                      case 'vendorName':
                        return <td key="vendorName">{pv.vendorName || '—'}</td>;
                      case 'paymentMethod':
                        return <td key="paymentMethod" style={{ textTransform: 'capitalize' }}>{formatPaymentMethod(pv.paymentMethod)}</td>;
                      case 'totalAmount':
                        return <td key="totalAmount" className="amount-neutral text-right">{fmt(pv.totalAmount)}</td>;
                      case 'allocations':
                        return <td key="allocations">{pv.allocations.map((a: any) => a.apInvoice.apInvoiceNumber).join(', ') || '—'}</td>;
                      case 'status':
                        return <td key="status"><span className={`ap-status ${pv.status}`}>{pv.status}</span></td>;
                      case 'paidAt':
                        return <td key="paidAt">{pv.paidAt ? format(new Date(pv.paidAt), 'dd MMM yyyy') : '—'}</td>;
                      default:
                        return null;
                    }
                  })}
                  <td>
                    {pv.status === 'pending' && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
                        <PermissionGuard permission={['ap-vouchers.update', 'ap-vouchers.write']}>
                          <button
                            className="btn-icon"
                            onClick={() => handleOpenEdit(pv)}
                            title="Edit"
                          >
                            <Pencil size={14} />
                          </button>
                        </PermissionGuard>
                        <PermissionGuard permission={['ap-vouchers.update', 'ap-vouchers.write']}>
                          <button className="ap-btn sm success" onClick={() => { setHasAttemptedPay(false); setPayRef(''); setPayId(pv.id); }}>
                            <Banknote size={14} /> Pay
                          </button>
                        </PermissionGuard>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
            );
          })()}
        </TableScrollWrapper>
        {meta && (meta.total ?? 0) > 25 && (
          <div className="ap-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, (meta.total ?? 0))} of {(meta.total ?? 0)}</span>
            </div>
            <div className="page-btns">
              <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} title="Previous Page">
                <ChevronLeft size={16} />
              </button>
              <span className="page-num-display">Page {page} of {meta.totalPages || 1}</span>
              <button disabled={page >= (meta.totalPages || 1)} onClick={() => setPage(p => p + 1)} title="Next Page">
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Payment Voucher Detail View Modal */}
      {viewingVoucher && (() => {
        const pv = vouchers.find((v: any) => v.id === viewingVoucher.id) || viewingVoucher;
        const pvLines: any[] = Array.isArray(pv.lines) ? pv.lines : [];
        const pvAllocations: any[] = Array.isArray(pv.allocations) ? pv.allocations : [];
        const creatorName = pv.creator?.profile
          ? `${pv.creator.profile.firstName} ${pv.creator.profile.lastName}`.trim()
          : pv.creator?.email || '—';
        const chargeTypeNameMap = new Map<string, string>(
          chargeTypes.map((ct: any) => [ct.id, ct.name]),
        );
        const linesSubtotal = pvLines.reduce(
          (sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0),
          0,
        );
        const linesTax = pvLines.reduce(
          (sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * (Number(l.taxRate) || 0),
          0,
        );

        return (
          <div className="ap-modal-overlay" onClick={() => setViewingVoucher(null)}>
            <div className="ap-modal wide" onClick={e => e.stopPropagation()}>
              <div className="ap-modal-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <h2 style={{ margin: 0 }}>
                    <CreditCard size={18} /> {pv.voucherNumber}
                  </h2>
                  <span className={`ap-status ${pv.status}`}>{pv.status}</span>
                  {isV6Active && (
                    <span
                      className="ap-status"
                      style={{
                        background: 'rgba(59, 130, 246, 0.14)',
                        color: '#60a5fa',
                        textTransform: 'none',
                      }}
                    >
                      {pv.isCash ? 'Cash Mode' : 'AP Invoice Mode'}
                    </span>
                  )}
                </div>
                <button className="ap-btn icon-only ghost" onClick={() => setViewingVoucher(null)}>
                  <X size={18} />
                </button>
              </div>

              <div className="ap-modal-body">
                <div className="ap-detail-grid" style={{ marginBottom: '1.25rem' }}>
                  {/* Voucher Information */}
                  <div className="ap-detail-card">
                    <h3><FileText size={16} /> Voucher Information</h3>
                    <div className="field-row">
                      <span className="label">Voucher No.</span>
                      <span className="val">{pv.voucherNumber}</span>
                    </div>
                    <div className="field-row">
                      <span className="label">Voucher Date</span>
                      <span className="val">{format(new Date(pv.voucherDate), 'dd MMM yyyy')}</span>
                    </div>
                    <div className="field-row">
                      <span className="label">Payment Method</span>
                      <span className="val" style={{ textTransform: 'capitalize' }}>
                        {formatPaymentMethod(pv.paymentMethod)}
                      </span>
                    </div>
                    <div className="field-row">
                      <span className="label">Property</span>
                      <span className="val">{pv.property?.name || selectedPropertyName || '—'}</span>
                    </div>
                    {pv.bankAccount && (
                      <div className="field-row">
                        <span className="label">From Bank Account</span>
                        <span className="val">{pv.bankAccount.bankName} — {pv.bankAccount.accountNumber}</span>
                      </div>
                    )}
                    <div className="field-row">
                      <span className="label">Created By</span>
                      <span className="val">{creatorName}</span>
                    </div>
                    {pv.createdAt && (
                      <div className="field-row">
                        <span className="label">Created At</span>
                        <span className="val">{format(new Date(pv.createdAt), 'dd MMM yyyy HH:mm')}</span>
                      </div>
                    )}
                  </div>

                  {/* Payment & Vendor Details */}
                  <div className="ap-detail-card">
                    <h3><DollarSign size={16} /> Payment & Vendor Details</h3>
                    <div className="field-row">
                      <span className="label">Total Amount</span>
                      <span className="val" style={{ fontSize: '1.05rem', color: 'var(--accent, #10b981)' }}>
                        {fmt(pv.totalAmount)} {pv.currency}
                      </span>
                    </div>
                    <div className="field-row">
                      <span className="label">Currency</span>
                      <span className="val">{pv.currency}</span>
                    </div>
                    {isV6Active && (
                      <div className="field-row">
                        <span className="label">Vendor Name</span>
                        <span className="val">{pv.vendorName || '—'}</span>
                      </div>
                    )}
                    {pv.vendorBankName && (
                      <div className="field-row">
                        <span className="label">Vendor Bank Name</span>
                        <span className="val">{pv.vendorBankName}</span>
                      </div>
                    )}
                    {pv.vendorBankAcc && (
                      <div className="field-row">
                        <span className="label">Vendor Bank Account</span>
                        <span className="val">{pv.vendorBankAcc}</span>
                      </div>
                    )}
                    <div className="field-row">
                      <span className="label">Payment Reference</span>
                      <span className="val">{pv.paymentReference || '—'}</span>
                    </div>
                    <div className="field-row">
                      <span className="label">Paid At</span>
                      <span className="val">
                        {pv.paidAt ? format(new Date(pv.paidAt), 'dd MMM yyyy HH:mm') : '—'}
                      </span>
                    </div>
                  </div>

                  {pv.notes && (
                    <div className="ap-detail-card" style={{ gridColumn: '1 / -1' }}>
                      <h3><FileText size={16} /> Notes</h3>
                      <div style={{ fontSize: '0.85rem', color: 'var(--text-primary)', whiteSpace: 'pre-wrap' }}>
                        {pv.notes}
                      </div>
                    </div>
                  )}
                </div>

                {/* Cash Line Items */}
                {pvLines.length > 0 && (
                  <div className="ap-table-wrap" style={{ marginBottom: pvAllocations.length > 0 ? '1rem' : 0 }}>
                    <div style={{ padding: '0.85rem 1rem 0.5rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <FileText size={16} /> Line Items
                    </div>
                    <TableScrollWrapper>
                      <table className="ap-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            {isAccountingIntegrationActive && <th>Charge Type</th>}
                            <th>Description</th>
                            <th style={{ textAlign: 'right' }}>Qty</th>
                            <th style={{ textAlign: 'right' }}>Unit Price</th>
                            <th style={{ textAlign: 'right' }}>Tax</th>
                            <th style={{ textAlign: 'right' }}>Total ({pv.currency})</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pvLines.map((line: any, idx: number) => {
                            const qty = Number(line.quantity) || 0;
                            const unitPrice = Number(line.unitPrice) || 0;
                            const taxRate = Number(line.taxRate) || 0;
                            const rowAmt = qty * unitPrice;
                            const rowTax = rowAmt * taxRate;
                            const rowTotal = rowAmt + rowTax;
                            return (
                              <tr key={idx}>
                                <td>{idx + 1}</td>
                                {isAccountingIntegrationActive && (
                                  <td>{(line.chargeTypeId && chargeTypeNameMap.get(line.chargeTypeId)) || '—'}</td>
                                )}
                                <td>{line.description || '—'}</td>
                                <td style={{ textAlign: 'right' }}>{qty}</td>
                                <td style={{ textAlign: 'right' }}>{fmt(unitPrice)}</td>
                                <td style={{ textAlign: 'right' }}>{fmt(rowTax)}</td>
                                <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(rowTotal)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr style={{ fontWeight: 700 }}>
                            <td colSpan={isAccountingIntegrationActive ? 5 : 4} style={{ textAlign: 'right' }}>
                              Subtotal: {fmt(linesSubtotal)} | Tax: {fmt(linesTax)}
                            </td>
                            <td colSpan={2} style={{ textAlign: 'right', fontSize: '0.95rem' }}>
                              Total: {fmt(pv.totalAmount)} {pv.currency}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </TableScrollWrapper>
                  </div>
                )}

                {/* Allocated AP Invoices */}
                {pvAllocations.length > 0 && (
                  <div className="ap-table-wrap">
                    <div style={{ padding: '0.85rem 1rem 0.5rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <DollarSign size={16} /> Allocated AP Invoices
                    </div>
                    <TableScrollWrapper>
                      <table className="ap-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>AP Invoice No.</th>
                            <th>Vendor</th>
                            <th style={{ textAlign: 'right' }}>Allocated Amount ({pv.currency})</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pvAllocations.map((alloc: any, idx: number) => (
                            <tr key={alloc.id || idx}>
                              <td>{idx + 1}</td>
                              <td><strong>{alloc.apInvoice?.apInvoiceNumber || alloc.apInvoiceId}</strong></td>
                              <td>{alloc.apInvoice?.vendorName || pv.vendorName || '—'}</td>
                              <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(alloc.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr style={{ fontWeight: 700 }}>
                            <td colSpan={3} style={{ textAlign: 'right' }}>Total Allocated</td>
                            <td style={{ textAlign: 'right', fontSize: '0.95rem' }}>
                              {fmt(pv.totalAmount)} {pv.currency}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </TableScrollWrapper>
                  </div>
                )}
              </div>

              <div className="ap-modal-footer">
                <button className="ap-btn ghost" onClick={() => setViewingVoucher(null)}>
                  Close
                </button>
                {pv.status === 'pending' && (
                  <>
                    <PermissionGuard permission={['ap-vouchers.update', 'ap-vouchers.write']}>
                      <button
                        className="ap-btn ghost"
                        onClick={() => {
                          setViewingVoucher(null);
                          handleOpenEdit(pv);
                        }}
                      >
                        <Pencil size={14} /> Edit
                      </button>
                    </PermissionGuard>
                    <PermissionGuard permission={['ap-vouchers.update', 'ap-vouchers.write']}>
                      <button
                        className="ap-btn success"
                        onClick={() => {
                          setViewingVoucher(null);
                          setHasAttemptedPay(false);
                          setPayRef('');
                          setPayId(pv.id);
                        }}
                      >
                        <Banknote size={14} /> Pay
                      </button>
                    </PermissionGuard>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Mark Paid modal */}
      {payId && (
        <div className="ap-modal-overlay">
          <div className="ap-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <div className="ap-modal-header">
              <h2><Banknote size={18} /> Mark as Paid</h2>
              <button className="ap-btn icon-only ghost" onClick={() => { setPayId(null); setHasAttemptedPay(false); }}><X size={18} /></button>
            </div>
            <div className="ap-modal-body">
              <div className="ap-form-group">
                <label>Payment Reference <span className="req">*</span></label>
                <input
                  className={hasAttemptedPay && !payRef.trim() ? 'ap-input-error' : ''}
                  value={payRef}
                  onChange={e => setPayRef(e.target.value)}
                  placeholder="TT-20250125-002"
                />
                {hasAttemptedPay && !payRef.trim() && (
                  <span className="ap-error-text">Payment reference is required</span>
                )}
              </div>
            </div>
            <div className="ap-modal-footer">
              <button className="ap-btn ghost" onClick={() => { setPayId(null); setHasAttemptedPay(false); }}>Cancel</button>
              <button className="ap-btn success" disabled={marking} onClick={handleMarkPaid}>
                {marking ? 'Processing...' : 'Confirm Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit modal */}
      {showCreate && (
        <div className="ap-modal-overlay">
          <div className="ap-modal wide" onClick={e => e.stopPropagation()}>
            <div className="ap-modal-header">
              <h2>
                {editingVoucher ? <><Pencil size={18} /> Edit Payment Voucher ({editingVoucher.voucherNumber})</> : <><Plus size={18} /> New Payment Voucher</>}
              </h2>
              <button className="ap-btn icon-only ghost" onClick={() => { setShowCreate(false); setEditingVoucher(null); setHasAttemptedCreate(false); }}><X size={18} /></button>
            </div>
            <div className="ap-modal-body">
              <div className="ap-form-grid">
                <div className="ap-form-group">
                  <label>Voucher Date <span className="req">*</span></label>
                  <input
                    type="date"
                    className={hasAttemptedCreate && !form.voucherDate ? 'ap-input-error' : ''}
                    value={form.voucherDate}
                    onChange={e => setForm(f => ({ ...f, voucherDate: e.target.value }))}
                  />
                  {hasAttemptedCreate && !form.voucherDate && (
                    <span className="ap-error-text">Voucher date is required</span>
                  )}
                </div>
                <div className="ap-form-group">
                  <label>Payment Method <span className="req">*</span></label>
                  <select value={form.paymentMethod} onChange={e => setForm(f => ({ ...f, paymentMethod: e.target.value }))}>
                    {activePaymentMethods.length === 0 ? (
                      <option value="">No active payment methods</option>
                    ) : (
                      activePaymentMethods.map((pm) => (
                        <option key={pm.id} value={pm.code}>
                          {pm.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
                {isV6Active && (
                  <div className="ap-form-group">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <label style={{ margin: 0 }}>
                        Vendor Name {!effectiveIsCash && <span className="req">*</span>}
                      </label>
                      <label
                        htmlFor="voucher-cash-checkbox"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          cursor: 'pointer',
                          textTransform: 'none',
                          fontSize: 13,
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          letterSpacing: 'normal',
                          userSelect: 'none',
                          margin: 0,
                        }}
                      >
                        <input
                          id="voucher-cash-checkbox"
                          type="checkbox"
                          checked={isCash}
                          onChange={e => {
                            const checked = e.target.checked;
                            setIsCash(checked);
                            if (checked) {
                              setForm(f => ({ ...f, vendorName: '' }));
                              setAllocations([]);
                            }
                          }}
                          style={{
                            width: 15,
                            height: 15,
                            padding: 0,
                            border: 'none',
                            background: 'transparent',
                            boxShadow: 'none',
                            cursor: 'pointer',
                            accentColor: 'var(--primary)',
                            margin: 0,
                          }}
                        />
                        Cash
                      </label>
                    </div>
                    <input
                      disabled={effectiveIsCash}
                      placeholder={effectiveIsCash ? 'Disabled for Cash voucher' : ''}
                      className={hasAttemptedCreate && !effectiveIsCash && !form.vendorName.trim() ? 'ap-input-error' : ''}
                      value={form.vendorName}
                      onChange={e => setForm(f => ({ ...f, vendorName: e.target.value }))}
                      style={effectiveIsCash ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                    />
                    {hasAttemptedCreate && !effectiveIsCash && !form.vendorName.trim() && (
                      <span className="ap-error-text">Vendor name is required</span>
                    )}
                  </div>
                )}
                <div className="ap-form-group">
                  <label>Amount <span className="req">*</span></label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    disabled={effectiveIsCash}
                    className={hasAttemptedCreate && effectiveAmount <= 0 ? 'ap-input-error' : ''}
                    value={effectiveIsCash ? (lineTotal > 0 ? String(lineTotal) : '') : form.amount}
                    onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
                    style={effectiveIsCash ? { opacity: 0.7, cursor: 'not-allowed' } : undefined}
                  />
                  {hasAttemptedCreate && effectiveAmount <= 0 && (
                    <span className="ap-error-text">Valid amount is required</span>
                  )}
                </div>
                <div className="ap-form-group">
                  <label>Currency</label>
                  <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))}>
                    {CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="ap-form-group">
                  <label>{isV6Active ? 'Vendor Bank Name' : 'Bank Name'}</label>
                  <input value={form.vendorBankName} onChange={e => setForm(f => ({ ...f, vendorBankName: e.target.value }))} placeholder="OCBC Bank" />
                </div>
                <div className="ap-form-group">
                  <label>{isV6Active ? 'Vendor Bank Acc' : 'Bank Acc'}</label>
                  <input value={form.vendorBankAcc} onChange={e => setForm(f => ({ ...f, vendorBankAcc: e.target.value }))} placeholder="500-123456-001" />
                </div>
                <div className="ap-form-group full-width">
                  <label>Notes</label>
                  <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} placeholder="January maintenance payment" />
                </div>
              </div>

              {effectiveIsCash ? (
                /* Cash Line Items (same as AP Invoice Line Items) */
                <div className="ap-line-items">
                  <style>{`
                    .ap-line-items-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.75rem; }
                    .ap-line-items-header h3 { margin: 0 !important; }
                    .ap-lines-table { width: 100%; border-collapse: collapse; }
                    .ap-lines-table thead tr { background: rgba(255, 255, 255, 0.02); }
                    .ap-lines-table th { padding: 9px 8px; font-size: 10px; font-weight: 700; color: var(--text-tertiary, var(--text-muted)); text-transform: uppercase; letter-spacing: 0.06em; text-align: left; border-bottom: 1px solid rgba(255, 255, 255, 0.06); white-space: nowrap; }
                    .ap-lines-table th .req { color: #f87171; margin-left: 2px; }
                    .ap-lines-table td { padding: 8px 6px; vertical-align: middle; border-bottom: 1px solid rgba(255, 255, 255, 0.03); }
                    .ap-lines-table tbody tr:last-child td { border-bottom: none; }
                    .ap-lines-table .ap-line-input, .ap-lines-table .ap-line-select { width: 100%; box-sizing: border-box; padding: 8px 10px; background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 8px; color: var(--text-primary); font-size: 12.5px; outline: none; transition: border-color 0.15s; font-family: inherit; }
                    .ap-lines-table .ap-line-input:focus, .ap-lines-table .ap-line-select:focus { border-color: var(--primary); }
                    .ap-lines-table .ap-line-select option { background: #1a1f2e; }
                    .ap-lines-table .ap-line-input.num { font-variant-numeric: tabular-nums; text-align: right; }
                    .ap-lines-table .ap-line-total { font-weight: 700; font-size: 13px; font-variant-numeric: tabular-nums; color: var(--text-primary); text-align: right; padding-right: 6px; white-space: nowrap; }
                    .ap-lines-table input.ap-input-error, .ap-lines-table select.ap-input-error { border-color: #ef4444 !important; background-color: rgba(239, 68, 68, 0.08) !important; box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.15) !important; }
                    [data-theme="light"] .ap-lines-table .ap-line-input, [data-theme="light"] .ap-lines-table .ap-line-select { background: #ffffff; border-color: rgba(0, 0, 0, 0.12); color: #111827; }
                    [data-theme="light"] .ap-lines-table .ap-line-select option { background: #ffffff; }
                    [data-theme="light"] .ap-lines-table thead tr { background: #f8fafc; }
                    [data-theme="light"] .ap-lines-table th { border-bottom-color: rgba(0, 0, 0, 0.08); }
                    [data-theme="light"] .ap-lines-table td { border-bottom-color: rgba(0, 0, 0, 0.05); }
                    [data-theme="light"] .ap-lines-table input.ap-input-error, [data-theme="light"] .ap-lines-table select.ap-input-error { border-color: #ef4444 !important; background-color: #fef2f2 !important; box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.12) !important; }
                  `}</style>
                  <div className="ap-line-items-header">
                    <h3><FileText size={16} /> Line Items</h3>
                    <button type="button" className="ap-btn sm ghost" onClick={addLine}>Add Line</button>
                  </div>
                  <table className="ap-lines-table">
                    <thead>
                      <tr>
                        <th style={{ width: '22%' }}>Charge Type {isAccountingIntegrationActive && <span className="req">*</span>}</th>
                        <th style={{ width: '28%' }}>Description <span className="req">*</span></th>
                        <th style={{ width: '10%', textAlign: 'right' }}>Qty</th>
                        <th style={{ width: '15%', textAlign: 'right' }}>Unit Price <span className="req">*</span></th>
                        <th style={{ width: '10%', textAlign: 'right' }}>Tax %</th>
                        <th style={{ width: '11%', textAlign: 'right' }}>Total ({form.currency})</th>
                        <th style={{ width: '4%' }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line, idx) => {
                        const rowAmt = line.quantity * line.unitPrice;
                        const rowTax = rowAmt * line.taxRate;
                        const rowTotal = rowAmt + rowTax;
                        return (
                          <tr key={idx}>
                            <td>
                              <ChargeTypeBrowser
                                variant="line"
                                chargeTypes={chargeTypes.filter(ct => ct.isActive !== false)}
                                value={line.chargeTypeId || ''}
                                onChange={(id) => updateLine(idx, 'chargeTypeId', id)}
                                error={hasAttemptedCreate && isAccountingIntegrationActive && !line.chargeTypeId}
                                clearable={!isAccountingIntegrationActive}
                                placeholder={isAccountingIntegrationActive ? 'Select charge…' : 'Select charge (optional)…'}
                              />
                            </td>
                            <td>
                              <input
                                className={`ap-line-input ${hasAttemptedCreate && !line.description.trim() ? 'ap-input-error' : ''}`}
                                placeholder="Charge description"
                                value={line.description}
                                onChange={e => updateLine(idx, 'description', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className="ap-line-input num"
                                placeholder="Qty"
                                min={0.01}
                                step={0.01}
                                value={line.quantity || ''}
                                onChange={e => updateLine(idx, 'quantity', parseFloat(e.target.value) || 0)}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className={`ap-line-input num ${hasAttemptedCreate && !(line.unitPrice > 0) ? 'ap-input-error' : ''}`}
                                placeholder="0.00"
                                min={0}
                                step={0.01}
                                value={line.unitPrice || ''}
                                onChange={e => updateLine(idx, 'unitPrice', parseFloat(e.target.value) || 0)}
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className="ap-line-input num"
                                placeholder="0"
                                min={0}
                                max={100}
                                step={0.01}
                                value={line.taxRate ? Math.round(line.taxRate * 10000) / 100 : ''}
                                onChange={e => updateLine(idx, 'taxRate', (parseFloat(e.target.value) || 0) / 100)}
                              />
                            </td>
                            <td>
                              <div className="ap-line-total">{fmt(rowTotal)}</div>
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <button
                                type="button"
                                className="ap-btn icon-only ghost"
                                onClick={() => removeLine(idx)}
                                disabled={lines.length <= 1}
                                title="Remove line"
                              >
                                <Trash2 size={14} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {hasAttemptedCreate && lines.some(l => (isAccountingIntegrationActive && !l.chargeTypeId) || !l.description.trim() || !(l.unitPrice > 0)) && (
                    <span className="ap-error-text" style={{ marginTop: 8 }}>
                      {isAccountingIntegrationActive
                        ? 'Each line item requires a charge type, description, and a unit price greater than 0'
                        : 'Each line item requires a description and a unit price greater than 0'}
                    </span>
                  )}

                  <div style={{ marginTop: '0.85rem', textAlign: 'right', fontSize: '0.875rem' }}>
                    <div>Subtotal: <strong>{fmt(lineSubtotal)}</strong></div>
                    <div>Tax: <strong>{fmt(lineTax)}</strong></div>
                    <div style={{ fontSize: '1.125rem', fontWeight: 700, marginTop: '0.25rem' }}>
                      Total: {fmt(lineTotal)} {form.currency}
                    </div>
                  </div>
                </div>
              ) : isV6Active ? (
                /* Invoice allocator */
                <div className="ap-line-items">
                  <h3><DollarSign size={16} /> Allocate AP Invoices</h3>
                  <div className="ap-form-group" style={{ marginBottom: '0.75rem' }}>
                    <label>Select Approved Invoice <span className="req">*</span></label>
                    <select
                      disabled={!isV6Active}
                      className={hasAttemptedCreate && allocations.length === 0 ? 'ap-input-error' : ''}
                      onChange={e => { addAllocation(e.target.value); e.target.value = ''; }}
                    >
                      <option value="">— Select an approved AP invoice —</option>
                      {availableInvoices.filter((i: any) => !allocations.find(a => a.apInvoiceId === i.id)).map((inv: any) => (
                        <option key={inv.id} value={inv.id}>
                          {inv.apInvoiceNumber} — {inv.vendorName} — Outstanding: {fmt(inv.outstanding)} {inv.currency}
                        </option>
                      ))}
                    </select>
                    {hasAttemptedCreate && allocations.length === 0 && (
                      <span className="ap-error-text">At least one approved AP invoice must be allocated</span>
                    )}
                  </div>

                  {allocations.length > 0 && (
                    <TableScrollWrapper>
                      <table className="ap-table" style={{ marginBottom: '0.5rem' }}>
                        <thead>
                          <tr>
                            <th>AP Invoice</th>
                            <th>Vendor</th>
                            <th>Amount</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {allocations.map((alloc, idx) => {
                            const inv = availableInvoices.find((i: any) => i.id === alloc.apInvoiceId)
                              || editingVoucher?.allocations?.find((a: any) => a.apInvoiceId === alloc.apInvoiceId)?.apInvoice;
                            return (
                              <tr key={alloc.apInvoiceId}>
                                <td>{inv?.apInvoiceNumber || alloc.apInvoiceId}</td>
                                <td>{inv?.vendorName || editingVoucher?.vendorName || '—'}</td>
                                <td>
                                  <input type="number" min={0.01} step={0.01} value={alloc.amount}
                                    style={{ width: 120, padding: '0.25rem 0.5rem' }}
                                    onChange={e => {
                                      const val = parseFloat(e.target.value) || 0;
                                      const nextAllocations = allocations.map((a, i) => i === idx ? { ...a, amount: val } : a);
                                      const nextSum = Math.round(nextAllocations.reduce((s, a) => s + a.amount, 0) * 100) / 100;
                                      setAllocations(nextAllocations);
                                      setForm(f => ({ ...f, amount: nextSum > 0 ? String(nextSum) : '' }));
                                    }}
                                  />
                                </td>
                                <td><button className="ap-btn icon-only ghost" onClick={() => removeAllocation(idx)}><X size={14} /></button></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </TableScrollWrapper>
                  )}

                  <div style={{ textAlign: 'right', fontSize: '1rem', fontWeight: 700 }}>
                    Total: {fmt(effectiveAmount)} {form.currency}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="ap-modal-footer">
              <button className="ap-btn ghost" onClick={() => { setShowCreate(false); setEditingVoucher(null); setHasAttemptedCreate(false); }}>Cancel</button>
              <button className="ap-btn primary" onClick={handleCreate} disabled={savingVoucher}>
                {editingVoucher ? (updating ? 'Saving...' : 'Save Changes') : (creating ? 'Creating...' : 'Create Voucher')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
