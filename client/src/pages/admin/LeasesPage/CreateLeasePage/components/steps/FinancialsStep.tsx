import { useState, useEffect, useRef } from 'react';
import { Info, X } from 'lucide-react';
import { skipToken } from '@reduxjs/toolkit/query';
import { useGetUnitQuery, useGetUnitChargesQuery, useGetMetersQuery } from '../../../../../../store/api/unitsApi';
import { useGetChargeTypesQuery, useGetCurrencyRatesQuery, useGetMeterSetupsQuery } from '../../../../../../store/api/billingApi';
import { useGetPropertyQuery } from '../../../../../../store/api/propertiesApi';
import { calcPartialBreakdown, type FormState } from '../../types';
import { formatFullAmount } from '../../../../../../utils/formatCurrency';

// BillingSchedule/Lease amount columns are Decimal(15,2) — 13 integer digits max.
const MAX_MONEY_INT_DIGITS = 13;

/** Strips everything but digits/one decimal point and caps length to fit the DB column. */
function sanitizeMoneyInput(raw: string): string {
  let cleaned = raw.replace(/[^\d.]/g, '');
  const firstDot = cleaned.indexOf('.');
  if (firstDot !== -1) {
    cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
  }
  const [intPart, decPart] = cleaned.split('.');
  const boundedInt = intPart.slice(0, MAX_MONEY_INT_DIGITS);
  return decPart !== undefined ? `${boundedInt}.${decPart.slice(0, 2)}` : boundedInt;
}

/** Adds thousand separators to a plain numeric string for display. */
function formatMoneyDisplay(value: string): string {
  if (!value) return '';
  const [intPart, decPart] = value.split('.');
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return decPart !== undefined ? `${withCommas}.${decPart}` : withCommas;
}

export function FinancialsStep({ form, set }: { form: FormState; set: Function }) {
  const [showBreakdownModal, setShowBreakdownModal] = useState(false);

  // Fetch unit detail to get the rate
  const { data: unitData } = useGetUnitQuery(
    form.propertyId && form.unitId
      ? { propertyId: form.propertyId, unitId: form.unitId }
      : skipToken,
  );

  const rawUnitRate = unitData?.data?.rate != null ? Number(unitData.data.rate) : null;
  const unitAreaSqft = unitData?.data?.areaSqft != null ? Number(unitData.data.areaSqft) : 0;
  const isPerSqftUnit = unitData?.data?.calculationOn === 'per_sqft';
  const unitRate = rawUnitRate != null
    ? (isPerSqftUnit && unitAreaSqft > 0
        ? Math.round(rawUnitRate * unitAreaSqft * 100) / 100
        : rawUnitRate)
    : null;

  // Auto-fill Base Rent from unit rate (Fixed or Rate × Area SqFt for Per SqFt) when unit is selected and rent is empty
  useEffect(() => {
    if (unitRate != null && !form.rentAmount) {
      set('rentAmount', String(unitRate));
    }
  }, [unitRate]);

  const prefilledFromUnit = unitRate != null && form.rentAmount === String(unitRate);

  // Base Amount is read-only here — it's Base Rent multiplied (or divided, per the
  // row's own operator) by the Rate from the Currency Setup row matching the
  // lease's currency, not something a lease sets per-lease. Currency Setup rates (and
  // which one is the Base Currency) are configured per property, so this must be scoped
  // to the lease's own property — otherwise another property's base currency could leak
  // in when the company has more than one.
  const { data: currencyRatesData } = useGetCurrencyRatesQuery(
    form.propertyId ? { propertyId: form.propertyId } : skipToken,
    { refetchOnMountOrArgChange: true },
  );
  const currencyRates = currencyRatesData?.data ?? [];
  const baseCurrencyCode = currencyRates.find((r) => r.isBaseCurrency)?.currency ?? '';
  const selectedCurrencyRate = currencyRates.find((r) => r.currency === form.currency);
  const rentAmountNum = Number(form.rentAmount || 0);
  const baseAmount = selectedCurrencyRate
    ? (selectedCurrencyRate.operator === 'divide'
        ? rentAmountNum / Number(selectedCurrencyRate.rate)
        : rentAmountNum * Number(selectedCurrencyRate.rate))
    : null;

  const breakdown = calcPartialBreakdown(
    form.startDate,
    form.endDate,
    form.billingCycle,
    form.rentAmount,
    form.partialPaymentPercent,
  );

  // Currency is bound to the selected P-Unit's own Currency (falling back to the
  // property's currency for units created before that field existed) — not something
  // a lease sets independently, so it's not user-editable here.
  const { data: propertyData } = useGetPropertyQuery(form.propertyId || skipToken);
  const boundCurrency = unitData?.data?.currency || propertyData?.data?.currency || '';
  useEffect(() => {
    if (boundCurrency && form.currency !== boundCurrency) set('currency', boundCurrency);
  }, [boundCurrency]);

  // ── Lease Charges — seeded from whatever charges are already set up on the unit ──
  const { data: unitChargesData } = useGetUnitChargesQuery(
    form.propertyId && form.unitId
      ? { propertyId: form.propertyId, unitId: form.unitId }
      : skipToken,
  );
  const { data: metersData } = useGetMetersQuery(
    form.propertyId && form.unitId
      ? { propertyId: form.propertyId, unitId: form.unitId }
      : skipToken,
  );
  const { data: meterSetupsData } = useGetMeterSetupsQuery(
    form.propertyId ? { propertyId: form.propertyId } : skipToken,
  );
  const unitCharges = unitChargesData?.data || [];
  const unitMeters = metersData?.data || [];
  const meterSetups = meterSetupsData?.data || [];
  const { data: chargeTypesData } = useGetChargeTypesQuery(
    form.propertyId ? { propertyId: form.propertyId } : undefined,
  );
  const chargeTypes = chargeTypesData?.data || [];
  const chargeTypeName = (id: string) =>
    unitCharges.find((c) => c.chargeType.id === id)?.chargeType.name
    || chargeTypes.find((t) => t.id === id)?.name
    || meterSetups.find((s) => s.chargeType?.id === id)?.chargeType?.name
    || 'Unknown charge';

  // Re-seed leaseCharges from the unit's own charges + active Lighting Meter once data has loaded
  // (not before — else we'd lock in an empty seed on the first render).
  const seededForUnit = useRef<string | null>(null);
  useEffect(() => {
    if (!form.unitId || !unitChargesData || !metersData || !meterSetupsData || !unitData) { return; }
    if (seededForUnit.current === form.unitId) return;
    seededForUnit.current = form.unitId;
    const seeded = unitCharges
      .filter((c) => {
        const code = (c.chargeType?.code || '').trim().toUpperCase();
        const cat = (c.chargeType?.category || '').trim().toLowerCase();
        return code !== 'RENT' && cat !== 'rent';
      })
      .map((c) => ({
        chargeTypeId: c.chargeType.id,
        amount: Number(c.amount).toFixed(2),
        calculationType: c.calculationType || 'fixed',
        rate: c.rate != null ? String(Number(c.rate)) : null,
      }));

    // Also include active Lighting Meter charge (Total Watt × Rate) into Lease Charges
    const unitFloorNumber = unitData.data?.floorNumber ?? null;
    const activeLightingSetups = meterSetups.filter((s) => s.isActive && s.meterType === 'lighting');
    for (const meter of unitMeters) {
      if (!meter.isActive || meter.meterType !== 'lighting') continue;
      const cleanSerial = String(meter.meterSerialNo || '').trim();
      const isUnmetered = !cleanSerial || cleanSerial.startsWith('LIGHTING-');
      const sepIdx = cleanSerial.indexOf('::');
      const lightingCode = isUnmetered ? '' : (sepIdx >= 0 ? cleanSerial.slice(0, sepIdx).trim() : cleanSerial);
      let setup = lightingCode
        ? activeLightingSetups.find((s) => s.meterNo.trim().toLowerCase() === lightingCode.toLowerCase())
        : undefined;
      if (!setup && isUnmetered) {
        if (unitFloorNumber != null) {
          setup = activeLightingSetups.find((s) => s.floor?.floorNumber === unitFloorNumber);
        }
        if (!setup) {
          setup = activeLightingSetups.find((s) => s.floorId === null);
        }
      }
      if (!setup?.chargeTypeId) continue;
      const code = (setup.chargeType?.code || '').trim().toUpperCase();
      const cat = (setup.chargeType?.category || '').trim().toLowerCase();
      if (code === 'RENT' || cat === 'rent') continue;
      if (seeded.some((c) => c.chargeTypeId === setup!.chargeTypeId)) continue;
      const computedAmount = (Math.round(Number(setup.maintenanceFee || 0) * Number(setup.rate || 0) * 100) / 100).toFixed(2);
      seeded.push({
        chargeTypeId: setup.chargeTypeId,
        amount: computedAmount,
        calculationType: 'fixed',
        rate: null,
      });
    }

    set('leaseCharges', seeded);
  }, [form.unitId, unitChargesData, metersData, meterSetupsData, unitData]);
  useEffect(() => {
    if (!form.unitId) seededForUnit.current = null;
  }, [form.unitId]);

  // Edits stay local to the lease draft while the wizard is in progress — the
  // unit's own charge records only get patched after the lease is created
  // (see CreateLeasePage.handleSubmit), not on every blur here.
  const editChargeAmount = (chargeTypeId: string, amount: string) => {
    set('leaseCharges', form.leaseCharges.map((c) => c.chargeTypeId === chargeTypeId ? { ...c, amount } : c));
  };
  const commitChargeAmount = (chargeTypeId: string, amount: string) => {
    const normalized = Number(amount || 0).toFixed(2);
    set('leaseCharges', form.leaseCharges.map((c) => c.chargeTypeId === chargeTypeId ? { ...c, amount: normalized } : c));
  };
  const editChargeRate = (chargeTypeId: string, rate: string) => {
    const rateNum = Number(rate || 0);
    const computedAmount = (Math.round(rateNum * unitAreaSqft * 100) / 100).toFixed(2);
    set(
      'leaseCharges',
      form.leaseCharges.map((c) =>
        c.chargeTypeId === chargeTypeId
          ? { ...c, rate, amount: computedAmount, calculationType: 'per_sqft' }
          : c,
      ),
    );
  };
  const commitChargeRate = (chargeTypeId: string, rate: string) => {
    const rateNum = Number(rate || 0);
    const normalizedRate = rate ? String(rateNum) : '0';
    const computedAmount = (Math.round(rateNum * unitAreaSqft * 100) / 100).toFixed(2);
    set(
      'leaseCharges',
      form.leaseCharges.map((c) =>
        c.chargeTypeId === chargeTypeId
          ? { ...c, rate: normalizedRate, amount: computedAmount, calculationType: 'per_sqft' }
          : c,
      ),
    );
  };

  // Preview escalation
  const previewEscalations = () => {
    if (!form.escalationType || !form.escalationValue || !form.startDate || !form.endDate) return [];
    let rent = Number(form.rentAmount);
    const previews: { date: string; rent: number }[] = [];
    const freqMonths = form.escalationFrequency === 'biennial' ? 24 : 12;
    let d = new Date(form.startDate);
    d.setMonth(d.getMonth() + freqMonths);
    if (form.escalationMonth) d.setMonth(Number(form.escalationMonth) - 1);
    const end = new Date(form.endDate);
    while (d <= end && previews.length < 5) {
      if (form.escalationType === 'fixed_percent') rent = Math.round(rent * (1 + Number(form.escalationValue) / 100) * 100) / 100;
      else if (form.escalationType === 'fixed_amount') rent = Math.round((rent + Number(form.escalationValue)) * 100) / 100;
      previews.push({ date: d.toLocaleDateString(), rent });
      d = new Date(d); d.setMonth(d.getMonth() + freqMonths);
    }
    return previews;
  };
  const esc = previewEscalations();
  const hasCharges = Boolean(form.unitId && form.leaseCharges.length > 0);

  return (
    <div className="step-content">
      <h3>Financial Terms</h3>

      {/* ── Row 1: Amounts + Payment Type ─── */}
      <div
        className="financials-row-1"
        style={{
          display: 'grid',
          gridTemplateColumns: !hasCharges
            ? 'repeat(2, 1fr)'
            : form.paymentType === 'partially'
              ? 'repeat(4, 1fr)'
              : 'repeat(3, 1fr)',
          gap: 12,
        }}
      >
        {/* Base Rent */}
        <div className="form-field">
          <label>Base Rent *</label>
          <div style={{ display: 'flex', alignItems: 'stretch', gap: 0 }}>
            {form.currency && (
              <span title="Unit's Currency" className="currency-addon">
                {form.currency}
              </span>
            )}
            <input type="text" inputMode="decimal" placeholder="e.g. 3,500"
              value={formatMoneyDisplay(form.rentAmount)}
              onChange={(e) => set('rentAmount', sanitizeMoneyInput(e.target.value))}
              style={form.currency ? { borderRadius: '0 8px 8px 0', flex: 1 } : { flex: 1 }} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 3 }}>
            {prefilledFromUnit ? (
              <span className="field-hint" style={{ marginTop: 0 }}>Pre-filled from unit rate</span>
            ) : <span />}
            {baseCurrencyCode && baseAmount != null && rentAmountNum > 0 && baseCurrencyCode !== form.currency && (
              <span
                style={{
                  fontSize: '0.7rem',
                  fontWeight: 600,
                  color: 'var(--accent, #34d399)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  whiteSpace: 'nowrap',
                }}
                title={`Equivalent in Base Currency (${baseCurrencyCode})`}
              >
                ≈ {baseCurrencyCode} {formatMoneyDisplay(baseAmount.toFixed(2))}
              </span>
            )}
          </div>
        </div>

        {/* Security Deposit */}
        <div className="form-field">
          <label>Security Deposit</label>
          <div style={{ display: 'flex', alignItems: 'stretch', gap: 0 }}>
            {form.currency && (
              <span title="Unit's Currency" className="currency-addon">
                {form.currency}
              </span>
            )}
            <input type="text" inputMode="decimal" placeholder="e.g. 7,000"
              value={formatMoneyDisplay(form.securityDeposit)}
              onChange={(e) => set('securityDeposit', sanitizeMoneyInput(e.target.value))}
              style={form.currency ? { borderRadius: '0 8px 8px 0', flex: 1 } : { flex: 1 }} />
          </div>
        </div>

        {/* Payment Type */}
        <div className="form-field">
          <label>Payment Type</label>
          <select
            value={form.paymentType}
            onChange={(e) => {
              set('paymentType', e.target.value);
              if (e.target.value === 'fully') set('partialPaymentPercent', '');
            }}
          >
            <option value="fully">Fully</option>
            <option value="partially">Partially</option>
          </select>
        </div>

        {/* Partial Amount */}
        {form.paymentType === 'partially' && (
          <div className="form-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>Partial Amount</label>
              {Number(form.rentAmount) > 0 && (
                <button
                  type="button"
                  onClick={() => setShowBreakdownModal(true)}
                  title="Preview Partial Payment Calculation"
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--accent, #10b981)',
                    cursor: 'pointer',
                    fontSize: '0.72rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                    padding: 0,
                    fontWeight: 500,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Info size={12} /> Preview
                </button>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'stretch', gap: 0 }}>
              {form.currency && (
                <span
                  title="Unit's Currency"
                  className={`currency-addon ${Number(form.partialPaymentPercent) > breakdown.totalRent ? 'currency-addon-error' : ''}`}
                >
                  {form.currency}
                </span>
              )}
              <input
                type="text"
                inputMode="decimal"
                placeholder="Partial Amount"
                value={formatMoneyDisplay(form.partialPaymentPercent)}
                onChange={(e) => set('partialPaymentPercent', sanitizeMoneyInput(e.target.value))}
                style={{
                  ...(form.currency ? { borderRadius: '0 8px 8px 0', flex: 1 } : { flex: 1 }),
                  ...(Number(form.partialPaymentPercent) > breakdown.totalRent ? { borderColor: '#f87171' } : {}),
                }}
              />
            </div>
            {Number(form.partialPaymentPercent) > 0 && breakdown.totalRent > 0 && Number(form.partialPaymentPercent) > breakdown.totalRent && (
              <span style={{ fontSize: '0.7rem', color: '#f87171', marginTop: 2, display: 'block' }}>
                Cannot exceed Total Rent ({form.currency} {formatMoneyDisplay(breakdown.totalRent.toFixed(2))})
              </span>
            )}
          </div>
        )}
      </div>

      {/* ── 3. Rent Escalation ──────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: hasCharges ? '1fr 1fr 1fr 1fr' : '1fr 1fr', gap: 12, marginTop: 12 }}>
        <div className="form-field">
          <label>Escalation Type</label>
          <select value={form.escalationType} onChange={(e) => set('escalationType', e.target.value)}>
            <option value="">None</option>
            <option value="fixed_percent">Fixed % per period</option>
            <option value="fixed_amount">Fixed amount per period</option>
          </select>
        </div>
        {form.escalationType && (
          <>
            <div className="form-field">
              <label>{form.escalationType === 'fixed_percent' ? 'Rate (%)' : 'Amount'}</label>
              <input type="number" min={0} placeholder={form.escalationType === 'fixed_percent' ? 'e.g. 3' : 'e.g. 200'} value={form.escalationValue} onChange={(e) => set('escalationValue', e.target.value)} />
            </div>
            <div className="form-field">
              <label>Frequency</label>
              <select value={form.escalationFrequency} onChange={(e) => set('escalationFrequency', e.target.value)}>
                <option value="annual">Annual</option>
                <option value="biennial">Biennial</option>
              </select>
            </div>
            <div className="form-field">
              <label>Escalation Month (1–12)</label>
              <input type="number" min={1} max={12} placeholder="e.g. 2 = Feb" value={form.escalationMonth} onChange={(e) => set('escalationMonth', e.target.value)} />
            </div>
          </>
        )}
      </div>

      {esc.length > 0 && (
        <div className="escalation-preview">
          <div className="ep-title">📈 Projected escalations</div>
          <table><tbody>
            {esc.map((e, i) => (
              <tr key={i}><td>{e.date}</td><td>{form.currency} {formatFullAmount(e.rent)}</td></tr>
            ))}
          </tbody></table>
        </div>
      )}


      {/* ── Lease Charges ── */}
      {hasCharges && (
        <div className="unit-charges-panel" style={{ marginTop: 12, maxHeight: 180, overflowY: 'auto' }}>
          <div className="unit-charges-panel-head" style={{ display: 'none' }}>Charges <span className="optional">(optional)</span></div>
          <table className="charges-table">
            <thead>
              <tr>
                <th>Charge</th>
                <th>Calculation Type</th>
                <th className="text-right">Rate</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {form.leaseCharges.map((c) => {
                const uc = unitCharges.find((u) => u.chargeType.id === c.chargeTypeId);
                const calcType = (c.calculationType || uc?.calculationType || 'fixed') === 'per_sqft' ? 'per_sqft' : 'fixed';
                const rateVal = c.rate ?? (uc?.rate != null ? String(Number(uc.rate)) : '');
                return (
                  <tr key={c.chargeTypeId}>
                    <td>{chargeTypeName(c.chargeTypeId)}</td>
                    <td>
                      <span className={`lease-charge-calc-badge ${calcType === 'per_sqft' ? 'per-sqft' : 'fixed'}`}>
                        {calcType === 'per_sqft' ? 'Per Sqft' : 'Fixed'}
                      </span>
                      {calcType === 'per_sqft' && rateVal !== '' && (
                        <span className="lease-charge-calc-formula">
                          ({form.currency ? `${form.currency} ` : ''}{Number(rateVal).toLocaleString()} / sqft{unitAreaSqft > 0 ? ` × ${unitAreaSqft.toLocaleString()} sqft` : ''})
                        </span>
                      )}
                    </td>
                    <td className="text-right">
                      {calcType === 'per_sqft' ? (
                        <input
                          className="charge-amount-input"
                          type="text"
                          inputMode="decimal"
                          value={formatMoneyDisplay(rateVal)}
                          onChange={(e) => editChargeRate(c.chargeTypeId, sanitizeMoneyInput(e.target.value))}
                          onBlur={(e) => commitChargeRate(c.chargeTypeId, sanitizeMoneyInput(e.target.value))}
                        />
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>—</span>
                      )}
                    </td>
                    <td className="text-right">
                      <input
                        className="charge-amount-input"
                        type="text"
                        inputMode="decimal"
                        disabled={calcType === 'per_sqft'}
                        value={formatMoneyDisplay(c.amount)}
                        onChange={(e) => editChargeAmount(c.chargeTypeId, sanitizeMoneyInput(e.target.value))}
                        onBlur={(e) => commitChargeAmount(c.chargeTypeId, sanitizeMoneyInput(e.target.value))}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Floating Modal for Partial Payment Calculation Breakdown ── */}
      {showBreakdownModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(2px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: 16,
          }}
          onClick={() => setShowBreakdownModal(false)}
        >
          <div
            style={{
              background: 'var(--surface-elevated, #1e1d2e)',
              border: '1px solid var(--border, rgba(255, 255, 255, 0.12))',
              borderRadius: 12,
              padding: '20px 24px',
              maxWidth: 480,
              width: '100%',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div style={{ fontWeight: 600, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Info size={18} style={{ color: 'var(--accent, #10b981)' }} /> Lease Payment Plan Preview
              </div>
              <button
                type="button"
                onClick={() => setShowBreakdownModal(false)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: 4,
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: '0.85rem' }}>
              <div style={{ padding: '10px 14px', background: 'rgba(255,255,255,0.03)', borderRadius: 8, border: '1px solid rgba(255,255,255,0.06)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  Total Contract Rent
                </div>
                <div style={{ fontWeight: 600, fontSize: '1rem', marginTop: 2 }}>
                  {form.currency} {formatMoneyDisplay(breakdown.totalRent.toFixed(2))}
                  <span style={{ fontSize: '0.75rem', fontWeight: 400, color: 'var(--text-muted)', marginLeft: 8 }}>
                    ({breakdown.termMonths} mos · {breakdown.totalCycles} {form.billingCycle.replace(/_/g, ' ')})
                  </span>
                </div>
              </div>

              <div style={{ padding: '10px 14px', background: 'rgba(59, 130, 246, 0.08)', borderRadius: 8, border: '1px solid rgba(59, 130, 246, 0.25)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  Rent Direct Invoice (Activation)
                </div>
                <div style={{ fontWeight: 600, fontSize: '1rem', color: '#3b82f6', marginTop: 2 }}>
                  {form.currency} {formatMoneyDisplay(breakdown.partialAmount.toFixed(2))}
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>
                  Partial payment applies to Rent only.
                  {Number(form.securityDeposit) > 0 && ` Security Deposit (${form.currency} ${formatMoneyDisplay(Number(form.securityDeposit).toFixed(2))}) and other non-monthly charges are invoiced separately by Charge Category at 100%.`}
                </div>
              </div>

              <div style={{ padding: '10px 14px', background: 'rgba(16, 185, 129, 0.08)', borderRadius: 8, border: '1px solid rgba(16, 185, 129, 0.25)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  Rent Billing Schedule (Per Remaining Cycle)
                </div>
                <div style={{ fontWeight: 600, fontSize: '1rem', color: '#10b981', marginTop: 2 }}>
                  {breakdown.remainingCycles > 0 ? (
                    <>
                      {form.currency} {formatMoneyDisplay(breakdown.scheduleAmount.toFixed(2))}
                      <span style={{ fontSize: '0.75rem', fontWeight: 400, color: 'var(--text-muted)', marginLeft: 8 }}>
                        ({breakdown.remainingCycles} cycle{breakdown.remainingCycles !== 1 ? 's' : ''} left)
                      </span>
                    </>
                  ) : (
                    <span style={{ fontSize: '0.85rem', fontWeight: 400, color: 'var(--text-muted)' }}>
                      None (Fully covered)
                    </span>
                  )}
                </div>
                {breakdown.remainingCycles > 0 && (
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>
                    Remaining Rent: {form.currency} {formatMoneyDisplay(breakdown.remainingRent.toFixed(2))} ÷ {breakdown.remainingCycles} cycle{breakdown.remainingCycles !== 1 ? 's' : ''}
                  </div>
                )}
              </div>
            </div>

            <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => setShowBreakdownModal(false)}
                style={{
                  padding: '6px 18px',
                  borderRadius: 6,
                  background: 'var(--accent, #10b981)',
                  color: '#fff',
                  border: 'none',
                  cursor: 'pointer',
                  fontWeight: 500,
                  fontSize: '0.85rem',
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
