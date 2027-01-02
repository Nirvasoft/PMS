import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Gauge, X } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetMeterRecordFloorsQuery,
  usePreviewMeterRecordsMutation,
  useImportMeterRecordsMutation,
  type MeterRecordPreviewRow,
} from '../../../store/api/meterRecordsApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import { useAppSelector } from '../../../store';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from './components/TableScrollWrapper';
import { formatFullAmount } from '../../../utils/formatCurrency';
import './BillingPage.css';
import { formatLocalIsoDate } from '../../../utils/formatDate';

export default function MeterRecordsPage() {
  const navigate = useNavigate();
  const propertyId = useSelectedPropertyId();

  const { data: floorsRes } = useGetMeterRecordFloorsQuery(propertyId, { skip: !propertyId });
  const floorOptions = floorsRes?.data?.floors ?? [];
  const isFloorRestricted = Boolean(floorsRes?.data?.restricted);
  const isSingleLockedFloor = isFloorRestricted && floorOptions.length === 1;

  const [previewRecords, { isLoading: previewing }] = usePreviewMeterRecordsMutation();
  const [importRecords, { isLoading: importing }] = useImportMeterRecordsMutation();
  const [exporting, setExporting] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [billingDate, setBillingDate] = useState(() => formatLocalIsoDate());
  const [selectedFloor, setSelectedFloor] = useState('');
  const [previewRows, setPreviewRows] = useState<MeterRecordPreviewRow[] | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const accessToken = useAppSelector((s) => s.auth.accessToken);

  // Reset staged import preview & selected floor whenever the sidebar's Active Property changes.
  useEffect(() => {
    setSelectedFloor('');
    setPreviewRows(null);
    setPendingFile(null);
    setShowExportModal(false);
  }, [propertyId]);

  // Keep selectedFloor aligned with the property's available floors (and auto-select if restricted to 1 floor).
  useEffect(() => {
    if (isSingleLockedFloor) {
      setSelectedFloor(String(floorOptions[0].floorNumber));
      return;
    }
    if (selectedFloor && !floorOptions.some((f) => String(f.floorNumber) === selectedFloor)) {
      setSelectedFloor('');
    }
  }, [floorOptions, isSingleLockedFloor, selectedFloor]);

  const parsedFloorNumber = selectedFloor !== '' ? Number(selectedFloor) : undefined;
  const selectedFloorLabel = floorOptions.find((f) => String(f.floorNumber) === selectedFloor)?.floorLabel ?? '';

  const handleFloorChange = (value: string) => {
    setSelectedFloor(value);
    setPreviewRows(null);
    setPendingFile(null);
  };

  const doExport = async (occupiedOnly: boolean) => {
    setShowExportModal(false);
    if (!propertyId) { toast.error('Select a property first'); return; }
    if (!billingDate) { toast.error('Pick a billing date first'); return; }
    setExporting(true);
    try {
      const floorQuery = parsedFloorNumber !== undefined ? `&floorNumber=${parsedFloorNumber}` : '';
      const url = `/api/v1/properties/${propertyId}/meter-records/export?billDate=${billingDate}&occupiedOnly=${occupiedOnly}${floorQuery}`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!res.ok) {
        let errMsg = 'Failed to export meter records';
        try {
          const errBody = await res.json();
          errMsg = errBody?.errors?.[0]?.message || errMsg;
        } catch { /* ignore */ }
        throw new Error(errMsg);
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = res.headers.get('Content-Disposition')?.split('filename=')[1]?.replace(/"/g, '') || 'meter-records.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objectUrl);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string };
      toast.error(_errObj.message || 'Failed to export meter records');
    } finally {
      setExporting(false);
    }
  };

  const handleExportClick = () => {
    if (!propertyId) { toast.error('Select a property first'); return; }
    if (!billingDate) { toast.error('Pick a billing date first'); return; }
    setShowExportModal(true);
  };

  const handleImportClick = () => {
    if (!propertyId) { toast.error('Select a property first'); return; }
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file
    if (!file || !propertyId) return;

    const formData = new FormData();
    formData.append('file', file);
    try {
      const result = await previewRecords({ propertyId, formData, floorNumber: parsedFloorNumber }).unwrap();
      setPreviewRows(result.data);
      setPendingFile(file);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to read the Excel file');
    }
  };

  const handleCancelPreview = () => {
    setPreviewRows(null);
    setPendingFile(null);
  };

  const handleConfirmImport = async () => {
    if (!pendingFile || !propertyId) return;
    const formData = new FormData();
    formData.append('file', pendingFile);
    try {
      const result = await importRecords({ propertyId, formData, floorNumber: parsedFloorNumber }).unwrap();
      const {
        imported,
        updated = 0,
        billingSchedulesCreated,
        billingSchedulesUpdated = 0,
        skipped,
        zeroUsageSkipped = 0,
        duplicatesSkipped,
        unbilledSkipped = 0,
        unbilledWarnings = [],
      } = result.data;

      if (imported === 0 && updated === 0 && billingSchedulesCreated === 0 && billingSchedulesUpdated === 0 && unbilledSkipped > 0) {
        toast.error(
          unbilledWarnings[0] ||
            `${unbilledSkipped} row${unbilledSkipped === 1 ? '' : 's'} skipped — please bill or cancel the existing unbilled schedule first`,
          { duration: 6000 },
        );
      } else if (imported === 0 && updated === 0 && billingSchedulesCreated === 0 && billingSchedulesUpdated === 0 && duplicatesSkipped > 0) {
        toast.error(`All ${duplicatesSkipped} row${duplicatesSkipped === 1 ? '' : 's'} already exist (same Meter No, Start Date & End Date) — nothing updated`);
      } else {
        const parts: string[] = [];
        if (imported > 0) parts.push(`Imported ${imported} meter record${imported === 1 ? '' : 's'}`);
        if (updated > 0) parts.push(`updated ${updated} meter record${updated === 1 ? '' : 's'}`);
        if (billingSchedulesCreated > 0) parts.push(`created ${billingSchedulesCreated} schedule${billingSchedulesCreated === 1 ? '' : 's'}`);
        if (billingSchedulesUpdated > 0) parts.push(`updated ${billingSchedulesUpdated} schedule${billingSchedulesUpdated === 1 ? '' : 's'}`);
        let msg = parts.length > 0 ? parts.join(', ') : 'Meter records processed';
        const notes: string[] = [];
        if (skipped > 0) notes.push(`${skipped} skipped — no active tenant`);
        if (zeroUsageSkipped > 0) notes.push(`${zeroUsageSkipped} zero-usage — history only`);
        if (duplicatesSkipped > 0) notes.push(`${duplicatesSkipped} existing history row${duplicatesSkipped === 1 ? '' : 's'} unchanged`);
        if (unbilledSkipped > 0) notes.push(`${unbilledSkipped} blocked — unbilled previous period exists`);
        if (notes.length > 0) msg += ` (${notes.join(', ')})`;
        toast.success(msg);
        if (unbilledSkipped > 0 && unbilledWarnings[0]) {
          toast.error(unbilledWarnings[0], { duration: 6000 });
        }
      }
      setPreviewRows(null);
      setPendingFile(null);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to import meter records');
    }
  };

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Gauge size={22} />
          </div>
          <div>
            <h1>Meter Records</h1>
          </div>
        </div>
        <div className="pms-action-bar">
          <input ref={fileInputRef} type="file" accept=".xlsx" onChange={handleFileChange} style={{ display: 'none' }} />
          <button
            type="button"
            className="pms-act-btn pms-act-btn--accent-soft"
            onClick={handleExportClick}
            disabled={exporting || !propertyId}
          >
            {exporting ? 'Exporting…' : 'Export'}
          </button>
          <PermissionGuard permission="meter.create">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              onClick={handleImportClick}
              disabled={previewing || importing || !propertyId}
            >
              {previewing ? 'Reading…' : 'Import'}
            </button>
          </PermissionGuard>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Filter Toolbar: Floor & Bill Date */}
      <div className="billing-filters">
        <div className="billing-filters-left" style={{ gap: 10 }}>
          {floorOptions.length > 0 && (
            <select
              className="ud-ov-input"
              title={isSingleLockedFloor ? 'Restricted to your assigned floor' : 'Filter Export & Import by Floor'}
              aria-label="Floor"
              value={selectedFloor}
              disabled={!propertyId || isSingleLockedFloor}
              onChange={(e) => handleFloorChange(e.target.value)}
              style={{ width: 'auto', minWidth: 160, height: 34 }}
            >
              {!isSingleLockedFloor && (
                <option value="">
                  {isFloorRestricted ? `All Allowed Floors (${floorOptions.length})` : 'All Floors'}
                </option>
              )}
              {floorOptions.map((f) => (
                <option key={f.floorNumber} value={String(f.floorNumber)}>
                  {f.floorLabel}
                </option>
              ))}
            </select>
          )}
          <label className="sched-bill-date-inline" title="Bill Date">
            <span className="sched-bill-date-label">Bill Date</span>
            <input
              type="date"
              aria-label="Bill Date"
              value={billingDate}
              onChange={(e) => setBillingDate(e.target.value)}
            />
          </label>
        </div>
      </div>

      {/* Export-options modal */}
      {showExportModal && (
        <div className="ud-modal-overlay" onClick={() => setShowExportModal(false)}>
          <div className="ud-modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2>Export Meter Records</h2>
                <p>Select rooms to include in the exported Excel sheet</p>
              </div>
              <button type="button" className="ud-modal-close" onClick={() => setShowExportModal(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {floorOptions.length > 0 && (
                <div className="ud-ov-field">
                  <label>Floor</label>
                  <select
                    className="ud-ov-input"
                    value={selectedFloor}
                    disabled={isSingleLockedFloor}
                    onChange={(e) => handleFloorChange(e.target.value)}
                  >
                    {!isSingleLockedFloor && (
                      <option value="">
                        {isFloorRestricted ? `All Allowed Floors (${floorOptions.length})` : 'All Floors'}
                      </option>
                    )}
                    {floorOptions.map((f) => (
                      <option key={f.floorNumber} value={String(f.floorNumber)}>
                        {f.floorLabel}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13 }}>
                Which rooms would you like to include in the exported sheet
                {selectedFloorLabel ? ` (${selectedFloorLabel})` : ''}?
              </p>
            </div>
            <div className="ud-modal-footer">
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => doExport(false)}>
                All Rooms
              </button>
              <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={() => doExport(true)}>
                Occupied Rooms Only
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Preview table or empty instructions */}
      {previewRows ? (
        <>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              marginBottom: 14,
            }}
          >
            <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700 }}>
              Preview — {previewRows.length} row{previewRows.length === 1 ? '' : 's'} from "{pendingFile?.name}"
              {selectedFloorLabel ? ` · ${selectedFloorLabel}` : ''}
            </h3>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={handleCancelPreview} disabled={importing}>
                Cancel
              </button>
              <PermissionGuard permission="meter.create">
                <button type="button" className="pms-act-btn pms-act-btn--primary" onClick={handleConfirmImport} disabled={importing}>
                  {importing ? 'Importing…' : 'Confirm Import'}
                </button>
              </PermissionGuard>
            </div>
          </div>

          {previewRows.some((r) => r.unbilledConflict) && (
            <div
              style={{
                marginBottom: 12,
                padding: '10px 14px',
                borderRadius: 10,
                border: '1px solid rgba(245, 158, 11, 0.35)',
                background: 'rgba(245, 158, 11, 0.08)',
                color: '#f59e0b',
                fontSize: 13,
              }}
            >
              {previewRows.filter((r) => r.unbilledConflict).length} meter row(s) have an unbilled previous-period schedule and will be skipped until billed or cancelled.
            </div>
          )}

          {previewRows.some((r) => r.zeroUsage && !r.unbilledConflict && (r.maintenanceFee ?? 0) > 0) && (
            <div
              style={{
                marginBottom: 12,
                padding: '10px 14px',
                borderRadius: 10,
                border: '1px solid rgba(16, 185, 129, 0.35)',
                background: 'rgba(16, 185, 129, 0.08)',
                color: '#10b981',
                fontSize: 13,
              }}
            >
              {previewRows.filter((r) => r.zeroUsage && !r.unbilledConflict && (r.maintenanceFee ?? 0) > 0).length} meter row(s) have 0 usage with a configured Meter Maintenance Fee — they will bill the Maintenance Fee only.
            </div>
          )}

          {previewRows.some((r) => r.zeroUsage && !r.unbilledConflict && !(r.maintenanceFee ?? 0)) && (
            <div
              style={{
                marginBottom: 12,
                padding: '10px 14px',
                borderRadius: 10,
                border: '1px solid rgba(148, 163, 184, 0.3)',
                background: 'rgba(148, 163, 184, 0.08)',
                color: 'var(--text-secondary)',
                fontSize: 13,
              }}
            >
              {previewRows.filter((r) => r.zeroUsage && !r.unbilledConflict && !(r.maintenanceFee ?? 0)).length} meter row(s) have 0 usage — they will be recorded in history only without creating a bill.
            </div>
          )}

          <div className="billing-table-wrap">
            <TableScrollWrapper>
              {(() => {
                const showMaintFeeCol = previewRows.some((r) => (r.maintenanceFee ?? 0) > 0);
                return (
              <table className="billing-table">
                <thead>
                  <tr>
                    <th style={{ whiteSpace: 'nowrap' }}>Tenant</th>
                    <th style={{ whiteSpace: 'nowrap' }}>P Unit</th>
                    <th style={{ whiteSpace: 'nowrap' }}>Floor</th>
                    <th style={{ whiteSpace: 'nowrap' }}>Meter Type</th>
                    <th style={{ whiteSpace: 'nowrap' }}>Meter No</th>
                    <th style={{ whiteSpace: 'nowrap' }}>Category</th>
                    <th className="text-right" style={{ whiteSpace: 'nowrap' }}>Rate</th>
                    <th className="text-right" style={{ whiteSpace: 'nowrap' }}>Start Unit</th>
                    <th className="text-right" style={{ whiteSpace: 'nowrap' }}>End Unit</th>
                    <th className="text-right" style={{ whiteSpace: 'nowrap' }}>Total Unit</th>
                    {showMaintFeeCol && (
                      <th className="text-right" style={{ whiteSpace: 'nowrap' }}>Maint. Fee</th>
                    )}
                    <th style={{ whiteSpace: 'nowrap' }}>Start Date</th>
                    <th style={{ whiteSpace: 'nowrap' }}>End Date</th>
                    <th style={{ whiteSpace: 'nowrap' }}>Bill Date</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((r, i) => (
                    <tr
                      key={i}
                      title={r.unbilledConflict || undefined}
                      style={r.unbilledConflict ? { background: 'rgba(245, 158, 11, 0.08)' } : undefined}
                    >
                      <td>{r.tenant || '—'}</td>
                      <td>{r.unitCode}</td>
                      <td>{r.floor || '—'}</td>
                      <td>{r.meterType}</td>
                      <td>
                        <span className="cell-mono">{r.meterNo}</span>
                        {r.unbilledConflict && (
                          <div style={{ fontSize: 11, color: '#f59e0b', marginTop: 2 }}>
                            {r.unbilledConflict}
                          </div>
                        )}
                        {!r.unbilledConflict && r.zeroUsage && (r.maintenanceFee ?? 0) > 0 && (
                          <div style={{ fontSize: 11, color: '#10b981', marginTop: 2 }}>
                            Zero usage — Maint. Fee only
                          </div>
                        )}
                        {!r.unbilledConflict && r.zeroUsage && !(r.maintenanceFee ?? 0) && (
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                            Zero usage — history only (no bill)
                          </div>
                        )}
                      </td>
                      <td style={{ textTransform: 'capitalize' }}>{r.category}</td>
                      <td className="text-right">{formatFullAmount(r.rate)}</td>
                      <td className="text-right">{r.startUnit.toLocaleString()}</td>
                      <td className="text-right">{r.endUnit.toLocaleString()}</td>
                      <td className="text-right">{r.quantity.toLocaleString()}</td>
                      {showMaintFeeCol && (
                        <td className="text-right">
                          {(r.maintenanceFee ?? 0) > 0 ? formatFullAmount(r.maintenanceFee!) : '—'}
                        </td>
                      )}
                      <td>{r.startDate}</td>
                      <td>{r.endDate}</td>
                      <td>{r.billDate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
                );
              })()}
            </TableScrollWrapper>
          </div>
        </>
      ) : (
        <div
          className="billing-table-wrap"
          style={{
            padding: '56px 24px',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            gap: 10,
            color: 'var(--text-muted)',
          }}
        >
          <Gauge size={34} style={{ opacity: 0.7 }} />
          <p style={{ margin: 0, fontSize: '0.92rem', color: 'var(--text-secondary)' }}>
            Export a billing sheet for the meters on this property, fill in the readings, then Import it back.
          </p>
          <p style={{ margin: 0, fontSize: '0.8rem', opacity: 0.75 }}>
            You'll see a preview of the parsed rows before anything is saved.
          </p>
        </div>
      )}
    </div>
  );
}
