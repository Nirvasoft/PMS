import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useGetVisitorPassesQuery, useIssueVisitorPassMutation, useCancelVisitorPassMutation,
  type VisitorPass,
} from '../../../store/api/parkingApi';
import { useSelectedPropertyFilter } from '../../../hooks/useSelectedPropertyId';
import { escapeHtml } from '../../../utils/sanitize';
import { QRCode, useQRDownload } from '../../../components/QRCode';
import { useConfirm } from '../../../components/DialogProvider';
import { SearchInput } from '../../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../../components/common/AddFilterBar';
import { CardGridSkeleton } from '../../../components/common/SkeletonLoaders';
import { Ticket, X, Maximize2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import './ParkingPage.css';

const STATUS_COLORS: Record<string, string> = {
  pending: '#f59e0b', active: '#10b981', completed: '#3b82f6',
  cancelled: '#ef4444', expired: '#6b7280',
};

const VISITOR_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'pending', label: 'Pending' },
      { value: 'active', label: 'Active' },
      { value: 'completed', label: 'Completed' },
      { value: 'cancelled', label: 'Cancelled' },
    ],
  },
];

export default function VisitorParkingPage() {
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const propertyFilter = useSelectedPropertyFilter();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showIssue, setShowIssue] = useState(false);
  const [qrPass, setQrPass] = useState<VisitorPass | null>(null);

  const { data, isLoading } = useGetVisitorPassesQuery({
    propertyId: propertyFilter || undefined,
    status: statusFilter || undefined,
    limit: 50,
  });
  const [cancelPass] = useCancelVisitorPassMutation();

  const rawPasses = data?.data || [];
  const passes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rawPasses;
    return rawPasses.filter((p) =>
      p.visitorName.toLowerCase().includes(q) ||
      (p.visitorVehiclePlate || '').toLowerCase().includes(q) ||
      (p.slot?.slotNumber || '').toLowerCase().includes(q) ||
      (p.qrToken || '').toLowerCase().includes(q),
    );
  }, [rawPasses, search]);

  const hasFilters = !!search.trim() || !!statusFilter;

  const handleCancel = async (id: string) => {
    if (!(await confirmDialog('Cancel this visitor pass?', { danger: true, confirmText: 'Cancel Pass' }))) return;
    try {
      await cancelPass(id).unwrap();
      toast.success('Pass cancelled');
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed');
    }
  };

  const timeRemaining = (validTo: string) => {
    const diff = new Date(validTo).getTime() - Date.now();
    if (diff <= 0) return 'Expired';
    const hours = Math.floor(diff / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);
    return `${hours}h ${mins}m`;
  };

  return (
    <div className="parking-page">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Ticket size={22} />
          </div>
          <div>
            <h1>Visitor Parking Passes</h1>
            <p>
              {data?.meta ? `${data.meta.total} total` : <span className="pms-skeleton-line" style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }} />}
            </p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard permission="parking-visitors.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={() => setShowIssue(true)}
            >
              New
            </button>
          </PermissionGuard>
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => navigate('/dashboard')}>
            Close
          </button>
        </div>
      </div>

      <div className="pk-toolbar">
        <SearchInput
          value={search}
          onChange={setSearch}
        />
        <AddFilterBar
          fields={VISITOR_FILTER_FIELDS}
          values={{ status: statusFilter }}
          onChange={(key, value) => {
            if (key === 'status') setStatusFilter(value);
          }}
          onClearAll={() => setStatusFilter('')}
        />
      </div>

      {isLoading ? (
        <CardGridSkeleton count={6} />
      ) : passes.length === 0 ? (
        <div className="table-empty"><Ticket size={40} /><p>No visitor passes found{hasFilters ? ' — try clearing filters' : ''}</p></div>
      ) : (
        <div className="visitor-pass-grid">
          {passes.map((pass: VisitorPass) => (
            <div key={pass.id} className={`visitor-pass-card ${pass.status === 'cancelled' ? 'vpc-dimmed' : ''}`}>
              <div className="vpc-header">
                <span className="vpc-name">{pass.visitorName}</span>
                <span className="slot-status-badge" style={{ background: (STATUS_COLORS[pass.status] || '#666') + '18', color: STATUS_COLORS[pass.status] || '#666' }}>
                  {pass.status}
                </span>
              </div>
              <div className="vpc-details">
                <div className="vpc-detail-row"><span className="vpc-label">Vehicle</span><span className="vpc-value">{pass.visitorVehiclePlate || '—'}</span></div>
                <div className="vpc-detail-row"><span className="vpc-label">Slot</span><span className="vpc-value">{pass.slot?.slotNumber || 'Any'}</span></div>
                <div className="vpc-detail-row"><span className="vpc-label">Valid From</span><span className="vpc-value">{new Date(pass.validFrom).toLocaleString()}</span></div>
                <div className="vpc-detail-row"><span className="vpc-label">Valid To</span><span className="vpc-value">{new Date(pass.validTo).toLocaleString()}</span></div>
                {pass.actualEntryAt && <div className="vpc-detail-row"><span className="vpc-label">Entry</span><span className="vpc-value">{new Date(pass.actualEntryAt).toLocaleTimeString()}</span></div>}
                {pass.actualExitAt && <div className="vpc-detail-row"><span className="vpc-label">Exit</span><span className="vpc-value">{new Date(pass.actualExitAt).toLocaleTimeString()}</span></div>}
                {pass.status === 'active' && (
                  <div className="vpc-detail-row"><span className="vpc-label">Time Left</span><span className="vpc-value" style={{ color: '#f59e0b', fontWeight: 600 }}>{timeRemaining(pass.validTo)}</span></div>
                )}
              </div>

              {/* QR Code Section */}
              <div className="vpc-qr-section">
                <div className="vpc-qr-code" onClick={() => setQrPass(pass)} title="Click to enlarge">
                  <QRCode value={pass.qrToken} size={80} />
                </div>
                <div className="vpc-qr-info">
                  <div className="vpc-qr-token">{pass.qrToken}</div>
                  <button className="vpc-qr-expand" onClick={() => setQrPass(pass)}>
                    <Maximize2 size={12} /> View Full QR
                  </button>
                </div>
              </div>

              <div className="vpc-actions">
                <button type="button" className="pms-act-btn pms-act-btn--accent-soft" onClick={() => setQrPass(pass)}>
                  QR
                </button>
                {['pending', 'active'].includes(pass.status) && (
                  <PermissionGuard permission="parking-visitors.write">
                    <button type="button" className="pms-act-btn pms-act-btn--danger" onClick={() => handleCancel(pass.id)}>
                      Cancel
                    </button>
                  </PermissionGuard>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showIssue && <IssuePassModal activeProperty={propertyFilter} onClose={() => setShowIssue(false)} />}
      {qrPass && <QRCodeModal pass={qrPass} onClose={() => setQrPass(null)} />}
    </div>
  );
}

// ── QR Code Full View Modal ────────────────

function QRCodeModal({ pass, onClose }: { pass: VisitorPass; onClose: () => void }) {
  const downloadQR = useQRDownload();

  const handlePrint = () => {
    const printWindow = window.open('', '_blank', 'width=400,height=600');
    if (!printWindow) return;

    const safeVisitorName = escapeHtml(pass.visitorName);
    const safeQrToken = escapeHtml(pass.qrToken);
    const safeVehiclePlate = escapeHtml(pass.visitorVehiclePlate || '—');
    const safeSlotNumber = escapeHtml(pass.slot?.slotNumber || 'Any available');
    const safeValidFrom = escapeHtml(new Date(pass.validFrom).toLocaleString());
    const safeValidTo = escapeHtml(new Date(pass.validTo).toLocaleString());
    const safeMaxHours = escapeHtml(pass.maxHours);

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Visitor Pass — ${safeVisitorName}</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; text-align: center; padding: 40px 20px; }
            h1 { font-size: 20px; margin: 0 0 4px; }
            .qr-container { display: inline-block; padding: 16px; border: 2px solid #eee; border-radius: 12px; margin-bottom: 20px; }
            .token { font-family: monospace; font-size: 16px; letter-spacing: 2px; background: #f5f5f5; padding: 8px 16px; border-radius: 8px; margin-bottom: 20px; display: inline-block; }
            .details { text-align: left; max-width: 300px; margin: 0 auto; font-size: 13px; }
            .detail-row { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid #eee; }
            .detail-label { color: #888; }
            .detail-value { font-weight: 600; }
            .footer { margin-top: 24px; font-size: 11px; color: #aaa; }
          </style>
        </head>
        <body>
          <h1>VISITOR PARKING PASS</h1>
          <div class="qr-container" id="qr-target" style="margin-top: 20px;"></div>
          <br/>
          <div class="token">${safeQrToken}</div>
          <div class="details">
            <div class="detail-row"><span class="detail-label">Visitor</span><span class="detail-value">${safeVisitorName}</span></div>
            <div class="detail-row"><span class="detail-label">Vehicle</span><span class="detail-value">${safeVehiclePlate}</span></div>
            <div class="detail-row"><span class="detail-label">Slot</span><span class="detail-value">${safeSlotNumber}</span></div>
            <div class="detail-row"><span class="detail-label">Valid From</span><span class="detail-value">${safeValidFrom}</span></div>
            <div class="detail-row"><span class="detail-label">Valid To</span><span class="detail-value">${safeValidTo}</span></div>
            <div class="detail-row"><span class="detail-label">Max Hours</span><span class="detail-value">${safeMaxHours}h</span></div>
          </div>
          <div class="footer">Scan QR code at parking gate for entry</div>
        </body>
      </html>
    `);
    printWindow.document.close();

    // Copy the rendered QR canvas from the modal into the print window
    const container = printWindow.document.getElementById('qr-target');
    if (container) {
      const canvas = printWindow.document.createElement('canvas');
      canvas.width = 200;
      canvas.height = 200;
      canvas.style.imageRendering = 'pixelated';
      container.appendChild(canvas);

      const existingCanvas = document.querySelector('.qr-modal-code canvas') as HTMLCanvasElement | null;
      if (existingCanvas) {
        const img = new Image();
        img.src = existingCanvas.toDataURL();
        img.onload = () => {
          canvas.getContext('2d')?.drawImage(img, 0, 0, 200, 200);
          setTimeout(() => { printWindow.print(); }, 200);
        };
      } else {
        setTimeout(() => { printWindow.print(); }, 200);
      }
    }
  };

  const isActive = ['pending', 'active'].includes(pass.status);

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box qr-modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Visitor Pass QR Code</h2>
            <p>Scan this QR code at the parking gate for entry</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
          {/* Large QR Code */}
          <div className={`qr-modal-code ${!isActive ? 'qr-expired' : ''}`}>
            <QRCode value={pass.qrToken} size={200} />
            {!isActive && <div className="qr-expired-overlay">{pass.status.toUpperCase()}</div>}
          </div>

          {/* Token display */}
          <div className="qr-token-display">{pass.qrToken}</div>

          {/* Pass details */}
          <div className="qr-pass-details" style={{ width: '100%' }}>
            <div className="qr-detail"><span>Visitor</span><strong>{pass.visitorName}</strong></div>
            <div className="qr-detail"><span>Vehicle</span><strong>{pass.visitorVehiclePlate || '—'}</strong></div>
            <div className="qr-detail"><span>Slot</span><strong>{pass.slot?.slotNumber || 'Any'}</strong></div>
            <div className="qr-detail"><span>Valid</span><strong>{new Date(pass.validFrom).toLocaleDateString()} → {new Date(pass.validTo).toLocaleDateString()}</strong></div>
            <div className="qr-detail"><span>Max Hours</span><strong>{pass.maxHours}h</strong></div>
            <div className="qr-detail">
              <span>Status</span>
              <strong style={{ color: STATUS_COLORS[pass.status] }}>{pass.status}</strong>
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--accent-soft"
            onClick={() => downloadQR(pass.qrToken, `visitor-pass-${pass.visitorName.replace(/\s+/g, '-')}`)}
          >
            Download
          </button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handlePrint}>
            Print Pass
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Issue Pass Modal ───────────────────────

function getDateTimeLocalString(offsetHours = 0): string {
  const d = new Date(Date.now() + offsetHours * 3600000);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

function IssuePassModal({ activeProperty, onClose }: { activeProperty: string; onClose: () => void }) {
  const [issuePass, { isLoading }] = useIssueVisitorPassMutation();

  const [form, setForm] = useState({
    visitorName: '', visitorVehiclePlate: '',
    validFrom: getDateTimeLocalString(0), validTo: getDateTimeLocalString(4), maxHours: '4',
  });
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  const handleSubmit = async () => {
    setHasAttemptedSubmit(true);
    if (!activeProperty || !form.visitorName.trim() || !form.validFrom || !form.validTo) return;
    try {
      await issuePass({
        propertyId: activeProperty,
        data: {
          visitorName: form.visitorName,
          visitorVehiclePlate: form.visitorVehiclePlate || undefined,
          validFrom: new Date(form.validFrom).toISOString(),
          validTo: new Date(form.validTo).toISOString(),
          maxHours: parseInt(form.maxHours) || 4,
        },
      }).unwrap();
      toast.success('Visitor pass issued');
      onClose();
    } catch (e: unknown) {
      const _eObj = (e ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_eObj.data?.errors?.[0]?.message || 'Failed');
    }
  };

  return (
    <div className="ud-modal-overlay" onClick={onClose}>
      <div className="ud-modal-box" style={{ maxWidth: 520 }} onClick={e => e.stopPropagation()}>
        <div className="ud-modal-head">
          <div>
            <h2>Issue Visitor Pass</h2>
            <p>Generate a time-limited QR parking pass</p>
          </div>
          <button type="button" className="ud-modal-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Visitor Name *</label>
              <input
                className={`ud-ov-input${hasAttemptedSubmit && !form.visitorName.trim() ? ' input-error' : ''}`}
                value={form.visitorName}
                onChange={e => set('visitorName', e.target.value)}
                placeholder="Jane Smith"
                autoFocus
              />
              {hasAttemptedSubmit && !form.visitorName.trim() && (
                <span className="field-error-text">Visitor name is required</span>
              )}
            </div>
            <div className="ud-ov-field">
              <label>Vehicle Plate</label>
              <input className="ud-ov-input" value={form.visitorVehiclePlate} onChange={e => set('visitorVehiclePlate', e.target.value)} placeholder="ABC-123" />
            </div>
          </div>

          <div className="ud-edit-grid">
            <div className="ud-ov-field">
              <label>Valid From *</label>
              <input
                className={`ud-ov-input${hasAttemptedSubmit && !form.validFrom ? ' input-error' : ''}`}
                type="datetime-local"
                value={form.validFrom}
                onChange={e => set('validFrom', e.target.value)}
              />
              {hasAttemptedSubmit && !form.validFrom && (
                <span className="field-error-text">Valid from date is required</span>
              )}
            </div>
            <div className="ud-ov-field">
              <label>Valid To *</label>
              <input
                className={`ud-ov-input${hasAttemptedSubmit && !form.validTo ? ' input-error' : ''}`}
                type="datetime-local"
                value={form.validTo}
                onChange={e => set('validTo', e.target.value)}
              />
              {hasAttemptedSubmit && !form.validTo && (
                <span className="field-error-text">Valid to date is required</span>
              )}
            </div>
          </div>

          <div className="ud-ov-field" style={{ maxWidth: 160 }}>
            <label>Max Hours</label>
            <input className="ud-ov-input" type="number" value={form.maxHours} onChange={e => set('maxHours', e.target.value)} />
          </div>
        </div>

        <div className="ud-modal-footer">
          <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={onClose}>Cancel</button>
          <button type="button" className="pms-act-btn pms-act-btn--primary" disabled={isLoading} onClick={handleSubmit}>
            {isLoading ? 'Issuing…' : 'Issue Pass'}
          </button>
        </div>
      </div>
    </div>
  );
}
