import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetTerminationPreviewQuery,
  useTerminateLeaseMutation,
} from '../../../../../../store/api/leasesApi';
import { Modal } from './SharedModal';
import { formatFullAmount } from '../../../../../../utils/formatCurrency';
import { formatLocalIsoDate } from '../../../../../../utils/formatDate';

export function TerminateModal({ leaseId, currency, onClose }: {
  leaseId: string; rentAmount?: number; endDate?: string; currency: string; onClose: () => void;
}) {
  const [terminationDate, setTermDate] = useState(formatLocalIsoDate());
  const [reason, setReason] = useState('');
  const [waivePenalty, setWaivePenalty] = useState(false);
  const [overrideAmount, setOverrideAmount] = useState('');
  const [penaltyAdjustReason, setPenaltyAdjustReason] = useState('');
  const [showScheduleConfirm, setShowScheduleConfirm] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const { data: previewRes, isFetching: previewLoading } = useGetTerminationPreviewQuery(
    { id: leaseId, terminationDate },
    { skip: !terminationDate },
  );
  const [terminate, { isLoading }] = useTerminateLeaseMutation();

  const preview = previewRes?.data;
  const isEarly = Boolean(preview?.isEarly);
  const calculatedPenalty = preview?.penalty ?? 0;
  const canAdjust = Boolean(preview?.canAdjust);

  const trimmedOverride = overrideAmount.trim();
  const parsedOverride = trimmedOverride !== '' ? Number(trimmedOverride) : NaN;
  const hasOverride =
    isEarly && !waivePenalty && trimmedOverride !== '' && Number.isFinite(parsedOverride) && parsedOverride !== calculatedPenalty;
  const needsAdjustReason = isEarly && (waivePenalty || hasOverride);
  const effectivePenalty = !isEarly
    ? 0
    : waivePenalty
      ? 0
      : hasOverride
        ? parsedOverride
        : calculatedPenalty;

  const submitTermination = async (terminateSchedules: boolean) => {
    try {
      const result = await terminate({
        id: leaseId,
        terminationDate,
        reason: reason.trim(),
        terminateSchedules,
        ...(isEarly && waivePenalty
          ? { waivePenalty: true, penaltyAdjustReason: penaltyAdjustReason.trim() }
          : {}),
        ...(hasOverride
          ? { penaltyOverride: parsedOverride, penaltyAdjustReason: penaltyAdjustReason.trim() }
          : {}),
      }).unwrap();
      toast.success(
        `Lease terminated${result.data.earlyTerminationPenalty ? ` · Penalty: ${currency} ${formatFullAmount(result.data.earlyTerminationPenalty)}` : ''}`,
      );
      onClose();
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || _eObj.data?.message || 'Failed');
    }
  };

  const handleConfirmTerminate = () => {
    const errs: Record<string, string> = {};
    if (!terminationDate) {
      errs.terminationDate = 'Termination date is required';
    }
    if (!reason.trim()) {
      errs.reason = 'Reason is required';
    }
    if (!waivePenalty && trimmedOverride !== '' && (!Number.isFinite(parsedOverride) || parsedOverride < 0)) {
      errs.overrideAmount = 'Penalty amount must be 0 or greater';
    }
    if (needsAdjustReason && !penaltyAdjustReason.trim()) {
      errs.penaltyAdjustReason = 'Reason is required when waiving or changing the penalty';
    }
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});
    setShowScheduleConfirm(true);
  };

  if (showScheduleConfirm) {
    return (
      <Modal title="Terminate active Schedule?" onClose={onClose}>
        <div className="modal-body">
          <p>Do you terminate active Schedule?</p>
        </div>
        <div className="modal-footer">
          <button className="btn-ghost-sm" onClick={() => setShowScheduleConfirm(false)} disabled={isLoading}>Back</button>
          <button className="btn-ghost-sm" onClick={onClose} disabled={isLoading}>No</button>
          <button className="btn-danger" onClick={() => submitTermination(true)} disabled={isLoading}>{isLoading ? '…' : 'Yes, Terminate'}</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Are you sure to Terminate?" onClose={onClose}>
      <div className="modal-body">
        <div className="form-field">
          <label>Termination Date *</label>
          <input
            type="date"
            className={fieldErrors.terminationDate ? 'input-error' : ''}
            value={terminationDate}
            onChange={(e) => {
              setTermDate(e.target.value);
              if (fieldErrors.terminationDate) setFieldErrors((p) => ({ ...p, terminationDate: '' }));
            }}
          />
          {fieldErrors.terminationDate && <span className="field-error-text">{fieldErrors.terminationDate}</span>}
        </div>
        <div className="form-field">
          <label>Reason *</label>
          <textarea
            rows={3}
            className={fieldErrors.reason ? 'input-error' : ''}
            placeholder="Reason for termination…"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (fieldErrors.reason) setFieldErrors((p) => ({ ...p, reason: '' }));
            }}
          />
          {fieldErrors.reason && <span className="field-error-text">{fieldErrors.reason}</span>}
        </div>

        {isEarly && (
          <div className="penalty-box">
            <div className="penalty-box-head">
              <AlertTriangle size={14} />
              <span>
                Early termination penalty:{' '}
                <strong>
                  {previewLoading ? 'Calculating…' : `${currency} ${formatFullAmount(effectivePenalty)}`}
                </strong>
                {(waivePenalty || hasOverride) && !previewLoading && (
                  <span className="penalty-orig-note">
                    {' '}(calculated: {currency} {formatFullAmount(calculatedPenalty)})
                  </span>
                )}
              </span>
            </div>
            {preview?.breakdown && <div className="penalty-calc">{preview.breakdown}</div>}
          </div>
        )}

        {isEarly && canAdjust && (
          <div className="penalty-adjust-section">
            {calculatedPenalty > 0 && (
              <label className="penalty-waive-label">
                <input
                  type="checkbox"
                  checked={waivePenalty}
                  onChange={(e) => {
                    setWaivePenalty(e.target.checked);
                    if (e.target.checked) setOverrideAmount('');
                  }}
                />
                <span>Waive early termination penalty</span>
              </label>
            )}

            {!waivePenalty && (
              <div className="form-field">
                <label>Override Penalty Amount ({currency})</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  className={fieldErrors.overrideAmount ? 'input-error' : ''}
                  placeholder={`Default: ${formatFullAmount(calculatedPenalty)}`}
                  value={overrideAmount}
                  onChange={(e) => {
                    setOverrideAmount(e.target.value);
                    if (fieldErrors.overrideAmount) setFieldErrors((p) => ({ ...p, overrideAmount: '' }));
                  }}
                />
                {fieldErrors.overrideAmount && <span className="field-error-text">{fieldErrors.overrideAmount}</span>}
              </div>
            )}

            {needsAdjustReason && (
              <div className="form-field">
                <label>Penalty Adjustment Reason *</label>
                <input
                  type="text"
                  className={fieldErrors.penaltyAdjustReason ? 'input-error' : ''}
                  placeholder={waivePenalty ? 'Reason for waiving penalty…' : 'Reason for changing penalty amount…'}
                  value={penaltyAdjustReason}
                  onChange={(e) => {
                    setPenaltyAdjustReason(e.target.value);
                    if (fieldErrors.penaltyAdjustReason) setFieldErrors((p) => ({ ...p, penaltyAdjustReason: '' }));
                  }}
                />
                {fieldErrors.penaltyAdjustReason && <span className="field-error-text">{fieldErrors.penaltyAdjustReason}</span>}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="modal-footer">
        <button className="btn-ghost-sm" onClick={onClose}>Cancel</button>
        <button className="btn-danger" onClick={handleConfirmTerminate} disabled={isLoading || previewLoading}>
          {isLoading ? '…' : 'Confirm Terminate'}
        </button>
      </div>
    </Modal>
  );
}
