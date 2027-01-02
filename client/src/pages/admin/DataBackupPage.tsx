import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import {
  Database,
  Download,
  Upload,
  RotateCcw,
  Trash2,
  Clock,
  HardDrive,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Plus,
  CalendarClock,
  X,
} from 'lucide-react';
import {
  useGetBackupsQuery,
  useCreateBackupMutation,
  useUpdateBackupScheduleMutation,
  useRestoreBackupMutation,
  useRestoreBackupFromFileMutation,
  useDeleteBackupMutation,
  useLazyDownloadBackupQuery,
  type BackupJobItem,
} from '../../store/api/integrationsApi';
import { PermissionGuard } from '../../components/guards/PermissionGuard';
import { useConfirm } from '../../components/DialogProvider';
import { triggerUrlDownload } from '../../utils/downloadFile';
import { TableScrollWrapper } from '../../components/TableScrollWrapper';
import { TableSkeletonRows } from '../../components/common/SkeletonLoaders';
import './BillingPage/BillingPage.css';

const DAYS_OF_WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildDefaultBackupName(d = new Date()): string {
  return `backup_${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
}

export default function DataBackupPage() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { data, isLoading, isFetching } = useGetBackupsQuery();
  const [createBackup, { isLoading: creating }] = useCreateBackupMutation();
  const [updateSchedule, { isLoading: savingSchedule }] = useUpdateBackupScheduleMutation();
  const [restoreBackup, { isLoading: restoring }] = useRestoreBackupMutation();
  const [restoreFromFile, { isLoading: restoringFile }] = useRestoreBackupFromFileMutation();
  const [deleteBackup] = useDeleteBackupMutation();
  const [downloadBackup] = useLazyDownloadBackupQuery();

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [backupFileName, setBackupFileName] = useState('');
  const [backupNotes, setBackupNotes] = useState('');
  const [backupProgress, setBackupProgress] = useState(0);
  const [restoreProgress, setRestoreProgress] = useState(0);
  const [restoreTarget, setRestoreTarget] = useState<BackupJobItem | null>(null);
  const [restoreConfirmInput, setRestoreConfirmInput] = useState('');
  const [showUploadRestoreModal, setShowUploadRestoreModal] = useState(false);
  const [uploadRestoreFile, setUploadRestoreFile] = useState<File | null>(null);
  const [uploadRestoreConfirm, setUploadRestoreConfirm] = useState('');
  const [uploadRestoreProgress, setUploadRestoreProgress] = useState(0);
  const restoreFileInputRef = useRef<HTMLInputElement>(null);
  const activeIntervalsRef = useRef<Set<number>>(new Set());
  const activeTimeoutsRef = useRef<Set<number>>(new Set());

  const startTrackedInterval = (fn: () => void, ms: number): number => {
    const id = window.setInterval(fn, ms);
    activeIntervalsRef.current.add(id);
    return id;
  };

  const clearTrackedInterval = (id: number) => {
    window.clearInterval(id);
    activeIntervalsRef.current.delete(id);
  };

  const scheduleTrackedTimeout = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      activeTimeoutsRef.current.delete(id);
      fn();
    }, ms);
    activeTimeoutsRef.current.add(id);
  };

  useEffect(() => {
    const intervals = activeIntervalsRef.current;
    const timeouts = activeTimeoutsRef.current;
    return () => {
      intervals.forEach((id) => window.clearInterval(id));
      intervals.clear();
      timeouts.forEach((id) => window.clearTimeout(id));
      timeouts.clear();
    };
  }, []);

  // Schedule form state
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedFreq, setSchedFreq] = useState<'daily' | 'weekly'>('daily');
  const [schedTime, setSchedTime] = useState('02:00');
  const [schedDay, setSchedDay] = useState(0);
  const [schedRetention, setSchedRetention] = useState(7);

  const backups = data?.backups ?? [];
  const schedule = data?.schedule;
  const summary = data?.summary;

  useEffect(() => {
    if (!schedule) return;
    setSchedEnabled(schedule.enabled);
    setSchedFreq(schedule.frequency);
    setSchedTime(`${pad2(schedule.runHour)}:${pad2(schedule.runMinute)}`);
    setSchedDay(schedule.dayOfWeek);
    setSchedRetention(schedule.retentionCount);
  }, [schedule]);

  const handleBackupNow = async () => {
    setBackupProgress(8);
    const timer = startTrackedInterval(() => {
      setBackupProgress((prev) => {
        if (prev >= 92) return prev;
        const step = prev < 40 ? 9 : prev < 70 ? 5 : 2;
        return Math.min(92, prev + step);
      });
    }, 350);

    try {
      await createBackup({
        customName: backupFileName.trim() || undefined,
        notes: backupNotes.trim() || undefined,
      }).unwrap();
      clearTrackedInterval(timer);
      setBackupProgress(100);
      toast.success('Database backup created successfully');
      scheduleTrackedTimeout(() => {
        setShowCreateModal(false);
        setBackupFileName('');
        setBackupNotes('');
        setBackupProgress(0);
      }, 350);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      clearTrackedInterval(timer);
      setBackupProgress(0);
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to create backup');
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const [hStr, mStr] = schedTime.split(':');
    const runHour = Math.max(0, Math.min(23, parseInt(hStr || '2', 10) || 0));
    const runMinute = Math.max(0, Math.min(59, parseInt(mStr || '0', 10) || 0));
    try {
      await updateSchedule({
        enabled: schedEnabled,
        frequency: schedFreq,
        runHour,
        runMinute,
        dayOfWeek: schedDay,
        retentionCount: schedRetention,
      }).unwrap();
      toast.success(schedEnabled ? 'Auto backup schedule saved' : 'Auto backup disabled');
      setShowScheduleModal(false);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to save schedule');
    }
  };

  const handleDownload = async (item: BackupJobItem) => {
    setDownloadingId(item.id);
    try {
      const blobUrl = await downloadBackup(item.id, false).unwrap();
      if (!blobUrl) throw new Error('Download failed');
      triggerUrlDownload(blobUrl, item.filename, 60_000);
    } catch {
      toast.error('Failed to download backup file');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async (item: BackupJobItem) => {
    const ok = await confirm({
      title: 'Delete Backup',
      message: `Permanently delete backup "${item.filename}"? This cannot be undone.`,
      variant: 'danger',
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    try {
      await deleteBackup(item.id).unwrap();
      toast.success('Backup deleted');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      toast.error(_errObj.data?.errors?.[0]?.message || 'Failed to delete backup');
    }
  };

  const handleRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreTarget) return;
    if (restoreConfirmInput.trim() !== 'RESTORE') {
      toast.error('Please type RESTORE in capital letters to confirm');
      return;
    }
    setRestoreProgress(8);
    const timer = startTrackedInterval(() => {
      setRestoreProgress((prev) => {
        if (prev >= 92) return prev;
        const step = prev < 35 ? 7 : prev < 70 ? 4 : 2;
        return Math.min(92, prev + step);
      });
    }, 450);

    try {
      await restoreBackup({ id: restoreTarget.id, confirmText: 'RESTORE' }).unwrap();
      clearTrackedInterval(timer);
      setRestoreProgress(100);
      toast.success('Database restored successfully (a pre-restore safety backup was saved)');
      scheduleTrackedTimeout(() => {
        setRestoreTarget(null);
        setRestoreConfirmInput('');
        setRestoreProgress(0);
      }, 400);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      clearTrackedInterval(timer);
      setRestoreProgress(0);
      toast.error(_errObj.data?.errors?.[0]?.message || 'Restore failed');
    }
  };

  const handleUploadRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadRestoreFile) {
      toast.error('Please select a .sql.gz or .sql backup file');
      return;
    }
    if (uploadRestoreConfirm.trim() !== 'RESTORE') {
      toast.error('Please type RESTORE in capital letters to confirm');
      return;
    }
    setUploadRestoreProgress(8);
    const timer = startTrackedInterval(() => {
      setUploadRestoreProgress((prev) => {
        if (prev >= 92) return prev;
        const step = prev < 35 ? 7 : prev < 70 ? 4 : 2;
        return Math.min(92, prev + step);
      });
    }, 450);

    try {
      const fd = new FormData();
      fd.append('file', uploadRestoreFile);
      fd.append('confirmText', 'RESTORE');
      await restoreFromFile(fd).unwrap();
      clearTrackedInterval(timer);
      setUploadRestoreProgress(100);
      toast.success('Database restored from uploaded file (a pre-restore safety backup was saved)');
      scheduleTrackedTimeout(() => {
        setShowUploadRestoreModal(false);
        setUploadRestoreFile(null);
        setUploadRestoreConfirm('');
        setUploadRestoreProgress(0);
      }, 400);
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      clearTrackedInterval(timer);
      setUploadRestoreProgress(0);
      toast.error(_errObj.data?.errors?.[0]?.message || 'Restore from file failed');
    }
  };

  const scheduleSummaryText = schedule?.enabled
    ? schedule.frequency === 'weekly'
      ? `Weekly (${DAYS_OF_WEEK[schedule.dayOfWeek]} ${pad2(schedule.runHour)}:${pad2(schedule.runMinute)})`
      : `Daily at ${pad2(schedule.runHour)}:${pad2(schedule.runMinute)}`
    : 'Disabled';

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg">
            <Database size={22} />
          </div>
          <div>
            <h1>Data Backup</h1>
            <p>{summary ? `${summary.totalBackups} backups stored` : 'Database backups & auto schedule'}</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <PermissionGuard hideWhenDenied permission="developer-backups.write">
            <button
              type="button"
              className="pms-act-btn pms-act-btn--outline"
              onClick={() => {
                setUploadRestoreFile(null);
                setUploadRestoreConfirm('');
                setUploadRestoreProgress(0);
                setShowUploadRestoreModal(true);
              }}
            >
              <Upload size={14} />
              <span>Restore from File</span>
            </button>
            <button
              type="button"
              className="pms-act-btn pms-act-btn--accent-soft"
              onClick={() => setShowScheduleModal(true)}
            >
              <CalendarClock size={14} />
              <span>Auto Schedule</span>
            </button>
            <button
              type="button"
              className="pms-act-btn pms-act-btn--primary"
              disabled={creating}
              onClick={() => {
                setBackupFileName(buildDefaultBackupName());
                setBackupNotes('');
                setShowCreateModal(true);
              }}
            >
              {creating ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
              <span>{creating ? 'Backing up…' : 'Backup Now'}</span>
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

      {/* 4-Card Summary Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--bg-card, #111c17)', border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Total Backups</span>
            <Database size={15} style={{ color: '#10b981' }} />
          </div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{summary?.totalBackups ?? 0}</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
            Engine: {summary?.pgDumpAvailable ? 'PostgreSQL pg_dump' : 'JSON Snapshot'}
          </div>
        </div>

        <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--bg-card, #111c17)', border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Storage Used</span>
            <HardDrive size={15} style={{ color: '#38bdf8' }} />
          </div>
          <div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{formatBytes(summary?.totalSizeBytes ?? 0)}</div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
            Gzip compressed archives
          </div>
        </div>

        <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--bg-card, #111c17)', border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Auto Schedule</span>
            <CalendarClock size={15} style={{ color: schedule?.enabled ? '#10b981' : 'var(--text-muted)' }} />
          </div>
          <div style={{ fontSize: '0.96rem', fontWeight: 700, color: schedule?.enabled ? '#10b981' : 'var(--text-secondary)' }}>
            {scheduleSummaryText}
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 4 }}>
            Keep last {schedule?.retentionCount ?? 7} scheduled backups
          </div>
        </div>

        <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--bg-card, #111c17)', border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Last Backup</span>
            <Clock size={15} style={{ color: '#f59e0b' }} />
          </div>
          <div style={{ fontSize: '0.96rem', fontWeight: 700 }}>
            {summary?.lastBackupAt ? format(new Date(summary.lastBackupAt), 'dd MMM yyyy, HH:mm') : 'Never'}
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 4 }}>
            {summary?.lastBackupAt ? 'Healthy & verified' : 'Run your first backup'}
          </div>
        </div>
      </div>

      {/* Backups Table */}
      <div className="billing-table-wrap">
        <TableScrollWrapper>
          <table className="billing-table">
            <thead>
              <tr>
                <th>Backup File</th>
                <th className="text-center">Type</th>
                <th className="text-center">Format</th>
                <th className="text-right">Size</th>
                <th className="text-center">Status</th>
                <th>Created</th>
                <th className="text-right" style={{ width: 220 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading || (isFetching && backups.length === 0) ? (
                <TableSkeletonRows columns={7} rows={5} />
              ) : backups.length === 0 ? (
                <tr>
                  <td colSpan={7} className="billing-empty">
                    No backups yet. Click <strong>Backup Now</strong> to create your first database snapshot.
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <div className="cell-primary" style={{ fontWeight: 600, fontFamily: 'monospace', fontSize: '0.82rem' }}>
                        {b.filename}
                      </div>
                      {b.notes && (
                        <div
                          title={b.notes}
                          style={{
                            fontSize: '0.74rem',
                            color: 'var(--text-muted)',
                            maxWidth: 320,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {b.notes}
                        </div>
                      )}
                      {b.errorMessage && (
                        <div style={{ fontSize: '0.74rem', color: '#f87171' }}>{b.errorMessage}</div>
                      )}
                    </td>
                    <td className="text-center">
                      <span className={`inv-status inv-status--${b.triggerType === 'scheduled' ? 'sent' : 'issued'}`}>
                        {b.triggerType}
                      </span>
                    </td>
                    <td className="text-center">
                      <span style={{ fontSize: '0.78rem', fontWeight: 600, textTransform: 'uppercase' }}>
                        {b.format}
                      </span>
                    </td>
                    <td className="text-right" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {formatBytes(b.sizeBytes)}
                    </td>
                    <td className="text-center">
                      <span className={`inv-status inv-status--${b.status === 'completed' ? 'paid' : 'overdue'}`}>
                        {b.status === 'completed' ? <CheckCircle2 size={11} style={{ marginRight: 3 }} /> : null}
                        {b.status}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontSize: '0.82rem', whiteSpace: 'nowrap' }}>
                        {b.createdAt ? format(new Date(b.createdAt), 'dd MMM yyyy, HH:mm') : '—'}
                      </div>
                    </td>
                    <td className="text-right">
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {b.fileExists && (
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--outline"
                            style={{ height: 28, padding: '0 9px', fontSize: '0.75rem' }}
                            disabled={downloadingId === b.id}
                            onClick={() => handleDownload(b)}
                            title="Download backup"
                          >
                            {downloadingId === b.id ? <Loader2 size={12} className="spin" /> : <Download size={12} />}
                            <span>Download</span>
                          </button>
                        )}
                        <PermissionGuard hideWhenDenied permission="developer-backups.write">
                          {b.fileExists && b.format === 'sql.gz' && (
                            <button
                              type="button"
                              className="pms-act-btn pms-act-btn--accent-soft"
                              style={{ height: 28, padding: '0 9px', fontSize: '0.75rem' }}
                              onClick={() => {
                                setRestoreTarget(b);
                                setRestoreConfirmInput('');
                              }}
                              title="Restore database from this backup"
                            >
                              <RotateCcw size={12} />
                              <span>Restore</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="pms-act-btn pms-act-btn--danger"
                            style={{ height: 28, padding: '0 8px' }}
                            onClick={() => handleDelete(b)}
                            title="Delete backup"
                          >
                            <Trash2 size={12} />
                          </button>
                        </PermissionGuard>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* Create Backup Modal */}
      {showCreateModal &&
        createPortal(
          <div className="modal-overlay" onClick={() => !creating && setShowCreateModal(false)}>
            <div
              className="modal-box"
              style={{ maxWidth: 460, width: '100%', padding: 0, overflow: 'hidden', borderRadius: 16 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Database size={18} style={{ color: '#10b981' }} />
                  <h3 style={{ margin: 0, fontSize: '1rem' }}>Create Manual Backup</h3>
                </div>
                <button type="button" onClick={() => setShowCreateModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <X size={16} />
                </button>
              </div>
              <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                  Creates a compressed full PostgreSQL backup archive stored securely on the server. You can download it immediately after completion.
                </p>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <label style={{ margin: 0 }}>Backup File Name (optional)</label>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {backupFileName.length} / 60
                    </span>
                  </div>
                  <input
                    className="input-full"
                    maxLength={60}
                    value={backupFileName}
                    onChange={(e) => setBackupFileName(e.target.value)}
                    placeholder="e.g. before-dec-billing"
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <label style={{ margin: 0 }}>Notes (optional)</label>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      {backupNotes.length} / 50
                    </span>
                  </div>
                  <input
                    className="input-full"
                    maxLength={50}
                    disabled={creating}
                    value={backupNotes}
                    onChange={(e) => setBackupNotes(e.target.value)}
                    placeholder="e.g. Before monthly billing run"
                  />
                </div>

                {(creating || backupProgress > 0) && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'rgba(16, 185, 129, 0.08)',
                      border: '1px solid rgba(16, 185, 129, 0.28)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem' }}>
                      <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                        {backupProgress >= 100
                          ? 'Backup completed!'
                          : backupProgress >= 75
                            ? 'Compressing backup archive…'
                            : backupProgress >= 35
                              ? 'Exporting database tables…'
                              : 'Connecting to database…'}
                      </span>
                      <strong style={{ color: '#10b981', fontVariantNumeric: 'tabular-nums' }}>
                        {backupProgress}%
                      </strong>
                    </div>
                    <div
                      style={{
                        height: 7,
                        borderRadius: 999,
                        background: 'rgba(143, 181, 162, 0.2)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          height: '100%',
                          width: `${backupProgress}%`,
                          borderRadius: 999,
                          background: 'linear-gradient(90deg, #10b981, #34d399)',
                          transition: 'width 0.28s ease',
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px', background: 'rgba(0,0,0,0.16)', borderTop: '1px solid var(--border)' }}>
                <button type="button" className="pms-act-btn pms-act-btn--outline" disabled={creating} onClick={() => setShowCreateModal(false)}>
                  Cancel
                </button>
                <button type="button" className="pms-act-btn pms-act-btn--primary" disabled={creating} onClick={handleBackupNow}>
                  {creating ? <Loader2 size={13} className="spin" /> : <Database size={13} />}
                  <span>{creating ? `Creating… ${backupProgress}%` : 'Start Backup'}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Auto Schedule Modal */}
      {showScheduleModal &&
        createPortal(
          <div className="modal-overlay" onClick={() => setShowScheduleModal(false)}>
            <div
              className="modal-box"
              style={{ maxWidth: 480, width: '100%', padding: 0, overflow: 'hidden', borderRadius: 16 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <CalendarClock size={18} style={{ color: '#10b981' }} />
                  <h3 style={{ margin: 0, fontSize: '1rem' }}>Auto Backup Schedule</h3>
                </div>
                <button type="button" onClick={() => setShowScheduleModal(false)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleSaveSchedule}>
                <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>Enable Automatic Backups</div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>Run scheduled backups automatically in the background</div>
                    </div>
                    <button
                      type="button"
                      className={`toggle-switch ${schedEnabled ? 'on' : ''}`}
                      onClick={() => setSchedEnabled((v) => !v)}
                    >
                      <span className="toggle-knob" />
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ marginBottom: 6, display: 'block' }}>Frequency</label>
                      <select className="input-full" value={schedFreq} onChange={(e) => setSchedFreq(e.target.value as 'daily' | 'weekly')}>
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                      </select>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ marginBottom: 6, display: 'block' }}>Run Time (Server Time)</label>
                      <input type="time" className="input-full" value={schedTime} onChange={(e) => setSchedTime(e.target.value)} />
                    </div>
                  </div>

                  {schedFreq === 'weekly' && (
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ marginBottom: 6, display: 'block' }}>Day of Week</label>
                      <select className="input-full" value={schedDay} onChange={(e) => setSchedDay(Number(e.target.value))}>
                        {DAYS_OF_WEEK.map((d, idx) => (
                          <option key={d} value={idx}>{d}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ marginBottom: 6, display: 'block' }}>Retention (Keep Last N Scheduled Backups)</label>
                    <select className="input-full" value={schedRetention} onChange={(e) => setSchedRetention(Number(e.target.value))}>
                      <option value={3}>Last 3 backups</option>
                      <option value={7}>Last 7 backups (Recommended)</option>
                      <option value={14}>Last 14 backups</option>
                      <option value={30}>Last 30 backups</option>
                      <option value={60}>Last 60 backups</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px', background: 'rgba(0,0,0,0.16)', borderTop: '1px solid var(--border)' }}>
                  <button type="button" className="pms-act-btn pms-act-btn--outline" onClick={() => setShowScheduleModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="pms-act-btn pms-act-btn--primary" disabled={savingSchedule}>
                    {savingSchedule ? <Loader2 size={13} className="spin" /> : null}
                    <span>{savingSchedule ? 'Saving…' : 'Save Schedule'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {/* Restore Confirmation Modal */}
      {restoreTarget &&
        createPortal(
          <div className="modal-overlay" onClick={() => !restoring && setRestoreTarget(null)}>
            <div
              className="modal-box"
              style={{ maxWidth: 460, width: '100%', padding: 0, overflow: 'hidden', borderRadius: 16 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <AlertTriangle size={18} style={{ color: '#ef4444' }} />
                  <h3 style={{ margin: 0, fontSize: '1rem' }}>Restore Database</h3>
                </div>
                <button type="button" onClick={() => setRestoreTarget(null)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleRestore}>
                <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                    This will restore the database from <strong>{restoreTarget.filename}</strong>. A safety backup of the current database will be taken automatically first.
                  </p>
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ marginBottom: 6, display: 'block' }}>
                      Type <strong>RESTORE</strong> to confirm
                    </label>
                    <input
                      className="input-full"
                      disabled={restoring}
                      value={restoreConfirmInput}
                      onChange={(e) => setRestoreConfirmInput(e.target.value)}
                      placeholder="RESTORE"
                      autoFocus
                    />
                  </div>

                  {(restoring || restoreProgress > 0) && (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        background: 'rgba(239, 68, 68, 0.08)',
                        border: '1px solid rgba(239, 68, 68, 0.28)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem' }}>
                        <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                          {restoreProgress >= 100
                            ? 'Database restored!'
                            : restoreProgress >= 65
                              ? 'Restoring database tables…'
                              : restoreProgress >= 35
                                ? 'Decompressing backup archive…'
                                : 'Creating pre-restore safety backup…'}
                        </span>
                        <strong style={{ color: restoreProgress >= 100 ? '#10b981' : '#f87171', fontVariantNumeric: 'tabular-nums' }}>
                          {restoreProgress}%
                        </strong>
                      </div>
                      <div
                        style={{
                          height: 7,
                          borderRadius: 999,
                          background: 'rgba(143, 181, 162, 0.2)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: `${restoreProgress}%`,
                            borderRadius: 999,
                            background: restoreProgress >= 100
                              ? 'linear-gradient(90deg, #10b981, #34d399)'
                              : 'linear-gradient(90deg, #ef4444, #f97316)',
                            transition: 'width 0.3s ease',
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px', background: 'rgba(0,0,0,0.16)', borderTop: '1px solid var(--border)' }}>
                  <button type="button" className="pms-act-btn pms-act-btn--outline" disabled={restoring} onClick={() => setRestoreTarget(null)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="pms-act-btn pms-act-btn--danger"
                    disabled={restoring || restoreConfirmInput.trim() !== 'RESTORE'}
                  >
                    {restoring ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />}
                    <span>{restoring ? `Restoring… ${restoreProgress}%` : 'Restore Database'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
      {/* Upload & Restore From Device Modal */}
      {showUploadRestoreModal &&
        createPortal(
          <div className="modal-overlay" onClick={() => !restoringFile && setShowUploadRestoreModal(false)}>
            <div
              className="modal-box"
              style={{ maxWidth: 480, width: '100%', padding: 0, overflow: 'hidden', borderRadius: 16 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Upload size={18} style={{ color: '#ef4444' }} />
                  <h3 style={{ margin: 0, fontSize: '1rem' }}>Restore Backup from Device</h3>
                </div>
                <button
                  type="button"
                  disabled={restoringFile}
                  onClick={() => setShowUploadRestoreModal(false)}
                  style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleUploadRestore}>
                <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                    Upload a <strong>.sql.gz</strong> or <strong>.sql</strong> backup file from your device to restore the database. A pre-restore safety backup will be created automatically first.
                  </p>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ marginBottom: 6, display: 'block' }}>Backup File (.sql.gz or .sql)</label>
                    <input
                      ref={restoreFileInputRef}
                      type="file"
                      accept=".gz,.sql,.sql.gz"
                      disabled={restoringFile}
                      style={{ display: 'none' }}
                      onChange={(e) => setUploadRestoreFile(e.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      disabled={restoringFile}
                      onClick={() => restoreFileInputRef.current?.click()}
                      style={{
                        width: '100%',
                        padding: uploadRestoreFile ? '12px 14px' : '18px 14px',
                        borderRadius: 12,
                        border: `1.5px dashed ${uploadRestoreFile ? 'rgba(16, 185, 129, 0.55)' : 'rgba(143, 181, 162, 0.35)'}`,
                        background: uploadRestoreFile ? 'rgba(16, 185, 129, 0.08)' : 'rgba(255, 255, 255, 0.025)',
                        color: 'var(--text-primary)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: uploadRestoreFile ? 'space-between' : 'center',
                        gap: 10,
                        cursor: restoringFile ? 'not-allowed' : 'pointer',
                        fontFamily: 'inherit',
                        textAlign: 'left',
                      }}
                    >
                      {uploadRestoreFile ? (
                        <>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                            <div
                              style={{
                                width: 34,
                                height: 34,
                                borderRadius: 9,
                                background: 'rgba(16, 185, 129, 0.16)',
                                color: '#10b981',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              <Database size={16} />
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: '0.84rem',
                                  fontWeight: 700,
                                  color: 'var(--text-primary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {uploadRestoreFile.name}
                              </div>
                              <div style={{ fontSize: '0.73rem', color: '#10b981', marginTop: 2 }}>
                                {formatBytes(uploadRestoreFile.size)} · Click to change file
                              </div>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
                          <Upload size={20} style={{ color: '#10b981' }} />
                          <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                            Click to choose backup file
                          </span>
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                            Supports .sql.gz and .sql (max 500 MB)
                          </span>
                        </div>
                      )}
                    </button>
                  </div>

                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label style={{ marginBottom: 6, display: 'block' }}>
                      Type <strong>RESTORE</strong> to confirm
                    </label>
                    <input
                      className="input-full"
                      disabled={restoringFile}
                      value={uploadRestoreConfirm}
                      onChange={(e) => setUploadRestoreConfirm(e.target.value)}
                      placeholder="RESTORE"
                    />
                  </div>

                  {(restoringFile || uploadRestoreProgress > 0) && (
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: 10,
                        background: 'rgba(239, 68, 68, 0.08)',
                        border: '1px solid rgba(239, 68, 68, 0.28)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem' }}>
                        <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                          {uploadRestoreProgress >= 100
                            ? 'Database restored!'
                            : uploadRestoreProgress >= 65
                              ? 'Restoring database tables…'
                              : uploadRestoreProgress >= 35
                                ? 'Uploading & decompressing file…'
                                : 'Creating pre-restore safety backup…'}
                        </span>
                        <strong style={{ color: uploadRestoreProgress >= 100 ? '#10b981' : '#f87171', fontVariantNumeric: 'tabular-nums' }}>
                          {uploadRestoreProgress}%
                        </strong>
                      </div>
                      <div style={{ height: 7, borderRadius: 999, background: 'rgba(143, 181, 162, 0.2)', overflow: 'hidden' }}>
                        <div
                          style={{
                            height: '100%',
                            width: `${uploadRestoreProgress}%`,
                            borderRadius: 999,
                            background: uploadRestoreProgress >= 100
                              ? 'linear-gradient(90deg, #10b981, #34d399)'
                              : 'linear-gradient(90deg, #ef4444, #f97316)',
                            transition: 'width 0.3s ease',
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, padding: '12px 20px', background: 'rgba(0,0,0,0.16)', borderTop: '1px solid var(--border)' }}>
                  <button type="button" className="pms-act-btn pms-act-btn--outline" disabled={restoringFile} onClick={() => setShowUploadRestoreModal(false)}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="pms-act-btn pms-act-btn--danger"
                    disabled={restoringFile || !uploadRestoreFile || uploadRestoreConfirm.trim() !== 'RESTORE'}
                  >
                    {restoringFile ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />}
                    <span>{restoringFile ? `Restoring… ${uploadRestoreProgress}%` : 'Upload & Restore'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
