import { TableSkeletonRows } from '../../../components/common/SkeletonLoaders';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGetTaxConfigsQuery, useCreateTaxConfigMutation, useGetChargeTypesQuery } from '../../../store/api/billingApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { Calculator, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { format } from 'date-fns';
import { useAlertDialog } from '../../../components/DialogProvider';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import './BillingPage.css';
import { formatLocalIsoDate } from '../../../utils/formatDate';

export default function TaxConfigPage() {
  const navigate = useNavigate();
  const selectedPropertyId = useSelectedPropertyId();
  const { data: taxData, isFetching } = useGetTaxConfigsQuery();
  const { data: chargeTypesData } = useGetChargeTypesQuery(
    selectedPropertyId ? { propertyId: selectedPropertyId } : undefined,
  );
  const [createTax, { isLoading: creating }] = useCreateTaxConfigMutation();
  const alertDialog = useAlertDialog();

  const taxes = taxData?.data || [];
  const chargeTypes = chargeTypesData?.data || [];

  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [showForm, setShowForm] = useState(false);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [form, setForm] = useState({
    taxName: '', taxRate: '0.09', appliesTo: [] as string[],
    effectiveFrom: formatLocalIsoDate(),
    effectiveTo: '',
  });

  const rateNum = Number(form.taxRate);
  const isNameInvalid = !form.taxName.trim();
  const isRateInvalid = form.taxRate.trim() === '' || isNaN(rateNum) || rateNum <= 0 || rateNum > 1;
  const isFromInvalid = !form.effectiveFrom;

  const openCreate = () => {
    setHasAttemptedSubmit(false);
    setForm({ taxName: '', taxRate: '0.09', appliesTo: [], effectiveFrom: formatLocalIsoDate(), effectiveTo: '' });
    setShowForm(true);
  };

  const toggleCharge = (code: string) => {
    setForm(prev => ({
      ...prev,
      appliesTo: prev.appliesTo.includes(code)
        ? prev.appliesTo.filter(c => c !== code)
        : [...prev.appliesTo, code],
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    if (isNameInvalid || isRateInvalid || isFromInvalid) return;
    try {
      await createTax({
        taxName: form.taxName.trim(),
        taxRate: rateNum,
        appliesTo: form.appliesTo.length > 0 ? form.appliesTo : undefined,
        effectiveFrom: form.effectiveFrom,
        effectiveTo: form.effectiveTo || undefined,
      }).unwrap();
      setShowForm(false);
      setHasAttemptedSubmit(false);
      setForm({ taxName: '', taxRate: '0.09', appliesTo: [], effectiveFrom: formatLocalIsoDate(), effectiveTo: '' });
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      alertDialog(_errObj.data?.errors?.[0]?.message || 'Failed to create tax config');
    }
  };

  const totalItems = taxes.length;
  const totalPages = Math.ceil(totalItems / pageSize) || 1;
  const startIndex = (page - 1) * pageSize;
  const paginatedTaxes = taxes.slice(startIndex, startIndex + pageSize);
  const activeChargeTypes = chargeTypes.filter(ct => ct.isActive);

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Calculator size={22} />
          </div>
          <div>
            <h1>Tax Configuration</h1>
            <p>{`${taxes.length} total`}</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="billing-settings.write">
            <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={openCreate}>
              New
            </button>
          </PermissionGuard>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/admin/billing/settings')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Tax Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
          <thead>
            <tr>
              <th>Tax Name</th>
              <th className="text-right">Rate</th>
              <th>Applies To</th>
              <th>Effective From</th>
              <th>Effective To</th>
              <th className="text-center">Status</th>
            </tr>
          </thead>
          <tbody>
            {isFetching && taxes.length === 0 ? (
              <TableSkeletonRows columns={6} />
            ) : taxes.length === 0 ? (
              <tr><td colSpan={6} className="billing-empty">
                No tax configurations yet. Create one to apply taxes to invoices.
              </td></tr>
            ) : paginatedTaxes.map((tax: any) => (
              <tr key={tax.id}>
                <td>
                  <div className="cell-primary">{tax.taxName}</div>
                </td>
                <td className="text-right">
                  <span style={{ fontSize: 13.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {(Number(tax.taxRate) * 100).toFixed(1)}%
                  </span>
                </td>
                <td>
                  {(!tax.appliesTo || tax.appliesTo.length === 0) ? (
                    <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>All taxable charges</span>
                  ) : (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {tax.appliesTo.map((code: string) => (
                        <span key={code} className="bsc-card-count-pill">{code}</span>
                      ))}
                    </div>
                  )}
                </td>
                <td>
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    {format(new Date(tax.effectiveFrom), 'MMM d, yyyy')}
                  </span>
                </td>
                <td>
                  <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    {tax.effectiveTo ? format(new Date(tax.effectiveTo), 'MMM d, yyyy') : '—'}
                  </span>
                </td>
                <td className="text-center">
                  {tax.isActive !== false
                    ? <span className="sched-status sched-status--active">Active</span>
                    : <span className="sched-status sched-status--cancelled">Expired</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </TableScrollWrapper>

        {totalItems > 25 && (
          <div className="billing-pagination">
            <div className="pagination-left">
              <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, totalItems)} of {totalItems}</span>
            </div>

            <div className="page-btns">
              <button
                disabled={page === 1}
                onClick={() => setPage(p => p - 1)}
                title="Previous page"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="page-num-display">
                Page {page} of {Math.max(totalPages, 1)}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage(p => p + 1)}
                title="Next page"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Create Form Modal */}
      {showForm && (
        <div className="ud-modal-overlay" onClick={() => setShowForm(false)}>
          <div className="ud-modal-box billing-modal-md" onClick={e => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>New Tax Configuration</h2>
                <p>Configure a tax rate and select applicable charge types</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setShowForm(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmit} noValidate>
              <div className="ud-modal-body" style={{ maxHeight: '70vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 14 }}>
                  <div className="ud-ov-field">
                    <label>Tax Name <span className="req">*</span></label>
                    <input
                      className={`ud-ov-input${hasAttemptedSubmit && isNameInvalid ? ' input-error' : ''}`}
                      placeholder="e.g. GST, VAT, SST"
                      value={form.taxName}
                      onChange={e => setForm({ ...form, taxName: e.target.value })}
                    />
                    {hasAttemptedSubmit && isNameInvalid && (
                      <span className="inv-error-text">Tax name is required</span>
                    )}
                  </div>
                  <div className="ud-ov-field">
                    <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>Tax Rate (decimal) <span className="req">*</span></span>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--accent)', textTransform: 'none', letterSpacing: 0 }}>
                        {((isNaN(rateNum) ? 0 : rateNum) * 100).toFixed(1)}%
                      </span>
                    </label>
                    <input
                      type="number"
                      className={`ud-ov-input${hasAttemptedSubmit && isRateInvalid ? ' input-error' : ''}`}
                      min={0}
                      max={1}
                      step={0.001}
                      value={form.taxRate}
                      onChange={e => setForm({ ...form, taxRate: e.target.value })}
                    />
                    {hasAttemptedSubmit && isRateInvalid && (
                      <span className="inv-error-text">Valid tax rate (0–1) is required</span>
                    )}
                  </div>
                  <div className="ud-ov-field">
                    <label>Effective From <span className="req">*</span></label>
                    <input
                      type="date"
                      className={`ud-ov-input${hasAttemptedSubmit && isFromInvalid ? ' input-error' : ''}`}
                      value={form.effectiveFrom}
                      onChange={e => setForm({ ...form, effectiveFrom: e.target.value })}
                    />
                    {hasAttemptedSubmit && isFromInvalid && (
                      <span className="inv-error-text">Effective from date is required</span>
                    )}
                  </div>
                  <div className="ud-ov-field">
                    <label>Effective To (optional)</label>
                    <input
                      type="date"
                      className="ud-ov-input"
                      value={form.effectiveTo}
                      onChange={e => setForm({ ...form, effectiveTo: e.target.value })}
                    />
                  </div>
                </div>

                {/* Charge type selection */}
                <div className="tax-ct-section">
                  <div className="tax-ct-head">
                    <span>Applies To Charge Types</span>
                    <span className="tax-ct-hint">
                      {form.appliesTo.length === 0 ? 'All taxable charges' : `${form.appliesTo.length} selected`}
                    </span>
                  </div>
                  {activeChargeTypes.length === 0 ? (
                    <div className="tax-ct-empty">No active charge types found.</div>
                  ) : (
                    <div className="tax-ct-grid">
                      {activeChargeTypes.map(ct => {
                        const checked = form.appliesTo.includes(ct.code);
                        return (
                          <label key={ct.id} className={`tax-ct-chip${checked ? ' is-selected' : ''}`}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCharge(ct.code)}
                            />
                            <span className="tax-ct-chip-name">{ct.name}</span>
                            <span className="tax-ct-chip-code">{ct.code}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
              <div className="ud-modal-footer">
                <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowForm(false)}>
                  Cancel
                </button>
                <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={creating}>
                  {creating ? 'Saving…' : 'Create Tax Config'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
