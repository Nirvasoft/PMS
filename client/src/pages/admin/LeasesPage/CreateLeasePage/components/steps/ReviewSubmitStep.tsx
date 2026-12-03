import { skipToken } from '@reduxjs/toolkit/query';
import { useGetUnitQuery, useGetUnitChargesQuery } from '../../../../../../store/api/unitsApi';
import { useGetChargeTypesQuery } from '../../../../../../store/api/billingApi';
import { PREDEFINED_TYPE_LABELS, calcLeaseTermMonths, calcPartialBreakdown, type FormState } from '../../types';
import { formatFullAmount } from '../../../../../../utils/formatCurrency';

/** Format raw billingCycle values to human-readable */
function formatBillingCycle(cycle: string): string {
  return cycle.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

export function ReviewSubmitStep({ form }: { form: FormState }) {
  const termMonths = calcLeaseTermMonths(form.startDate, form.endDate);
  const breakdown = calcPartialBreakdown(
    form.startDate,
    form.endDate,
    form.billingCycle,
    form.rentAmount,
    form.partialPaymentPercent,
  );

  const { data: unitData } = useGetUnitQuery(
    form.propertyId && form.unitId ? { propertyId: form.propertyId, unitId: form.unitId } : skipToken,
  );
  const { data: unitChargesData } = useGetUnitChargesQuery(
    form.propertyId && form.unitId ? { propertyId: form.propertyId, unitId: form.unitId } : skipToken,
  );
  const unitArea = unitData?.data?.areaSqft ?? null;
  const unitCharges = unitChargesData?.data || [];
  const ra = form.rentalAgreement;

  const { data: chargeTypesData } = useGetChargeTypesQuery(
    form.propertyId ? { propertyId: form.propertyId } : undefined,
  );
  const chargeTypes = chargeTypesData?.data || [];
  const chargeTypeName = (id: string) => chargeTypes.find((t) => t.id === id)?.name || 'Unknown charge';

  const renderChargeCalcBadge = (c: FormState['leaseCharges'][number]) => {
    const matchedUnitCharge = unitCharges.find((uc) => uc.chargeType?.id === c.chargeTypeId);
    const calcType = c.calculationType ?? matchedUnitCharge?.calculationType ?? 'fixed';
    const rateVal = c.rate ?? matchedUnitCharge?.rate ?? null;
    const isPerSqft = calcType === 'per_sqft';
    return (
      <>
        <span className={`lease-charge-calc-badge ${isPerSqft ? 'per-sqft' : 'fixed'}`}>
          {isPerSqft ? 'Per Sqft' : 'Fixed'}
        </span>
        {isPerSqft && rateVal != null && unitArea != null && (
          <span className="lease-charge-calc-formula">
            ({form.currency} {formatFullAmount(rateVal)} / sqft × {Number(unitArea).toLocaleString()} sqft)
          </span>
        )}
      </>
    );
  };

  return (
    <div className="step-content">
      <h3>Review &amp; Confirm</h3>
      <div className="review-ra-cols">
        <div className="review-ra-col">
          <div className="review-ra-colhead">Lease &amp; Dates</div>
          <ReviewRow label="Property"        value={form.propertyCode || form.propertyId} />
          <ReviewRow label="Unit"            value={form.unitCode     || form.unitId} />
          <ReviewRow label="Total Area"      value={unitArea != null ? `${unitArea.toLocaleString()} sqft` : '—'} />
          <ReviewRow label="Tenant"          value={form.tenantCode   || form.tenantId} />
          {form.rentalAgreement.contractStartDate && (
            <ReviewRow label="Contract Start Date" value={form.rentalAgreement.contractStartDate} />
          )}
          {form.rentalAgreement.contractEndDate && (
            <ReviewRow label="Contract End Date"   value={form.rentalAgreement.contractEndDate} />
          )}
          <ReviewRow label="Advance Start Date" value={form.startDate} />
          <ReviewRow label="Advance End Date"   value={form.endDate} />
          <ReviewRow label="Predefined Type" value={PREDEFINED_TYPE_LABELS[form.predefinedType] || '—'} />
          <ReviewRow label="Term"            value={termMonths ? `${termMonths} month${termMonths !== 1 ? 's' : ''}` : '—'} />
        </div>
        <div className="review-ra-divider" />
        <div className="review-ra-col">
          <div className="review-ra-colhead">Financial &amp; Terms</div>
          <ReviewRow label="Rent"            value={`${form.currency} ${formatFullAmount(form.rentAmount)}`} />
          <ReviewRow label="Deposit"         value={form.securityDeposit ? `${form.currency} ${formatFullAmount(form.securityDeposit)}` : '—'} />
          <ReviewRow label="Payment Type"    value={form.paymentType === 'partially' ? 'Partially' : 'Fully'} />
          {form.paymentType === 'partially' && (
            <>
              <ReviewRow label="Partial Payment" value={`${form.currency} ${formatFullAmount(form.partialPaymentPercent)}`} />
              <ReviewRow label="Remaining Rent"  value={`${form.currency} ${formatFullAmount(breakdown.remainingRent)} (${form.currency} ${formatFullAmount(breakdown.scheduleAmount)} / cycle)`} />
            </>
          )}
          <ReviewRow label="Billing Cycle"   value={`${formatBillingCycle(form.billingCycle)}, day ${form.billingDay}`} />
          <ReviewRow label="Payment Due"     value={`${form.paymentDueDays} day${form.paymentDueDays !== 1 ? 's' : ''} after billing`} />
          <ReviewRow label="Escalation"      value={form.escalationType ? `${form.escalationType} · ${form.escalationValue} · ${form.escalationFrequency}` : 'None'} />
          <ReviewRow label="Clauses"         value={`${form.clauses.length} clause${form.clauses.length !== 1 ? 's' : ''}`} />
        </div>
      </div>

      <div className="review-subhead">Lease Charges</div>
      {form.leaseCharges.length === 0 ? (
        <p className="unit-charges-empty">No charges added</p>
      ) : (
        <table className="charges-table">
          <thead>
            <tr>
              <th>Charge</th>
              <th>Calculation Type</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {form.leaseCharges.map((c) => (
              <tr key={c.chargeTypeId}>
                <td>{chargeTypeName(c.chargeTypeId)}</td>
                <td>{renderChargeCalcBadge(c)}</td>
                <td className="text-right">{form.currency} {formatFullAmount(c.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="review-subhead">Rental Agreement</div>
      <div className="review-ra-cols">
        <div className="review-ra-col">
          <div className="review-ra-colhead">Renter</div>
          <ReviewRow label="Name"        value={ra.renterName        || '—'} />
          <ReviewRow label="Address"     value={ra.renterAddress     || '—'} />
          <ReviewRow label="Signed Name" value={ra.renterSignedName  || '—'} />
          <ReviewRow label="NRC"         value={ra.renterNirc        || '—'} />
          <ReviewRow label="Date"        value={ra.renterDate        || '—'} />
          {ra.shopName ? <ReviewRow label="Shop Name" value={ra.shopName} /> : null}
        </div>
        <div className="review-ra-divider" />
        <div className="review-ra-col">
          <div className="review-ra-colhead">Customer</div>
          <ReviewRow label="Company"     value={ra.companyName        || '—'} />
          <ReviewRow label="Address"     value={ra.customerAddress    || '—'} />
          <ReviewRow label="Signed Name" value={ra.customerSignedName || '—'} />
          <ReviewRow label="NRC"         value={ra.customerNirc       || '—'} />
          <ReviewRow label="Date"        value={ra.customerDate       || '—'} />
        </div>
      </div>

      <div className="review-note">
        <p>The lease will be created in <strong>Draft</strong> status. You can then submit it for approval.</p>
      </div>
    </div>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="review-row">
      <span className="rr-label">{label}</span>
      <span className="rr-value">{value || '—'}</span>
    </div>
  );
}
