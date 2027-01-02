import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  Check,
  Copy,
  Database,
  Eraser,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  useGetDataMaintenancePreviewQuery,
  usePurgeTransactionsMutation,
  type PurgeScope,
} from '../../../store/api/integrationsApi';
import { useGetPropertiesQuery } from '../../../store/api/propertiesApi';
import { useSelectedPropertyId } from '../../../hooks/useSelectedPropertyId';
import ComboBox, { type ComboBoxOption } from '../../../components/ComboBox';
import '../BillingPage/BillingPage.css';

const ALL_PROPERTIES_VALUE = '__ALL__';

const fmtNum = (n: number | undefined | null) => Number(n || 0).toLocaleString('en-US');

function extractErrorMessage(err: any, fallback = 'Failed to purge transactions'): string {
  if (!err) return fallback;
  const fromArray = err?.data?.errors?.[0]?.message;
  const fromErrorObj = err?.data?.error?.message;
  const fromMsg = err?.data?.message;
  const fromString = typeof err?.data === 'string' && err.data.trim()
    ? err.data.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400)
    : null;
  const fromRtk = typeof err?.error === 'string' && err.error.trim() ? err.error.trim() : null;
  const fromGeneric = typeof err?.message === 'string' && err.message.trim() ? err.message.trim() : null;

  const detail = fromArray || fromErrorObj || fromMsg || fromString || fromRtk || fromGeneric || fallback;
  const code = err?.data?.errors?.[0]?.code || err?.status || err?.originalStatus;
  if (code && !String(detail).includes(String(code))) {
    return `[${code}] ${detail}`;
  }
  return detail;
}

export default function DataMaintenancePage() {
  const navigate = useNavigate();
  const activePropertyId = useSelectedPropertyId();
  const { data: propsData } = useGetPropertiesQuery({ page: 1, limit: 200 });
  const properties = propsData?.data ?? [];

  const [targetValue, setTargetValue] = useState<string>(ALL_PROPERTIES_VALUE);
  const [initialized, setInitialized] = useState(false);
  const [autoBackup, setAutoBackup] = useState(true);
  const [showPurgeModal, setShowPurgeModal] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');
  const [purgeProgress, setPurgeProgress] = useState(0);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [copiedError, setCopiedError] = useState(false);
  const errorToastIdRef = useRef<string | null>(null);
  const purgeIntervalRef = useRef<number | null>(null);
  const purgeTimeoutRef = useRef<number | null>(null);
  const copyTimeoutRef = useRef<number | null>(null);

  const clearPurgeTimers = () => {
    if (purgeIntervalRef.current !== null) {
      window.clearInterval(purgeIntervalRef.current);
      purgeIntervalRef.current = null;
    }
    if (purgeTimeoutRef.current !== null) {
      window.clearTimeout(purgeTimeoutRef.current);
      purgeTimeoutRef.current = null;
    }
  };

  const dismissErrorToast = () => {
    if (errorToastIdRef.current) {
      toast.dismiss(errorToastIdRef.current);
      errorToastIdRef.current = null;
    }
  };

  useEffect(() => () => {
    dismissErrorToast();
    clearPurgeTimers();
    if (copyTimeoutRef.current !== null) {
      window.clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = null;
    }
  }, []);

  // Default to the sidebar's active property on first load (or All Properties if none selected)
  useEffect(() => {
    if (initialized) return;
    if (activePropertyId) {
      setTargetValue(activePropertyId);
      setInitialized(true);
    } else if (properties.length > 0) {
      setTargetValue(ALL_PROPERTIES_VALUE);
      setInitialized(true);
    }
  }, [activePropertyId, properties.length, initialized]);

  const propertyOptions = useMemo<ComboBoxOption[]>(() => [
    {
      id: ALL_PROPERTIES_VALUE,
      label: 'All Properties',
      sublabel: 'Company-wide — all properties & global logs',
    },
    ...properties.map((p) => ({
      id: p.id,
      label: p.name,
      sublabel: p.code || undefined,
    })),
  ], [properties]);

  const scope: PurgeScope = targetValue === ALL_PROPERTIES_VALUE ? 'all' : 'property';
  const effectivePropertyId = scope === 'property' ? targetValue : undefined;
  const skipPreview = scope === 'property' && !effectivePropertyId;

  const {
    data: preview,
    isLoading,
    isFetching,
    isError: previewIsError,
    error: previewError,
    refetch,
  } = useGetDataMaintenancePreviewQuery(
    { scope, propertyId: effectivePropertyId },
    { skip: skipPreview },
  );

  const [purgeTransactions, { isLoading: purging }] = usePurgeTransactionsMutation();

  const selectedProp = properties.find((p) => p.id === effectivePropertyId);
  const scopeLabel =
    scope === 'all'
      ? 'All Properties (Company-Wide)'
      : preview?.property?.name || selectedProp?.name || 'Selected Property';

  const canPurge = !isLoading && !isFetching && !purging && (scope === 'all' || Boolean(effectivePropertyId));

  const handleOpenPurgeModal = () => {
    dismissErrorToast();
    setConfirmInput('');
    setPurgeProgress(0);
    setPurgeError(null);
    setCopiedError(false);
    setShowPurgeModal(true);
  };

  const handleClosePurgeModal = () => {
    if (purging) return;
    dismissErrorToast();
    setPurgeError(null);
    setCopiedError(false);
    setShowPurgeModal(false);
  };

  const handleCopyError = async () => {
    if (!purgeError) return;
    try {
      await navigator.clipboard.writeText(purgeError);
      setCopiedError(true);
      if (copyTimeoutRef.current !== null) window.clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = window.setTimeout(() => {
        copyTimeoutRef.current = null;
        setCopiedError(false);
      }, 1800);
    } catch {
      /* ignore clipboard failures */
    }
  };

  const handleExecutePurge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmInput.trim() !== 'PURGE') {
      setPurgeError('Please type PURGE in uppercase to confirm.');
      return;
    }

    dismissErrorToast();
    clearPurgeTimers();
    setPurgeError(null);
    setCopiedError(false);
    setPurgeProgress(10);
    purgeIntervalRef.current = window.setInterval(() => {
      setPurgeProgress((prev) => {
        if (prev >= 90) return prev;
        const step = prev < 35 ? 8 : prev < 70 ? 5 : 2;
        return Math.min(90, prev + step);
      });
    }, 500);

    try {
      const result = await purgeTransactions({
        scope,
        propertyId: effectivePropertyId,
        confirmText: 'PURGE',
        autoBackup,
      }).unwrap();

      if (purgeIntervalRef.current !== null) {
        window.clearInterval(purgeIntervalRef.current);
        purgeIntervalRef.current = null;
      }
      setPurgeProgress(100);
      toast.success(
        `Purged ${fmtNum(result.totalDeleted)} transaction rows (${result.backupJob ? `Backup: ${result.backupJob.filename}` : 'Backup skipped'})`,
        { duration: 6000 },
      );
      purgeTimeoutRef.current = window.setTimeout(() => {
        purgeTimeoutRef.current = null;
        setShowPurgeModal(false);
        setConfirmInput('');
        setPurgeProgress(0);
        setPurgeError(null);
        refetch();
      }, 400);
    } catch (err: unknown) {
      if (purgeIntervalRef.current !== null) {
        window.clearInterval(purgeIntervalRef.current);
        purgeIntervalRef.current = null;
      }
      setPurgeProgress(0);
      const message = extractErrorMessage(err, 'Failed to purge transactions');
      setPurgeError(message);
      errorToastIdRef.current = toast.error(message, { duration: Infinity });
    }
  };

  return (
    <div className="billing-page">
      {/* Compact Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div
            className="page-icon-lg"
            style={{ background: 'rgba(239, 68, 68, 0.14)', color: '#f87171' }}
          >
            <Eraser size={22} />
          </div>
          <div>
            <h1>Data Maintenance</h1>
            <p>Purge transactions while preserving setup &amp; master data</p>
          </div>
        </div>
        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--accent-soft"
            onClick={() => navigate('/admin/developer/backups')}
          >
            <Database size={14} />
            <span>Data Backups</span>
          </button>
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            onClick={() => navigate('/dashboard')}
          >
            Close
          </button>
        </div>
      </div>

      {/* Single Compact Control Card */}
      <div
        style={{
          borderRadius: 12,
          border: '1px solid var(--border)',
          background: 'var(--bg-card, #111c17)',
          padding: '18px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        {/* Property ComboBox + Purge Action Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ flex: '1 1 300px', maxWidth: 420 }}>
            <label
              htmlFor="dm-property-combo"
              style={{
                display: 'block',
                fontSize: '0.72rem',
                fontWeight: 700,
                letterSpacing: '0.05em',
                textTransform: 'uppercase',
                color: 'var(--text-muted)',
                marginBottom: 6,
              }}
            >
              Property
            </label>
            <ComboBox
              id="dm-property-combo"
              value={targetValue}
              onChange={(val) => setTargetValue(val || ALL_PROPERTIES_VALUE)}
              options={propertyOptions}
              placeholder="Select property or All Properties…"
              emptyText="No properties found"
              clearable={false}
            />
          </div>

          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            style={{ height: 36 }}
            disabled={isFetching || skipPreview}
            onClick={() => refetch()}
            title="Refresh live counts"
          >
            <RefreshCw size={14} className={isFetching ? 'spin' : undefined} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            className="pms-act-btn pms-act-btn--danger"
            style={{ height: 36 }}
            disabled={!canPurge}
            onClick={handleOpenPurgeModal}
          >
            <Trash2 size={14} />
            <span>Purge Transactions</span>
          </button>
        </div>

        {/* 1-Line Live Summary Strip */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px 18px',
            padding: '10px 14px',
            borderRadius: 9,
            border: scope === 'all' ? '1px solid rgba(239, 68, 68, 0.32)' : '1px solid var(--border)',
            background: scope === 'all' ? 'rgba(239, 68, 68, 0.06)' : 'rgba(255, 255, 255, 0.02)',
            fontSize: '0.82rem',
          }}
        >
          <span>
            <span style={{ color: 'var(--text-muted)' }}>Transactions: </span>
            <strong style={{ color: '#f87171', fontVariantNumeric: 'tabular-nums' }}>
              {isLoading ? '…' : fmtNum(preview?.totalTransactionRows)}
            </strong>
          </span>
          <span style={{ color: 'var(--border)' }}>|</span>
          <span>
            <span style={{ color: 'var(--text-muted)' }}>Units → Available: </span>
            <strong style={{ color: '#f59e0b', fontVariantNumeric: 'tabular-nums' }}>
              {isLoading ? '…' : fmtNum(preview?.unitsToResetCount)}
            </strong>
          </span>
          <span style={{ color: 'var(--border)' }}>|</span>
          <span>
            <span style={{ color: 'var(--text-muted)' }}>Sequences → 0: </span>
            <strong style={{ color: '#60a5fa', fontVariantNumeric: 'tabular-nums' }}>
              {isLoading ? '…' : fmtNum(preview?.sequencesToResetCount)}
            </strong>
          </span>
          <span style={{ color: 'var(--border)' }}>|</span>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              color: autoBackup ? '#34d399' : '#f59e0b',
              fontWeight: 600,
              cursor: purging ? 'not-allowed' : 'pointer',
              userSelect: 'none',
            }}
            title={autoBackup ? 'Automatic backup runs before purge' : 'Backup will be skipped before purge'}
          >
            <input
              type="checkbox"
              checked={autoBackup}
              disabled={purging}
              onChange={(e) => setAutoBackup(e.target.checked)}
              style={{
                width: 14,
                height: 14,
                margin: 0,
                accentColor: autoBackup ? '#10b981' : '#f59e0b',
                cursor: purging ? 'not-allowed' : 'pointer',
              }}
            />
            <ShieldCheck size={14} />
            <span>{autoBackup ? 'Auto Backup before purge' : 'Auto Backup: OFF (Skip)'}</span>
          </label>
        </div>

        {/* Concise 1-Line Scope Note */}
        <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>
          Deletes all transactions and resets units to Available. Setup data and tenants remain untouched.
        </p>

        {previewIsError && (
          <div
            role="alert"
            style={{
              padding: '10px 12px',
              borderRadius: 9,
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.35)',
              color: '#fca5a5',
              fontSize: '0.8rem',
              lineHeight: 1.45,
              wordBreak: 'break-word',
            }}
          >
            <strong style={{ color: '#ef4444' }}>Preview failed: </strong>
            {extractErrorMessage(previewError, 'Unable to load transaction counts')}
          </div>
        )}
      </div>

      {/* Double-Confirmation Purge Modal */}
      {showPurgeModal && createPortal(
        <div className="ud-modal-overlay" onClick={() => !purging && !purgeError && handleClosePurgeModal()}>
          <div className="ud-modal-box" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2 style={{ color: '#ef4444', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={18} />
                  <span>Confirm Purge Transactions</span>
                </h2>
                <p>{scopeLabel}</p>
              </div>
              <button
                type="button"
                className="ud-modal-close"
                disabled={purging}
                onClick={handleClosePurgeModal}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleExecutePurge}>
              <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 9,
                    background: 'rgba(239, 68, 68, 0.08)',
                    border: '1px solid rgba(239, 68, 68, 0.25)',
                    color: '#f87171',
                    fontSize: '0.82rem',
                    lineHeight: 1.5,
                  }}
                >
                  Permanently delete <strong>{fmtNum(preview?.totalTransactionRows)}</strong> transaction rows, reset{' '}
                  <strong>{fmtNum(preview?.unitsToResetCount)}</strong> units to <strong>Available</strong>, and reset{' '}
                  <strong>{fmtNum(preview?.sequencesToResetCount)}</strong> sequences to <strong>0</strong> for{' '}
                  <strong>{scopeLabel}</strong>.
                </div>

                <div
                  style={{
                    padding: '9px 12px',
                    borderRadius: 9,
                    background: autoBackup ? 'rgba(16, 185, 129, 0.08)' : 'rgba(245, 158, 11, 0.1)',
                    border: autoBackup
                      ? '1px solid rgba(16, 185, 129, 0.25)'
                      : '1px solid rgba(245, 158, 11, 0.35)',
                    color: autoBackup ? '#34d399' : '#fbbf24',
                    fontSize: '0.79rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  {autoBackup ? (
                    <ShieldCheck size={15} style={{ flexShrink: 0 }} />
                  ) : (
                    <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                  )}
                  <span>
                    {autoBackup
                      ? 'Auto safety backup runs first. All Setup/Master data & Tenants stay untouched.'
                      : 'Auto backup is OFF — backup will be skipped. All Setup/Master data & Tenants stay untouched.'}
                  </span>
                </div>

                <div className="ud-ov-field">
                  <label>
                    Type <strong style={{ color: '#ef4444' }}>PURGE</strong> to confirm <span className="req">*</span>
                  </label>
                  <input
                    type="text"
                    className="ud-ov-input"
                    autoFocus
                    disabled={purging}
                    placeholder="PURGE"
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                  />
                </div>

                {purgeError && (
                  <div
                    role="alert"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 9,
                      background: 'rgba(239, 68, 68, 0.12)',
                      border: '1px solid rgba(239, 68, 68, 0.45)',
                      color: '#fca5a5',
                      fontSize: '0.8rem',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <strong style={{ color: '#ef4444', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <AlertTriangle size={14} />
                        <span>Purge Failed</span>
                      </strong>
                      <button
                        type="button"
                        onClick={handleCopyError}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '2px 8px',
                          borderRadius: 6,
                          border: '1px solid rgba(239, 68, 68, 0.35)',
                          background: 'rgba(239, 68, 68, 0.12)',
                          color: '#fca5a5',
                          fontSize: '0.72rem',
                          cursor: 'pointer',
                        }}
                      >
                        {copiedError ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedError ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <div
                      style={{
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word',
                        maxHeight: 160,
                        overflowY: 'auto',
                        userSelect: 'text',
                        lineHeight: 1.45,
                      }}
                    >
                      {purgeError}
                    </div>
                  </div>
                )}

                {purging && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between' }}>
                      <span>
                        {autoBackup && purgeProgress < 40
                          ? 'Creating automatic safety backup…'
                          : 'Purging transactions…'}
                      </span>
                      <span>{purgeProgress}%</span>
                    </div>
                    <div style={{ height: 6, borderRadius: 999, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                      <div
                        style={{
                          height: '100%',
                          width: `${purgeProgress}%`,
                          background: '#ef4444',
                          transition: 'width 0.3s ease',
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="ud-modal-footer">
                <button
                  type="button"
                  className="pms-act-btn pms-act-btn--outline"
                  disabled={purging}
                  onClick={handleClosePurgeModal}
                >
                  {purgeError ? 'Close' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="pms-act-btn pms-act-btn--danger"
                  disabled={purging || confirmInput.trim() !== 'PURGE'}
                >
                  {purging ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                  <span>
                    {purging
                      ? 'Purging…'
                      : purgeError
                        ? 'Retry Purge'
                        : autoBackup
                          ? 'Backup & Purge'
                          : 'Purge Without Backup'}
                  </span>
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
