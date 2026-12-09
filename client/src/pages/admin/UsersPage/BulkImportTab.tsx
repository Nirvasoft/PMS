/* ─── Bulk Import Tab ───────────────────────── */

import { useState, useRef } from 'react';
import toast from 'react-hot-toast';
import { UploadCloud, Download, FileText, X } from 'lucide-react';
import { useImportUsersMutation, type BulkImportResult } from '../../../store/api/usersApi';
import { PermissionGuard } from '../../../components/guards/PermissionGuard';
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';

const MAX_SIZE = 5 * 1024 * 1024; // matches the server's csvUpload limit

function formatSize(bytes: number) {
  return bytes < 1024 ? `${bytes} B`
    : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function BulkImportTab({ onViewUsers }: { onViewUsers?: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [importUsers, { isLoading: importing }] = useImportUsersMutation();
  const [results, setResults] = useState<BulkImportResult | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  /** Shared by the picker and the drop handler so both validate identically. */
  const acceptFile = (picked: File | undefined) => {
    if (!picked) return;
    if (!/\.csv$/i.test(picked.name)) {
      toast.error(`${picked.name} is not a CSV file`);
      return;
    }
    if (picked.size > MAX_SIZE) {
      toast.error(`${formatSize(picked.size)} is over the 5 MB limit`);
      return;
    }
    setFile(picked);
    setResults(null);
  };

  const clearFile = () => {
    setFile(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const downloadTemplate = () => {
    const csv = 'email,firstname,lastname,role\njohn.doe@example.com,John,Doe,Manager\njane.smith@example.com,Jane,Smith,Staff';
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'users_import_template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async () => {
    if (!file) { toast.error('Please select a CSV file'); return; }
    try {
      const res = await importUsers(file).unwrap();
      setResults(res.data);
      const summary = `Import done: ${res.data.created} created, ${res.data.skipped} skipped, ${res.data.errors} error${res.data.errors !== 1 ? 's' : ''}`;
      if (res.data.errors > 0) toast.error(summary);
      else toast.success(summary);
      clearFile();
    } catch (err: unknown) {
      const apiErr = err as { data?: { errors?: { message: string }[] }; error?: string };
      toast.error(apiErr.data?.errors?.[0]?.message || apiErr.error || 'Import failed');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Upload Card */}
      <div className="info-card" style={{ padding: '20px 22px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
              Bulk Import Users
            </h3>
            <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
              Upload a CSV file to create multiple users at once. Role names must match Roles &amp; Permissions.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={downloadTemplate}
            style={{ height: 34, padding: '0 12px', fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
          >
            <Download size={14} /> Download Template
          </button>
        </div>

        {/* Compact Columns Reference */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 14, fontSize: 12, color: 'var(--text-muted)' }}>
          <span>Columns:</span>
          <span className="role-chip">email *</span>
          <span className="role-chip" style={{ opacity: 0.8 }}>firstname</span>
          <span className="role-chip" style={{ opacity: 0.8 }}>lastname</span>
          <span className="role-chip" style={{ opacity: 0.8 }}>role</span>
        </div>

        <input
          type="file"
          accept=".csv,text/csv"
          ref={fileRef}
          id="csv-upload"
          style={{ display: 'none' }}
          onChange={(e) => acceptFile(e.target.files?.[0])}
        />

        {!file ? (
          <div
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); acceptFile(e.dataTransfer.files?.[0]); }}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              padding: '32px 20px',
              cursor: 'pointer',
              textAlign: 'center',
              border: `1.5px dashed ${dragging ? 'var(--accent)' : 'var(--border)'}`,
              borderRadius: 12,
              background: dragging ? 'var(--accent-subtle)' : 'var(--surface)',
              transition: 'border-color 0.15s ease, background 0.15s ease',
            }}
          >
            <UploadCloud size={28} style={{ color: 'var(--accent)' }} />
            <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)' }}>
              {dragging ? 'Drop CSV file here' : 'Drag a CSV file here, or click to browse'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>CSV only · up to 5 MB</div>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '12px 14px',
              border: '1px solid var(--border)',
              borderRadius: 12,
              background: 'var(--surface)',
            }}
          >
            <FileText size={22} style={{ color: 'var(--accent)', flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {file.name}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{formatSize(file.size)}</div>
            </div>
            <button
              type="button"
              onClick={clearFile}
              disabled={importing}
              title="Remove file"
              aria-label="Remove file"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 28,
                height: 28,
                padding: 0,
                flexShrink: 0,
                border: 'none',
                borderRadius: 8,
                background: 'transparent',
                color: 'var(--text-muted)',
                cursor: importing ? 'default' : 'pointer',
              }}
            >
              <X size={16} />
            </button>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
          {file && (
            <button type="button" className="btn btn-secondary" onClick={clearFile} disabled={importing}>
              Clear
            </button>
          )}
          <PermissionGuard permission="users.create">
            <button type="button" className="btn btn-primary" onClick={handleImport} disabled={importing || !file}>
              {importing ? 'Importing...' : 'Import Users'}
            </button>
          </PermissionGuard>
        </div>
      </div>

      {/* Compact Results Section */}
      {results && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            className="info-card"
            style={{
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13 }}>
              <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Import Summary</span>
              <span className="status-badge active">{results.created} Created</span>
              <span className="status-badge pending">{results.skipped} Skipped</span>
              <span className="status-badge inactive">{results.errors} Errors</span>
            </div>
            {results.created > 0 && onViewUsers && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={onViewUsers}
                style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
              >
                View Users
              </button>
            )}
          </div>

          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 240 }}>Email</th>
                    <th style={{ width: 120 }}>Status</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {results.results.map((r, i) => (
                    <tr key={i}>
                      <td style={{ fontWeight: 500 }}>{r.email || '—'}</td>
                      <td>
                        <span
                          className={`status-badge ${
                            r.status === 'created'
                              ? 'active'
                              : r.status === 'skipped'
                                ? 'pending'
                                : 'inactive'
                          }`}
                          style={{ textTransform: 'capitalize' }}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="text-small text-muted">{r.error || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>
        </div>
      )}
    </div>
  );
}
