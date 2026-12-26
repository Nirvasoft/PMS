import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  Eraser,
  Hash,
  Home,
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
import { TableScrollWrapper } from '../../../components/TableScrollWrapper';
import '../BillingPage/BillingPage.css';

const fmtNum = (n: number | undefined | null) => Number(n || 0).toLocaleString('en-US');

export default function DataMaintenancePage() {
  const navigate = useNavigate();
  const activePropertyId = useSelectedPropertyId();
  const { data: propsData } = useGetPropertiesQuery({ page: 1, limit: 200 });
  const properties = propsData?.data ?? [];

  const [scope, setScope] = useState<PurgeScope>('property');
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('');
  const [showPurgeModal, setShowPurgeModal] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');
  const [purgeProgress, setPurgeProgress] = useState(0);

  // Sync default property with sidebar active property (or first property)
  useEffect(() => {
    if (selectedPropertyId) return;
    if (activePropertyId) {
      setSelectedPropertyId(activePropertyId);
    } else if (properties.length > 0) {
      setSelectedPropertyId(properties[0].id);
    }
  }, [activePropertyId, properties, selectedPropertyId]);

  const effectivePropertyId = scope === 'property' ? selectedPropertyId : undefined;
  const skipPreview = scope === 'property' && !effectivePropertyId;

  const {
    data: preview,
    isLoading,
    isFetching,
    refetch,
  } = useGetDataMaintenancePreviewQuery(
    { scope, propertyId: effectivePropertyId },
    { skip: skipPreview },
  );

  const [purgeTransactions, { isLoading: purging }] = usePurgeTransactionsMutation();

  const selectedPropertyObj = properties.find((p) => p.id === effectivePropertyId);
  const scopeLabel =
    scope === 'all'
      ? 'All Properties (Entire Company)'
      : preview?.property?.name || selectedPropertyObj?.name || 'Selected Property';

  const canTriggerPurge =
    !isLoading &&
    !isFetching &&
    !purging &&
    (scope === 'all' || Boolean(effectivePropertyId));

  const handleOpenPurgeModal = () => {
    setConfirmInput('');
    setPurgeProgress(0);
    setShowPurgeModal(true);
  };

  const handleExecutePurge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmInput.trim() !== 'PURGE') {
      toast.error('Please type PURGE in uppercase to confirm');
      return;
    }

    setPurgeProgress(10);
    const timer = window.setInterval(() => {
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
      }).unwrap();

      window.clearInterval(timer);
      setPurgeProgress(100);
      toast.success(
        `Purged ${fmtNum(result.totalDeleted)} transaction rows${result.backupJob ? ` (Safety backup: ${result.backupJob.filename})` : ''}`,
        { duration: 6000 },
      );
      window.setTimeout(() => {
        setShowPurgeModal(false);
        setConfirmInput('');
        setPurgeProgress(0);
        refetch();
      }, 450);
    } catch (err: any) {
      window.clearInterval(timer);
      setPurgeProgress(0);
      toast.error(err?.data?.errors?.[0]?.message || 'Failed to purge transactions');
    }
  };

  return (
    <div className="billing-page">
      {/* Header */}
      <div className="page-header">
        <div className="page-title-row">
          <div
            className="page-icon-lg"
            style={{
              background: 'rgba(239, 68, 68, 0.14)',
              color: '#f87171',
            }}
          >
            <Eraser size={22} />
          </div>
          <div>
            <h1>Data Maintenance</h1>
            <p>Purge transactional data while preserving all setup, master data &amp; tenants (Super Admin only)</p>
          </div>
        </div>

        <div className="pms-action-bar">
          <button
            type="button"
            className="pms-act-btn pms-act-btn--outline"
            disabled={isFetching || skipPreview}
            onClick={() => refetch()}
          >
            <RefreshCw size={14} className={isFetching ? 'spin' : undefined} />
            <span>Refresh</span>
          </button>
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
            className="pms-act-btn pms-act-btn--danger"
            disabled={!canTriggerPurge}
            onClick={handleOpenPurgeModal}
          >
            <Trash2 size={14} />
            <span>Purge Transactions</span>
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

      {/* Scope Control Bar */}
      <div
        className="billing-filters"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div
            style={{
              display: 'inline-flex',
              padding: 3,
              borderRadius: 10,
              border: '1px solid var(--border)',
              background: 'var(--bg-card, #111c17)',
              gap: 4,
            }}
          >
            <button
              type="button"
              onClick={() => setScope('property')}
              style={{
                padding: '6px 12px',
                borderRadius: 7,
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.8rem',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: scope === 'property' ? 'var(--accent, #10b981)' : 'transparent',
                color: scope === 'property' ? '#04120c' : 'var(--text-secondary)',
              }}
            >
              <Building2 size={14} />
              <span>Single Property</span>
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              style={{
                padding: '6px 12px',
                borderRadius: 7,
                border: 'none',
                cursor: 'pointer',
                fontSize: '0.8rem',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: scope === 'all' ? '#ef4444' : 'transparent',
                color: scope === 'all' ? '#ffffff' : 'var(--text-secondary)',
              }}
            >
              <AlertTriangle size={14} />
              <span>All Properties (Company-Wide)</span>
            </button>
          </div>

          {scope === 'property' && (
            <select
              className="ud-ov-input"
              aria-label="Target Property"
              value={selectedPropertyId}
              onChange={(e) => setSelectedPropertyId(e.target.value)}
              style={{ width: 'auto', minWidth: 240, height: 36 }}
            >
              <option value="">Select property…</option>
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.code ? ` (${p.code})` : ''}
                </option>
              ))}
            </select>
          )}
        </div>

        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={15} style={{ color: '#10b981' }} />
          <span>An automatic full database backup is always saved before purging.</span>
        </div>
      </div>

      {scope === 'all' && (
        <div
          style={{
            marginBottom: 16,
            padding: '11px 14px',
            borderRadius: 10,
            border: '1px solid rgba(239, 68, 68, 0.35)',
            background: 'rgba(239, 68, 68, 0.08)',
            color: '#f87171',
            fontSize: '0.83rem',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <AlertTriangle size={16} style={{ flexShrink: 0 }} />
          <span>
            <strong>Company-Wide Scope Selected:</strong> Purging will delete transactions across{' '}
            <strong>all {fmtNum(preview?.preservedSummary.properties)} properties</strong>, plus global notifications,
            sync logs, and cron logs. All Setup / Master data and Tenants will remain intact.
          </span>
        </div>
      )}

      {/* 4-Card Summary Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--bg-card, #111c17)', border: '1px solid rgba(239, 68, 68, 0.25)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Transactions to Purge</span>
            <Trash2 size={15} style={{ color: '#f87171' }} />
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#f87171', fontVariantNumeric: 'tabular-nums' }}>
            {isLoading ? '…' : fmtNum(preview?.totalTransactionRows)}
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>{scopeLabel}</div>
        </div>

        <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--bg-card, #111c17)', border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Units to Reset → Available</span>
            <Home size={15} style={{ color: '#f59e0b' }} />
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#f59e0b', fontVariantNumeric: 'tabular-nums' }}>
            {isLoading ? '…' : fmtNum(preview?.unitsToResetCount)}
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>
            {fmtNum(preview?.metersToResetCount)} meter last readings cleared
          </div>
        </div>

        <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--bg-card, #111c17)', border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Sequences to Reset → 0</span>
            <Hash size={15} style={{ color: '#60a5fa' }} />
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#60a5fa', fontVariantNumeric: 'tabular-nums' }}>
            {isLoading ? '…' : fmtNum(preview?.sequencesToResetCount)}
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>
            Prefixes &amp; Tenant codes preserved
          </div>
        </div>

        <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--bg-card, #111c17)', border: '1px solid rgba(16, 185, 129, 0.28)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>Preserved Master Data</span>
            <CheckCircle2 size={15} style={{ color: '#10b981' }} />
          </div>
          <div style={{ fontSize: '1.45rem', fontWeight: 800, color: '#10b981', fontVariantNumeric: 'tabular-nums' }}>
            {isLoading ? '…' : `${fmtNum(preview?.preservedSummary.units)} Units`}
          </div>
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>
            {fmtNum(preview?.preservedSummary.tenants)} Tenants · {fmtNum(preview?.preservedSummary.meterSetups)} Meter Setups
          </div>
        </div>
      </div>

      {/* Main 2-Column Breakdown */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))',
          gap: 16,
          marginBottom: 20,
        }}
      >
        {/* Left: Will Be Purged */}
        <div
          style={{
            borderRadius: 12,
            border: '1px solid rgba(239, 68, 68, 0.25)',
            background: 'var(--bg-card, #111c17)',
            padding: '16px 18px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Trash2 size={16} style={{ color: '#f87171' }} />
              <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700, color: '#f87171' }}>
                Data To Be Purged &amp; Reset
              </h3>
            </div>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
              Total: <strong style={{ color: '#f87171' }}>{fmtNum(preview?.totalTransactionRows)}</strong> rows
            </span>
          </div>

          {isLoading ? (
            <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
              <Loader2 size={18} className="spin" style={{ marginRight: 6, verticalAlign: 'middle' }} />
              Counting records…
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {(preview?.groups ?? []).map((group) => (
                <div
                  key={group.id}
                  style={{
                    borderRadius: 9,
                    border: '1px solid var(--border)',
                    padding: '10px 12px',
                    background: 'rgba(255, 255, 255, 0.015)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                      {group.title}
                    </span>
                    <span
                      style={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: 999,
                        fontVariantNumeric: 'tabular-nums',
                        background: group.total > 0 ? 'rgba(239, 68, 68, 0.14)' : 'rgba(148, 163, 184, 0.12)',
                        color: group.total > 0 ? '#f87171' : 'var(--text-muted)',
                      }}
                    >
                      {fmtNum(group.total)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    {group.items.map((item) => (
                      <div
                        key={item.key}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: '0.78rem',
                          color: item.count > 0 ? 'var(--text-secondary)' : 'var(--text-muted)',
                          opacity: item.count > 0 ? 1 : 0.65,
                        }}
                      >
                        <span>{item.label}</span>
                        <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: item.count > 0 ? 600 : 400 }}>
                          {fmtNum(item.count)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Will Be Preserved */}
        <div
          style={{
            borderRadius: 12,
            border: '1px solid rgba(16, 185, 129, 0.25)',
            background: 'var(--bg-card, #111c17)',
            padding: '16px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={16} style={{ color: '#10b981' }} />
            <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: 700, color: '#10b981' }}>
              Preserved Setup &amp; Master Data (Untouched)
            </h3>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: 10,
            }}
          >
            {[
              { label: 'Properties', val: preview?.preservedSummary.properties },
              { label: 'Units (Reset Available)', val: preview?.preservedSummary.units },
              { label: 'Tenants & KYC', val: preview?.preservedSummary.tenants },
              { label: 'Unit Charges', val: preview?.preservedSummary.unitCharges },
              { label: 'Utility Meters', val: preview?.preservedSummary.utilityMeters },
              { label: 'Meter Setups', val: preview?.preservedSummary.meterSetups },
              { label: 'Charge Types', val: preview?.preservedSummary.chargeTypes },
              { label: 'GL Accounts', val: preview?.preservedSummary.glAccounts },
              { label: 'Users & Roles', val: preview?.preservedSummary.users },
            ].map((card) => (
              <div
                key={card.label}
                style={{
                  padding: '10px 12px',
                  borderRadius: 9,
                  border: '1px solid rgba(16, 185, 129, 0.18)',
                  background: 'rgba(16, 185, 129, 0.04)',
                }}
              >
                <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>{card.label}</div>
                <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#34d399', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
                  {isLoading ? '…' : fmtNum(card.val)}
                </div>
              </div>
            ))}
          </div>

          <div
            style={{
              borderRadius: 9,
              border: '1px solid var(--border)',
              padding: '12px 14px',
              fontSize: '0.8rem',
              color: 'var(--text-secondary)',
              lineHeight: 1.55,
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6 }}>
              Automatic Clean State Resets Included:
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <li>All non-deleted Units reset to <strong>Available</strong> (Unit master info &amp; Unit Charges kept)</li>
              <li>All Utility Meters keep their unit assignment, with <strong>Last Reading</strong> cleared</li>
              <li>All Parking Slots reset to <strong>Available</strong></li>
              <li>Bank Accounts reset <strong>Current Balance = Opening Balance</strong></li>
              <li>Fixed Assets keep asset register, with <strong>Accumulated Depreciation = 0</strong></li>
              <li>Document Prefixes &amp; Padding stay intact; transaction sequences reset to <strong>0</strong> (Tenant sequence untouched)</li>
              <li>V6 ERP Master Entity Maps (Tenants, GL Accounts, Dept &amp; Cost Centers) remain intact</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Purge History Table */}
      <div className="billing-table-wrap">
        <div
          style={{
            padding: '12px 16px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: '0.86rem', fontWeight: 700 }}>Recent Purge History</span>
          <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
            {preview?.recentPurges?.length ?? 0} record(s)
          </span>
        </div>
        <TableScrollWrapper>
          <table className="billing-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Scope</th>
                <th className="text-right">Rows Purged</th>
                <th className="text-right">Units Reset</th>
                <th className="text-right">Seq. Reset</th>
                <th>Safety Backup</th>
                <th>Executed By</th>
              </tr>
            </thead>
            <tbody>
              {(!preview?.recentPurges || preview.recentPurges.length === 0) ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '24px 12px', color: 'var(--text-muted)' }}>
                    No transaction purges recorded yet.
                  </td>
                </tr>
              ) : (
                preview.recentPurges.map((h) => (
                  <tr key={h.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {format(new Date(h.executedAt), 'MMM d, yyyy HH:mm')}
                    </td>
                    <td>
                      {h.scope === 'all' ? (
                        <span style={{ color: '#f87171', fontWeight: 600 }}>All Properties (Company-Wide)</span>
                      ) : (
                        <span>{h.propertyName || h.propertyId}</span>
                      )}
                    </td>
                    <td className="text-right tabular-nums" style={{ fontWeight: 600 }}>
                      {fmtNum(h.totalDeleted)}
                    </td>
                    <td className="text-right tabular-nums">{fmtNum(h.unitsReset)}</td>
                    <td className="text-right tabular-nums">{fmtNum(h.sequencesReset)}</td>
                    <td>
                      {h.backupFilename ? (
                        <span className="cell-mono" style={{ fontSize: '0.76rem', color: '#34d399' }}>
                          {h.backupFilename}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{h.executedByName || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScrollWrapper>
      </div>

      {/* Double-Confirmation Purge Modal */}
      {showPurgeModal && createPortal(
        <div className="ud-modal-overlay" onClick={() => !purging && setShowPurgeModal(false)}>
          <div className="ud-modal-box" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div className="ud-modal-head">
              <div>
                <h2 style={{ color: '#ef4444', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <AlertTriangle size={18} />
                  <span>Confirm Purge Transactions</span>
                </h2>
                <p>Scope: {scopeLabel}</p>
              </div>
              <button
                type="button"
                className="ud-modal-close"
                disabled={purging}
                onClick={() => setShowPurgeModal(false)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleExecutePurge}>
              <div className="ud-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 10,
                    background: 'rgba(239, 68, 68, 0.08)',
                    border: '1px solid rgba(239, 68, 68, 0.25)',
                    color: '#f87171',
                    fontSize: '0.82rem',
                    lineHeight: 1.5,
                  }}
                >
                  This will permanently delete <strong>{fmtNum(preview?.totalTransactionRows)}</strong> transaction rows
                  (including Invoices, Receipts, Leases, Leads, Meter History, and GL Journals), reset{' '}
                  <strong>{fmtNum(preview?.unitsToResetCount)}</strong> units to <strong>Available</strong>, and reset{' '}
                  <strong>{fmtNum(preview?.sequencesToResetCount)}</strong> transaction sequences to <strong>0</strong>{' '}
                  for <strong>{scopeLabel}</strong>.
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 9,
                    background: 'rgba(16, 185, 129, 0.08)',
                    border: '1px solid rgba(16, 185, 129, 0.25)',
                    color: '#34d399',
                    fontSize: '0.8rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <ShieldCheck size={16} style={{ flexShrink: 0 }} />
                  <span>
                    A full database safety backup will be created automatically first. All Setup/Master data and Tenants
                    will remain untouched.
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

                {purging && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between' }}>
                      <span>{purgeProgress < 40 ? 'Creating automatic safety backup…' : 'Purging transactions & resetting state…'}</span>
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
                  onClick={() => setShowPurgeModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="pms-act-btn pms-act-btn--danger"
                  disabled={purging || confirmInput.trim() !== 'PURGE'}
                >
                  {purging ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
                  <span>{purging ? 'Purging…' : 'Backup & Purge Transactions'}</span>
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
