import { useState, useRef, useEffect } from 'react';
import { Upload, X, Image as ImageIcon, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSubmitPortalPaymentProofMutation } from '../../store/api/portalApi';

const PAYMENT_METHODS = [
  { value: 'kbzpay', label: 'KBZPay' },
  { value: 'wavepay', label: 'WavePay' },
  { value: 'ayapay', label: 'AYA Pay' },
  { value: 'cbpay', label: 'CB Pay' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'other', label: 'Other' },
];

function formatCommaAmountInput(raw: string): string {
  const cleaned = raw.replace(/,/g, '').replace(/[^\d.]/g, '');
  if (!cleaned) return '';
  const [intPartRaw, ...decParts] = cleaned.split('.');
  const intDigits = intPartRaw.replace(/^0+(?=\d)/, '');
  const formattedInt = intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (decParts.length > 0) {
    const dec = decParts.join('').slice(0, 2);
    return `${formattedInt || '0'}.${dec}`;
  }
  return formattedInt;
}

function parseCommaAmount(val: string): number {
  return Number(val.replace(/,/g, '').trim());
}

export default function PaymentSlipUploadModal({
  invoice,
  defaultAmount,
  onClose,
}: {
  invoice: { id: string; invoiceNumber: string; currency?: string };
  defaultAmount: number;
  onClose: () => void;
}) {
  const [submitProof, { isLoading }] = useSubmitPortalPaymentProofMutation();
  const [paymentMethod, setPaymentMethod] = useState('kbzpay');
  const [amount, setAmount] = useState(
    defaultAmount > 0
      ? formatCommaAmountInput((Math.round(defaultAmount * 100) / 100).toFixed(2))
      : '',
  );
  const [referenceNo, setReferenceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (!selected) return;
    if (!selected.type.startsWith('image/')) {
      toast.error('Please select an image file (JPG, PNG, WEBP)');
      return;
    }
    if (selected.size > 10 * 1024 * 1024) {
      toast.error('Image must be under 10 MB');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amtNum = parseCommaAmount(amount);
    if (!Number.isFinite(amtNum) || amtNum <= 0) {
      toast.error('Please enter a valid payment amount');
      return;
    }
    if (!file) {
      toast.error('Please attach your transfer receipt screenshot');
      return;
    }

    const formData = new FormData();
    formData.append('slip', file);
    formData.append('paymentMethod', paymentMethod);
    formData.append('amount', String(amtNum));
    if (referenceNo.trim()) formData.append('referenceNo', referenceNo.trim());
    if (notes.trim()) formData.append('notes', notes.trim());

    try {
      await submitProof({ invoiceId: invoice.id, formData }).unwrap();
      toast.success('Payment slip uploaded — pending admin verification');
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      onClose();
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to upload payment slip');
    }
  };

  return (
    <div className="portal-inv-overlay" onClick={onClose}>
      <div
        className="portal-inv-modal"
        style={{ maxWidth: 480 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Upload Payment Slip"
      >
        <div className="portal-inv-modal-head">
          <div className="portal-inv-modal-title-wrap">
            <div className="portal-inv-modal-icon">
              <Upload size={18} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="portal-inv-modal-title-row">
                <h2>Upload Payment Slip</h2>
              </div>
              <p className="portal-inv-modal-sub">{invoice.invoiceNumber}</p>
            </div>
          </div>
          <button type="button" className="portal-inv-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="portal-inv-modal-body">
            <div className="portal-modal-field">
              <label>Payment Method</label>
              <div className="portal-method-grid">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    className={`portal-method-chip${paymentMethod === m.value ? ' active' : ''}`}
                    onClick={() => setPaymentMethod(m.value)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="portal-modal-row">
              <div className="portal-modal-field">
                <label>Amount ({invoice.currency || 'MMK'}) *</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(formatCommaAmountInput(e.target.value))}
                  onBlur={() => {
                    const n = parseCommaAmount(amount);
                    if (Number.isFinite(n) && n > 0) {
                      setAmount(formatCommaAmountInput((Math.round(n * 100) / 100).toFixed(2)));
                    }
                  }}
                  placeholder="0.00"
                  required
                />
              </div>
              <div className="portal-modal-field">
                <label>Transaction / Ref No.</label>
                <input
                  type="text"
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                  placeholder="Optional"
                />
              </div>
            </div>

            <div className="portal-modal-field">
              <label>Receipt Screenshot *</label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                className="portal-slip-dropzone"
                onClick={() => fileInputRef.current?.click()}
              >
                {previewUrl ? (
                  <img src={previewUrl} alt="Payment receipt preview" className="portal-slip-preview" />
                ) : (
                  <div className="portal-slip-placeholder">
                    <ImageIcon size={22} />
                    <span>Tap to select or capture receipt photo</span>
                    <small>JPG, PNG, WEBP · Max 10 MB</small>
                  </div>
                )}
              </button>
            </div>

            <div className="portal-modal-field">
              <label>Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note for property management"
              />
            </div>
          </div>

          <div className="portal-inv-modal-foot">
            <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={isLoading}>
              {isLoading ? <Loader2 size={13} className="spin" /> : <Upload size={13} />}
              <span>{isLoading ? 'Uploading…' : 'Submit Slip'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
