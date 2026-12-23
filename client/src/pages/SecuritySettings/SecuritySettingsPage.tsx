import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Shield,
  Smartphone,
  Tablet,
  Monitor,
  Trash2,
  AlertTriangle,
  Loader2,
  CheckCircle,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  Plus,
  X,
  Eye,
  EyeOff,
  Check,
  Copy,
  Download,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  LogOut,
  Key,
  Circle,
  Unlock,
  Lock,
  Pencil,
  RotateCcw,
  Activity,
  Search,
  Bot,
} from 'lucide-react';
import { AI_BOT_UA_RE, formatAutomationSignals } from '../../utils/automationDetector';
import { UserTraceMapPanel } from './UserTraceMapPanel';
import toast from 'react-hot-toast';
import {
  useGetDevicesQuery,
  useRenameDeviceMutation,
  useRevokeDeviceMutation,
  useRevokeOtherDevicesMutation,
  useGetAuditLogsQuery,
  useLazyGetAuditLogsQuery,
  useChangePasswordMutation,
  useSetupMfaMutation,
  useEnableMfaMutation,
  useDisableMfaMutation,
  useRegenerateMfaBackupCodesMutation,
  useGetMfaUsersQuery,
  useResetUserMfaMutation,
  useGetIpPoliciesQuery,
  useCreateIpPolicyMutation,
  useToggleIpPolicyMutation,
  useDeleteIpPolicyMutation,
  useGetLockedAccountsQuery,
  useGetLockableUsersQuery,
  useLockAccountMutation,
  useUnlockAccountMutation,
  useLockDeviceMutation,
  useUnlockDeviceMutation,
  useUnlockAllAccountsMutation,
  useGetPasswordRequirementsQuery,
  useGetPasswordPolicyQuery,
  useUpdatePasswordPolicyMutation,
  useGetSecurityAlertsQuery,
  useUpdateSecurityAlertsMutation,
  useGetMeQuery,
  type SecurityAlertPrefs,
} from '../../store/api/authApi';
import { useAppDispatch, useAppSelector } from '../../store';
import { clearAuth } from '../../store/slices/authSlice';
import { TableSkeleton } from '../../components/common/SkeletonLoaders';
import { SearchInput } from '../../components/common/SearchInput';
import { AddFilterBar, type FilterFieldDef } from '../../components/common/AddFilterBar';
import PasswordStrengthMeter from '../../components/PasswordStrengthMeter';
import { useConfirm } from '../../components/DialogProvider';
import { TableScrollWrapper } from '../../components/TableScrollWrapper';
import { formatUserAgent, formatIpAddress } from '../../utils/userAgent';
import './SecuritySettingsPage.css';

type TabId = 'password' | 'mfa' | 'devices' | 'audit' | 'alerts' | 'ip-policy' | 'pw-policy' | 'locked-accounts';

const PAGE_SIZE = 25;

function extractError(err: unknown, fallback: string): string {
  const e = err as { data?: { errors?: Array<{ message: string }>; message?: string } };
  return e?.data?.errors?.[0]?.message || e?.data?.message || fallback;
}

function downloadFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(value: unknown): string {
  const s = value == null ? '' : String(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      className={`sec-switch${checked ? ' is-on' : ''}`}
      onClick={() => !disabled && onChange(!checked)}
    >
      <span className="sec-switch-thumb" />
    </button>
  );
}

export default function SecuritySettingsPage() {
  const authUser = useAppSelector((s) => s.auth.user);
  const mustChangePassword = authUser?.mustChangePassword ?? false;
  const { data: meData } = useGetMeQuery();

  const roles = useMemo(() => {
    const meRoles = Array.isArray(meData?.data?.roles) ? (meData?.data?.roles as string[]) : [];
    return meRoles.length > 0 ? meRoles : (authUser?.roles ?? []);
  }, [meData?.data?.roles, authUser?.roles]);

  const [auditSubTab, setAuditSubTab] = useState<'trace-map' | 'auth-logs'>('trace-map');
  const isSuperAdmin = roles.includes('Super Admin');
  const mfaEnabled = Boolean(meData?.data?.mfaEnabled);
  const mfaRequired = Boolean(meData?.data?.mfaRequired);

  const [activeTab, setActiveTab] = useState<TabId>('password');
  const [showAddIpModal, setShowAddIpModal] = useState(false);
  const [showLockAccountModal, setShowLockAccountModal] = useState(false);
  const [preselectedLockDeviceId, setPreselectedLockDeviceId] = useState<string | null>(null);

  // Non-Super Admin users only see Password and MFA
  const allowedForNonSuperAdmin: TabId[] = ['password', 'mfa'];
  const normalizedTab: TabId =
    !isSuperAdmin && !allowedForNonSuperAdmin.includes(activeTab)
      ? 'password'
      : activeTab;
  const effectiveTab: TabId = mustChangePassword ? 'password' : normalizedTab;

  // Lightweight counts for the standard page header on list tabs (Super Admin only)
  const { data: ipPoliciesHeaderData, isLoading: ipHeaderLoading } = useGetIpPoliciesQuery(undefined, {
    skip: !isSuperAdmin || effectiveTab !== 'ip-policy',
  });
  const { data: lockedHeaderData, isLoading: lockedHeaderLoading } = useGetLockedAccountsQuery(undefined, {
    skip: !isSuperAdmin,
  });
  const lockedAccountsCount = lockedHeaderData?.data?.length ?? 0;
  const [devicesHeaderTotal, setDevicesHeaderTotal] = useState<number | null>(null);

  const headerCountText = (() => {
    if (effectiveTab === 'devices') {
      if (devicesHeaderTotal === null) return null;
      return `${devicesHeaderTotal} total`;
    }
    if (effectiveTab === 'ip-policy') {
      if (ipHeaderLoading && !ipPoliciesHeaderData) return null;
      return `${ipPoliciesHeaderData?.data?.length ?? 0} total`;
    }
    if (effectiveTab === 'locked-accounts') {
      if (lockedHeaderLoading && !lockedHeaderData) return null;
      return `${lockedAccountsCount} total`;
    }
    return '';
  })();

  const isListTab =
    effectiveTab === 'devices' ||
    effectiveTab === 'ip-policy' ||
    effectiveTab === 'locked-accounts';

  return (
    <div className="page-content">
      <div className="page-header">
        <div className="page-header-row" style={{ alignItems: 'center' }}>
          <div className="page-title-row" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div
              className="page-icon-lg"
              style={{
                width: 46,
                height: 46,
                borderRadius: 12,
                background: 'rgba(16, 185, 129, 0.15)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent)',
                flexShrink: 0,
              }}
            >
              <Shield size={22} />
            </div>
            <div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: 800, margin: 0 }}>Security Settings</h1>
              <p
                style={{
                  fontSize: '0.82rem',
                  color: 'var(--text-muted)',
                  margin: '2px 0 0',
                  minHeight: 18,
                  visibility: isListTab ? 'visible' : 'hidden',
                }}
                aria-hidden={!isListTab || undefined}
              >
                {isListTab ? (
                  headerCountText === null ? (
                    <span
                      className="pms-skeleton-line"
                      style={{ display: 'inline-block', width: 96, height: 12, verticalAlign: 'middle' }}
                    />
                  ) : (
                    headerCountText
                  )
                ) : (
                  '\u00A0'
                )}
              </p>
            </div>
          </div>

          {effectiveTab === 'locked-accounts' && isSuperAdmin ? (
            <button
              type="button"
              className="btn btn-danger"
              id="lock-account-btn"
              onClick={() => setShowLockAccountModal(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Lock size={14} /> Lock Account
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              id="add-ip-policy-btn"
              onClick={() => setShowAddIpModal(true)}
              tabIndex={effectiveTab === 'ip-policy' && isSuperAdmin ? undefined : -1}
              aria-hidden={!(effectiveTab === 'ip-policy' && isSuperAdmin) || undefined}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                visibility: effectiveTab === 'ip-policy' && isSuperAdmin ? 'visible' : 'hidden',
                pointerEvents: effectiveTab === 'ip-policy' && isSuperAdmin ? undefined : 'none',
              }}
            >
              <Plus size={14} /> New
            </button>
          )}
        </div>
      </div>

      {mustChangePassword && (
        <div className="sec-alert-banner is-danger">
          <div className="sec-alert-banner-left">
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <span>
              <strong>Password change required.</strong> You must change your password before you can continue using the system.
            </span>
          </div>
        </div>
      )}

      {!mustChangePassword && mfaRequired && !mfaEnabled && effectiveTab !== 'mfa' && (
        <div className="sec-alert-banner is-warning">
          <div className="sec-alert-banner-left">
            <ShieldCheck size={18} style={{ flexShrink: 0 }} />
            <span>
              <strong>Two-factor authentication is required</strong> by your organization policy. Please set up MFA to secure your account.
            </span>
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setActiveTab('mfa')}>
            Set Up MFA
          </button>
        </div>
      )}

      <div className="tabs" style={{ flexWrap: 'wrap' }}>
        <button
          type="button"
          className={`tab ${effectiveTab === 'password' ? 'active' : ''}`}
          onClick={() => setActiveTab('password')}
        >
          Password
        </button>
        <button
          type="button"
          className={`tab ${effectiveTab === 'mfa' ? 'active' : ''}`}
          onClick={() => !mustChangePassword && setActiveTab('mfa')}
          disabled={mustChangePassword}
        >
          MFA
        </button>

        {isSuperAdmin && (
          <>
            <button
              type="button"
              className={`tab ${effectiveTab === 'devices' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('devices')}
              disabled={mustChangePassword}
            >
              Devices
            </button>
            <button
              type="button"
              className={`tab ${effectiveTab === 'audit' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('audit')}
              disabled={mustChangePassword}
            >
              Audit Log
            </button>
            <button
              type="button"
              className={`tab ${effectiveTab === 'alerts' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('alerts')}
              disabled={mustChangePassword}
            >
              Alerts
            </button>
            <span className="sec-tabs-divider" aria-hidden="true" />
            <button
              type="button"
              className={`tab ${effectiveTab === 'ip-policy' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('ip-policy')}
              disabled={mustChangePassword}
            >
              IP Policy
            </button>
            <button
              type="button"
              className={`tab ${effectiveTab === 'pw-policy' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('pw-policy')}
              disabled={mustChangePassword}
            >
              Password Policy
            </button>
            <button
              type="button"
              className={`tab ${effectiveTab === 'locked-accounts' ? 'active' : ''}`}
              onClick={() => !mustChangePassword && setActiveTab('locked-accounts')}
              disabled={mustChangePassword}
            >
              Locked Accounts
              {lockedAccountsCount > 0 && <span className="sec-tab-count">{lockedAccountsCount}</span>}
            </button>
          </>
        )}
      </div>

      <div className="tab-content">
        {effectiveTab === 'password' && <ChangePasswordSection />}
        {effectiveTab === 'mfa' && (
          <>
            <MfaSetupSection />
            {isSuperAdmin && <OrganizationMfaSection />}
          </>
        )}
        {effectiveTab === 'devices' && isSuperAdmin && (
          <DevicesSection
            onTotalChange={setDevicesHeaderTotal}
            onRequestLockDevice={(deviceId) => {
              setPreselectedLockDeviceId(deviceId);
              setActiveTab('locked-accounts');
              setShowLockAccountModal(true);
            }}
          />
        )}
        {effectiveTab === 'audit' && isSuperAdmin && (
          <div>
            <div className="utm-subtabs" role="tablist" aria-label="Audit Log Views">
              <button
                type="button"
                role="tab"
                aria-selected={auditSubTab === 'trace-map'}
                className={`utm-subtab-btn${auditSubTab === 'trace-map' ? ' active' : ''}`}
                onClick={() => setAuditSubTab('trace-map')}
              >
                <Activity size={14} /> User Trace Map
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={auditSubTab === 'auth-logs'}
                className={`utm-subtab-btn${auditSubTab === 'auth-logs' ? ' active' : ''}`}
                onClick={() => setAuditSubTab('auth-logs')}
              >
                <Shield size={14} /> Auth Audit Log
              </button>
            </div>
            {auditSubTab === 'trace-map' ? (
              <UserTraceMapPanel />
            ) : (
              <AuditLogSection />
            )}
          </div>
        )}
        {effectiveTab === 'alerts' && isSuperAdmin && <SecurityAlertsSection />}
        {effectiveTab === 'ip-policy' && isSuperAdmin && (
          <IpPolicySection
            showAddModal={showAddIpModal}
            onCloseAddModal={() => setShowAddIpModal(false)}
          />
        )}
        {effectiveTab === 'pw-policy' && isSuperAdmin && <PasswordPolicySection />}
        {effectiveTab === 'locked-accounts' && isSuperAdmin && (
          <LockedAccountsSection
            showLockModal={showLockAccountModal}
            preselectedDeviceId={preselectedLockDeviceId}
            onCloseLockModal={() => {
              setShowLockAccountModal(false);
              setPreselectedLockDeviceId(null);
            }}
          />
        )}
      </div>
    </div>
  );
}

/* ─── Tab 1: Change Password ─────────────────────────────────── */

function ChangePasswordSection() {
  const [changePassword, { isLoading }] = useChangePasswordMutation();
  const { data: reqData } = useGetPasswordRequirementsQuery(undefined, {
    refetchOnMountOrArgChange: true,
    refetchOnFocus: true,
  });
  const reqs = reqData?.data ?? {
    minLength: 8,
    requireUppercase: true,
    requireLowercase: true,
    requireNumber: true,
    requireSpecial: true,
    maxAgeDays: 90,
    historyCount: 5,
    sessionTimeoutMins: 480,
    maxConcurrentDevices: 0,
    mfaRequired: false,
  };

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const checklist = useMemo(() => {
    const items: { label: string; met: boolean }[] = [
      { label: `At least ${reqs.minLength} characters`, met: newPassword.length >= reqs.minLength },
    ];
    if (reqs.requireUppercase) {
      items.push({ label: 'Uppercase letter (A–Z)', met: /[A-Z]/.test(newPassword) });
    }
    if (reqs.requireLowercase) {
      items.push({ label: 'Lowercase letter (a–z)', met: /[a-z]/.test(newPassword) });
    }
    if (reqs.requireNumber) {
      items.push({ label: 'Number (0–9)', met: /[0-9]/.test(newPassword) });
    }
    if (reqs.requireSpecial) {
      items.push({
        label: 'Special character (!@#$)',
        met: /[^A-Za-z0-9]/.test(newPassword),
      });
    }
    return items;
  }, [reqs, newPassword]);

  const allChecklistMet = checklist.every((c) => c.met);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!currentPassword || !newPassword || !allChecklistMet || !confirmPassword || newPassword !== confirmPassword) {
      return;
    }
    try {
      await changePassword({ currentPassword, newPassword, confirmPassword }).unwrap();
      toast.success('Password changed! Please sign in again.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSubmitted(false);
      window.location.href = '/login';
    } catch (err: unknown) {
      setError(extractError(err, 'Failed to change password'));
    }
  };

  return (
    <form onSubmit={handleSubmit} className="sec-pw-card" noValidate>
      <div className="sec-pw-card-head">
        <h2 className="sec-panel-title">Change Password</h2>
        <p className="sec-panel-subtitle">
          Updating your password signs out all other active sessions.
        </p>
      </div>

      <div className="sec-pw-card-body">
        {error && (
          <div className="sec-alert-banner is-danger" style={{ marginBottom: 0 }}>
            <div className="sec-alert-banner-left">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          </div>
        )}

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label>Current Password *</label>
          <div className="sec-password-wrap">
            <input
              type={showCurrent ? 'text' : 'password'}
              className={`input-full${submitted && !currentPassword ? ' input-error' : ''}`}
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                setError('');
              }}
              autoComplete="current-password"
            />
            <button
              type="button"
              className="sec-eye-btn"
              onClick={() => setShowCurrent((v) => !v)}
              aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
            >
              {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          {submitted && !currentPassword && (
            <span className="field-error-text">Current password is required</span>
          )}
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label>New Password *</label>
          <div className="sec-password-wrap">
            <input
              type={showNew ? 'text' : 'password'}
              className={`input-full${submitted && (!newPassword || !allChecklistMet) ? ' input-error' : ''}`}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setError('');
              }}
              autoComplete="new-password"
            />
            <button
              type="button"
              className="sec-eye-btn"
              onClick={() => setShowNew((v) => !v)}
              aria-label={showNew ? 'Hide new password' : 'Show new password'}
            >
              {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          {submitted && !newPassword && (
            <span className="field-error-text">New password is required</span>
          )}
          {submitted && newPassword && !allChecklistMet && (
            <span className="field-error-text">New password does not meet all requirements</span>
          )}
          <PasswordStrengthMeter password={newPassword} policy={reqs} showRules={false} />

          <div className="sec-pw-checklist-inline">
            {checklist.map((item) => (
              <span key={item.label} className={`sec-pw-check${item.met ? ' is-met' : ''}`}>
                {item.met ? <Check size={13} /> : <Circle size={11} />}
                <span>{item.label}</span>
              </span>
            ))}
          </div>
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label>Confirm New Password *</label>
          <div className="sec-password-wrap">
            <input
              type={showConfirm ? 'text' : 'password'}
              className={`input-full${submitted && (!confirmPassword || newPassword !== confirmPassword) ? ' input-error' : ''}`}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setError('');
              }}
              autoComplete="new-password"
            />
            <button
              type="button"
              className="sec-eye-btn"
              onClick={() => setShowConfirm((v) => !v)}
              aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
            >
              {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          {submitted && !confirmPassword && (
            <span className="field-error-text">Please confirm your new password</span>
          )}
          {submitted && confirmPassword && newPassword !== confirmPassword && (
            <span className="field-error-text">Passwords do not match</span>
          )}
        </div>
      </div>

      <div className="sec-pw-card-foot">
        <button type="submit" className="btn btn-primary" disabled={isLoading}>
          {isLoading ? (
            <>
              <Loader2 size={15} className="spin" /> Updating...
            </>
          ) : (
            'Update Password'
          )}
        </button>
      </div>
    </form>
  );
}

/* ─── Tab 2: MFA Setup & Backup Codes ────────────────────────── */

function MfaSetupSection() {
  const { data: meData } = useGetMeQuery();
  const mfaEnabled = Boolean(meData?.data?.mfaEnabled);
  const backupCodesCount = Number(meData?.data?.mfaBackupCodesCount ?? 0);

  const [setupMfa, { isLoading: settingUp }] = useSetupMfaMutation();
  const [enableMfa, { isLoading: enabling }] = useEnableMfaMutation();
  const [disableMfa, { isLoading: disabling }] = useDisableMfaMutation();
  const [regenerateBackupCodes, { isLoading: regenerating }] = useRegenerateMfaBackupCodesMutation();

  const [wizardStep, setWizardStep] = useState(0); // 0=idle, 1=scan, 2=verify, 3=backup, 4=done
  const [setupData, setSetupData] = useState<{ secret: string; qrCodeDataUrl: string; backupCodes: string[] } | null>(
    null,
  );
  const [code, setCode] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [verifySubmitted, setVerifySubmitted] = useState(false);
  const [disableSubmitted, setDisableSubmitted] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedBackup, setCopiedBackup] = useState(false);

  const [showRegenForm, setShowRegenForm] = useState(false);
  const [regenCode, setRegenCode] = useState('');
  const [regenSubmitted, setRegenSubmitted] = useState(false);
  const [regeneratedCodes, setRegeneratedCodes] = useState<string[] | null>(null);

  const handleStart = async () => {
    try {
      const res = await setupMfa().unwrap();
      setSetupData(res.data);
      setWizardStep(1);
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to generate MFA secret'));
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifySubmitted(true);
    if (!setupData || code.length < 6) return;
    setVerifyError('');
    try {
      await enableMfa({ secret: setupData.secret, code, backupCodes: setupData.backupCodes }).unwrap();
      setWizardStep(3);
    } catch (err: unknown) {
      setVerifyError(extractError(err, 'Invalid code. Please check your authenticator app and try again.'));
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setDisableSubmitted(true);
    if (disableCode.trim().length < 6) return;
    try {
      await disableMfa({ code: disableCode.trim() }).unwrap();
      toast.success('MFA has been disabled');
      setDisableCode('');
      setDisableSubmitted(false);
      setRegeneratedCodes(null);
      setShowRegenForm(false);
    } catch (err: unknown) {
      toast.error(extractError(err, 'Invalid authenticator code'));
    }
  };

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegenSubmitted(true);
    if (regenCode.trim().length < 6) return;
    try {
      const res = await regenerateBackupCodes({ code: regenCode.trim() }).unwrap();
      setRegeneratedCodes(res.data.backupCodes);
      setShowRegenForm(false);
      setRegenCode('');
      setRegenSubmitted(false);
      toast.success('New backup codes generated');
    } catch (err: unknown) {
      toast.error(extractError(err, 'Invalid authenticator code'));
    }
  };

  const copyToClipboard = (text: string, type: 'secret' | 'backup') => {
    navigator.clipboard.writeText(text);
    if (type === 'secret') {
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } else {
      setCopiedBackup(true);
      setTimeout(() => setCopiedBackup(false), 2000);
    }
  };

  const downloadBackupCodes = (codes: string[]) => {
    const content = `PMS Backup Codes\nGenerated: ${new Date().toLocaleString()}\n${'-'.repeat(30)}\n${codes.join('\n')}\n\nEach code can only be used once. Store this file securely.`;
    downloadFile('pms-mfa-backup-codes.txt', content);
  };

  const STEPS = ['Scan QR Code', 'Verify Code', 'Save Backup Codes'];

  // ── MFA Already Enabled ──
  if (mfaEnabled && wizardStep < 3) {
    const lowCodes = backupCodesCount <= 3;

    return (
      <div className="sec-panel">
        <div className="sec-panel-header">
          <div>
            <h2 className="sec-panel-title">Two-Factor Authentication</h2>
            <p className="sec-panel-subtitle">
              Your account is protected with TOTP-based two-factor authentication.
            </p>
          </div>
          <span className="status-badge active">Enabled</span>
        </div>

        <div className="sec-setting-row">
          <div className="sec-row-info">
            <p className="sec-row-title">Authenticator App (TOTP)</p>
            <p className="sec-row-desc">
              6-digit verification codes are required on sign-in from Google Authenticator, Authy, or similar apps.
            </p>
          </div>
          <div className="sec-row-control">
            <span className="status-badge active">Active</span>
          </div>
        </div>

        <div className="sec-setting-row">
          <div className="sec-row-info">
            <p className="sec-row-title">
              Recovery Backup Codes
              {lowCodes && <span className="status-badge warning">Low</span>}
            </p>
            <p className="sec-row-desc">
              {backupCodesCount} of 10 one-time backup codes remaining.
            </p>
          </div>
          <div className="sec-row-control">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => {
                setShowRegenForm((v) => !v);
                setRegeneratedCodes(null);
                setRegenCode('');
                setRegenSubmitted(false);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <RefreshCw size={14} /> Regenerate Codes
            </button>
          </div>
        </div>

        {showRegenForm && (
          <form onSubmit={handleRegenerateCodes} className="sec-mfa-inline-drawer" noValidate>
            <p className="text-muted text-small" style={{ marginBottom: 10 }}>
              Enter a 6-digit code from your authenticator app to invalidate old codes and generate 10 new ones:
            </p>
            <div className="sec-inline-input-row">
              <input
                type="text"
                className={`input-full${regenSubmitted && regenCode.trim().length < 6 ? ' input-error' : ''}`}
                value={regenCode}
                onChange={(e) => setRegenCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6-digit code"
                maxLength={6}
                style={{ maxWidth: 180 }}
                autoFocus
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={regenerating}>
                {regenerating ? 'Generating...' : 'Confirm & Regenerate'}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setShowRegenForm(false)}>
                Cancel
              </button>
            </div>
            {regenSubmitted && regenCode.trim().length < 6 && (
              <span className="field-error-text" style={{ display: 'block', marginTop: 6 }}>
                6-digit authenticator code is required
              </span>
            )}
          </form>
        )}

        {regeneratedCodes && (
          <div className="sec-mfa-inline-drawer">
            <div className="sec-alert-banner is-success" style={{ marginBottom: 12 }}>
              <div className="sec-alert-banner-left">
                <CheckCircle size={16} />
                <span>
                  <strong>New backup codes generated.</strong> Previous codes are now invalid — save these securely.
                </span>
              </div>
            </div>
            <div className="mfa-backup-grid" style={{ maxWidth: 520 }}>
              {regeneratedCodes.map((c, i) => (
                <div key={i} className="mfa-backup-code">
                  {c}
                </div>
              ))}
            </div>
            <div className="mfa-backup-actions" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => copyToClipboard(regeneratedCodes.join('\n'), 'backup')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                {copiedBackup ? <Check size={14} /> : <Copy size={14} />}
                {copiedBackup ? 'Copied' : 'Copy All'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => downloadBackupCodes(regeneratedCodes)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Download size={14} /> Download .txt
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setRegeneratedCodes(null)}>
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className="sec-setting-row is-danger">
          <div className="sec-row-info">
            <p className="sec-row-title">Disable Two-Factor Authentication</p>
            <p className="sec-row-desc">
              Enter a current 6-digit authenticator code to remove MFA protection from your account.
            </p>
            {disableSubmitted && disableCode.trim().length < 6 && (
              <span className="field-error-text" style={{ display: 'block', marginTop: 4 }}>
                6-digit authenticator code is required
              </span>
            )}
          </div>
          <form onSubmit={handleDisable} className="sec-row-control" noValidate>
            <input
              type="text"
              className={`input-full${disableSubmitted && disableCode.trim().length < 6 ? ' input-error' : ''}`}
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="6-digit code"
              maxLength={6}
              style={{ width: 140 }}
            />
            <button type="submit" className="btn btn-danger" disabled={disabling}>
              {disabling ? 'Disabling...' : 'Disable MFA'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ── Idle State (Not Enabled) ──
  if (wizardStep === 0) {
    return (
      <div className="sec-panel">
        <div className="sec-panel-header">
          <div>
            <h2 className="sec-panel-title">Two-Factor Authentication</h2>
            <p className="sec-panel-subtitle">
              Add an extra layer of security with Google Authenticator, Authy, or any TOTP app.
            </p>
          </div>
          <div className="sec-panel-actions">
            <span className="status-badge">Not Enabled</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleStart}
              disabled={settingUp}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              {settingUp ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />}
              Set Up MFA
            </button>
          </div>
        </div>

        <div className="sec-panel-body">
          <div className="sec-mfa-benefits-grid">
            <div className="sec-mfa-benefit-box">
              <span className="sec-mfa-benefit-icon">
                <ShieldCheck size={16} />
              </span>
              <div>
                <p className="sec-row-title">Password Theft Protection</p>
                <p className="sec-row-desc">Blocks unauthorized logins even if your password is compromised.</p>
              </div>
            </div>
            <div className="sec-mfa-benefit-box">
              <span className="sec-mfa-benefit-icon">
                <Smartphone size={16} />
              </span>
              <div>
                <p className="sec-row-title">Standard TOTP Apps</p>
                <p className="sec-row-desc">Works with Google Authenticator, Authy, Microsoft Authenticator, and 1Password.</p>
              </div>
            </div>
            <div className="sec-mfa-benefit-box">
              <span className="sec-mfa-benefit-icon">
                <Key size={16} />
              </span>
              <div>
                <p className="sec-row-title">Recovery Backup Codes</p>
                <p className="sec-row-desc">Includes 10 one-time recovery codes in case you lose access to your phone.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Setup Wizard ──
  return (
    <div className="sec-panel">
      <div className="sec-panel-header">
        <div>
          <h2 className="sec-panel-title">Set Up Two-Factor Authentication</h2>
          <p className="sec-panel-subtitle">Complete the steps below to enable MFA.</p>
        </div>
      </div>

      <div className="sec-panel-body" style={{ maxWidth: 640 }}>
        <div className="mfa-stepper">
          {STEPS.map((label, i) => {
            const stepNum = i + 1;
            const isActive = wizardStep === stepNum;
            const isComplete = wizardStep > stepNum;
            return (
              <div key={label} className={`mfa-step ${isActive ? 'active' : ''} ${isComplete ? 'complete' : ''}`}>
                <div className="mfa-step-circle">{isComplete ? <CheckCircle size={16} /> : stepNum}</div>
                <span className="mfa-step-label">{label}</span>
                {i < STEPS.length - 1 && <div className="mfa-step-line" />}
              </div>
            );
          })}
        </div>

        {wizardStep === 1 && setupData && (
          <div className="mfa-wizard-panel">
            <div className="mfa-qr-section">
              <p className="text-muted" style={{ marginBottom: 12 }}>
                Open your authenticator app and scan this QR code:
              </p>
              <div className="mfa-qr-wrapper">
                <img src={setupData.qrCodeDataUrl} alt="MFA QR Code" width={200} height={200} />
              </div>
              <div className="mfa-manual-entry">
                <p className="text-small text-muted">Can&apos;t scan? Enter this secret key manually:</p>
                <div className="mfa-secret-row">
                  <code className="mfa-secret-code">{setupData.secret}</code>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => copyToClipboard(setupData.secret, 'secret')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                  >
                    {copiedSecret ? <Check size={13} /> : <Copy size={13} />}
                    {copiedSecret ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>
            <div className="mfa-wizard-actions">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setWizardStep(0);
                  setSetupData(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setWizardStep(2)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                Next: Verify Code <ArrowRight size={14} />
              </button>
            </div>
          </div>
        )}

        {wizardStep === 2 && (
          <div className="mfa-wizard-panel">
            <p className="text-muted" style={{ marginBottom: 16 }}>
              Enter the 6-digit code shown in your authenticator app to verify setup:
            </p>
            <form onSubmit={handleVerify} noValidate>
              <div className="mfa-code-input-wrapper">
                <input
                  type="text"
                  value={code}
                  onChange={(e) => {
                    const v = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setCode(v);
                    setVerifyError('');
                  }}
                  placeholder="000000"
                  maxLength={6}
                  autoFocus
                  className={`mfa-code-input${verifySubmitted && code.length < 6 ? ' input-error' : ''}`}
                />
                {verifySubmitted && code.length < 6 && (
                  <span className="field-error-text" style={{ display: 'block', marginTop: 6 }}>
                    6-digit verification code is required
                  </span>
                )}
              </div>
              {verifyError && (
                <div className="sec-alert-banner is-danger" style={{ marginTop: 12 }}>
                  <div className="sec-alert-banner-left">
                    <AlertTriangle size={14} />
                    <span>{verifyError}</span>
                  </div>
                </div>
              )}
              <div className="mfa-wizard-actions">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setWizardStep(1)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <button type="submit" className="btn btn-primary" disabled={enabling}>
                  {enabling ? (
                    <>
                      <Loader2 size={15} className="spin" /> Verifying...
                    </>
                  ) : (
                    'Verify & Enable'
                  )}
                </button>
              </div>
            </form>
          </div>
        )}

        {wizardStep === 3 && setupData && (
          <div className="mfa-wizard-panel">
            <div className="sec-alert-banner is-success" style={{ marginBottom: 16 }}>
              <div className="sec-alert-banner-left">
                <CheckCircle size={16} />
                <span>
                  <strong>MFA is now active.</strong> Save your recovery backup codes below.
                </span>
              </div>
            </div>
            <p className="text-muted" style={{ marginBottom: 12 }}>
              If you lose access to your authenticator app, you can use these one-time codes to sign in.
            </p>
            <div className="mfa-backup-grid">
              {setupData.backupCodes.map((c, i) => (
                <div key={i} className="mfa-backup-code">
                  {c}
                </div>
              ))}
            </div>
            <div className="mfa-backup-actions">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => copyToClipboard(setupData.backupCodes.join('\n'), 'backup')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                {copiedBackup ? <Check size={14} /> : <Copy size={14} />}
                {copiedBackup ? 'Copied' : 'Copy All'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => downloadBackupCodes(setupData.backupCodes)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Download size={14} /> Download .txt
              </button>
            </div>
            <div className="sec-alert-banner is-warning" style={{ marginTop: 16 }}>
              <div className="sec-alert-banner-left">
                <AlertTriangle size={15} />
                <span>Store these codes in a safe place. You will not be able to see them again.</span>
              </div>
            </div>
            <div className="mfa-wizard-actions">
              <button type="button" className="btn btn-primary" onClick={() => setWizardStep(4)}>
                Done
              </button>
            </div>
          </div>
        )}

        {wizardStep === 4 && (
          <div className="mfa-wizard-panel" style={{ textAlign: 'center', padding: '28px 0' }}>
            <CheckCircle size={44} style={{ color: 'var(--accent)', marginBottom: 12 }} />
            <h3 style={{ margin: '0 0 6px' }}>Two-Factor Authentication Enabled</h3>
            <p className="text-muted" style={{ margin: '0 0 18px' }}>
              You will be prompted for a TOTP code on your next login.
            </p>
            <button type="button" className="btn btn-outline" onClick={() => setWizardStep(0)}>
              Back to MFA Settings
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── Organization MFA Status (Super Admin inside MFA Tab) ───── */

const MFA_USER_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'mfaStatus',
    label: 'MFA Status',
    options: [
      { value: 'enabled', label: 'Enabled' },
      { value: 'disabled', label: 'Not Enabled' },
    ],
  },
];

function OrganizationMfaSection() {
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetMfaUsersQuery();
  const [resetUserMfa] = useResetUserMfaMutation();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const users = useMemo(() => data?.data ?? [], [data?.data]);
  const summary = data?.meta ?? { total: users.length, enabled: 0, disabled: users.length };

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter === 'enabled' && !u.mfaEnabled) return false;
      if (statusFilter === 'disabled' && u.mfaEnabled) return false;
      if (q) {
        const hay = `${u.fullName} ${u.email} ${u.roles.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [users, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedUsers = filteredUsers.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleResetMfa = async (id: string, displayName: string) => {
    if (
      !(await confirmDialog(
        `Reset two-factor authentication for "${displayName}"? They will be able to sign in without an authenticator code until they set up MFA again.`,
        { danger: true, confirmText: 'Reset MFA' },
      ))
    ) {
      return;
    }
    setResettingId(id);
    try {
      await resetUserMfa(id).unwrap();
      toast.success(`MFA reset for ${displayName}`);
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to reset MFA'));
    } finally {
      setResettingId(null);
    }
  };

  return (
    <div className="sec-org-mfa-section">
      <div className="sec-org-mfa-head">
        <div>
          <h3 className="sec-org-mfa-title">Organization MFA Status</h3>
          <p className="sec-org-mfa-sub">
            Monitor two-factor authentication adoption and reset MFA for users who lost their authenticator device.
          </p>
        </div>
        <div className="sec-org-mfa-pill">
          <ShieldCheck size={14} />
          <span>
            <strong>{summary.enabled}</strong> / {summary.total} enabled
          </span>
        </div>
      </div>

      <div className="users-toolbar">
        <SearchInput
          id="mfa-users-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={MFA_USER_FILTER_FIELDS}
          values={{ mfaStatus: statusFilter }}
          onChange={(key, value) => {
            if (key === 'mfaStatus') setStatusFilter(value);
            setPage(1);
          }}
          onClearAll={() => {
            setStatusFilter('');
            setPage(1);
          }}
        />
      </div>

      {isLoading ? (
        <TableSkeleton columns={6} rows={4} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="mfa-users-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 210 }}>User</th>
                    <th style={{ minWidth: 150 }}>Role</th>
                    <th style={{ width: 130 }}>MFA Status</th>
                    <th style={{ width: 120, textAlign: 'right' }}>Backup Codes</th>
                    <th style={{ width: 175 }}>Last Sign-In</th>
                    <th style={{ width: 115, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '40px 16px' }} className="text-muted">
                        No users match your search or filters.
                      </td>
                    </tr>
                  ) : (
                    pagedUsers.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <div className="sec-locked-user-cell">
                            <span className="sec-locked-user-name">{u.fullName}</span>
                            {u.fullName !== u.email && (
                              <span className="sec-locked-user-email">{u.email}</span>
                            )}
                          </div>
                        </td>
                        <td>{u.roles.length > 0 ? u.roles.join(', ') : <span className="text-muted">—</span>}</td>
                        <td>
                          {u.mfaEnabled ? (
                            <span className="status-badge active">Enabled</span>
                          ) : (
                            <span className="status-badge inactive">Not Enabled</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {u.mfaEnabled ? `${u.mfaBackupCodesCount} / 10` : <span className="text-muted">—</span>}
                        </td>
                        <td>
                          {u.lastLoginAt
                            ? new Date(u.lastLoginAt).toLocaleString()
                            : <span className="text-muted">Never</span>}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {u.mfaEnabled ? (
                            <button
                              type="button"
                              className="sec-reset-mfa-btn"
                              disabled={resettingId === u.id}
                              onClick={() => handleResetMfa(u.id, u.fullName)}
                            >
                              {resettingId === u.id ? (
                                <Loader2 size={13} className="spin" />
                              ) : (
                                <RotateCcw size={13} />
                              )}
                              <span>Reset</span>
                            </button>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {filteredUsers.length > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredUsers.length)} of{' '}
                  {filteredUsers.length}
                </span>
              </div>
              <div className="page-btns">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  title="Next page"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ─── Tab 3: Active Devices (Standard Table + Revoke Others) ─── */

interface SecurityUserRef {
  id: string;
  email: string;
  fullName: string;
  isSuperAdmin?: boolean;
}

function DevicesSection({
  onTotalChange,
  onRequestLockDevice,
}: {
  onTotalChange: (total: number | null) => void;
  onRequestLockDevice: (deviceId: string) => void;
}) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const confirmDialog = useConfirm();
  const currentUserId = useAppSelector((s) => s.auth.user?.id);

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [unlockingDeviceId, setUnlockingDeviceId] = useState<string | null>(null);
  const [unlockDevice] = useUnlockDeviceMutation();
  const [renamingDevice, setRenamingDevice] = useState<{ id: string; deviceName: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameSubmitted, setRenameSubmitted] = useState(false);
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [deviceTypeFilter, setDeviceTypeFilter] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [page, setPage] = useState(1);

  const deviceQueryArg = useMemo(
    () => (scopeFilter === 'mine' ? ({ scope: 'mine' as const }) : undefined),
    [scopeFilter],
  );
  const { data, isLoading } = useGetDevicesQuery(deviceQueryArg, {
    refetchOnFocus: true,
    refetchOnReconnect: true,
    refetchOnMountOrArgChange: true,
  });
  const [renameDevice, { isLoading: savingRename }] = useRenameDeviceMutation();
  const [revokeDevice] = useRevokeDeviceMutation();
  const [revokeOtherDevices, { isLoading: revokingOthers }] = useRevokeOtherDevicesMutation();

  const devices = useMemo(() => data?.data ?? [], [data?.data]);

  const userOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of devices) {
      const u = d.user as SecurityUserRef | undefined;
      if (u?.id && !map.has(u.id)) {
        map.set(u.id, u.fullName && u.fullName !== u.email ? `${u.fullName} (${u.email})` : u.email);
      }
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [devices]);

  const filterFields = useMemo<FilterFieldDef[]>(() => {
    const fields: FilterFieldDef[] = [
      {
        key: 'scope',
        label: 'Scope',
        options: [
          { value: 'all', label: 'All Users' },
          { value: 'mine', label: 'My Devices' },
        ],
      },
    ];
    if (scopeFilter !== 'mine' && userOptions.length > 1) {
      fields.push({
        key: 'userId',
        label: 'User',
        options: userOptions,
      });
    }
    fields.push(
      {
        key: 'deviceType',
        label: 'Type',
        options: [
          { value: 'desktop', label: 'Desktop' },
          { value: 'mobile', label: 'Mobile' },
          { value: 'tablet', label: 'Tablet' },
        ],
      },
      {
        key: 'session',
        label: 'Session',
        options: [
          { value: 'current', label: 'Current Device' },
          { value: 'other', label: 'Other Devices' },
        ],
      },
    );
    return fields;
  }, [scopeFilter, userOptions]);

  const otherOwnDevicesCount = useMemo(
    () =>
      devices.filter((d) => {
        const ownerId = (d.userId as string) || (d.user as SecurityUserRef | undefined)?.id;
        return (!currentUserId || ownerId === currentUserId) && !d.isCurrent;
      }).length,
    [devices, currentUserId],
  );

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      const dtype = ((d.deviceType as string) || 'desktop').toLowerCase();
      const isCurrent = Boolean(d.isCurrent);
      const u = d.user as SecurityUserRef | undefined;
      const ownerId = (d.userId as string) || u?.id || '';
      if (userFilter && ownerId !== userFilter) return false;
      if (deviceTypeFilter && dtype !== deviceTypeFilter) return false;
      if (sessionFilter === 'current' && !isCurrent) return false;
      if (sessionFilter === 'other' && isCurrent) return false;
      if (q) {
        const hay = [
          u?.fullName,
          u?.email,
          d.deviceName,
          d.os,
          d.browser,
          d.lastIp ? formatIpAddress(d.lastIp) : '',
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, search, userFilter, deviceTypeFilter, sessionFilter]);

  useEffect(() => {
    onTotalChange(isLoading && !data ? null : filteredDevices.length);
  }, [isLoading, data, filteredDevices.length, onTotalChange]);

  const totalPages = Math.max(1, Math.ceil(filteredDevices.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedDevices = filteredDevices.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleRevoke = async (
    id: string,
    isCurrent: boolean,
    deviceName: string,
    ownerLabel?: string,
    isOwnDevice?: boolean,
  ) => {
    const promptMsg = isCurrent
      ? 'Revoke your current device? You will be signed out immediately.'
      : !isOwnDevice && ownerLabel
        ? `Revoke "${deviceName}" for ${ownerLabel}? They will be signed out immediately.`
        : `Revoke "${deviceName}"? It will be signed out immediately.`;
    if (!(await confirmDialog(promptMsg, { danger: true, confirmText: 'Revoke' }))) return;
    setRevokingId(id);
    try {
      await revokeDevice(id).unwrap();
      if (isCurrent) {
        toast.success('Device revoked — signing out');
        dispatch(clearAuth());
        navigate('/login', { replace: true });
      } else {
        toast.success('Device revoked');
      }
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to revoke device'));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOthers = async () => {
    if (
      !(await confirmDialog(
        `Sign out all ${otherOwnDevicesCount} of your other device${otherOwnDevicesCount === 1 ? '' : 's'}? Your current session will stay active.`,
        { danger: true, confirmText: 'Sign Out Others' },
      ))
    ) {
      return;
    }
    try {
      const res = await revokeOtherDevices().unwrap();
      const count = res.data?.revokedCount ?? 0;
      toast.success(
        count > 0
          ? `Signed out ${count} other device${count === 1 ? '' : 's'}`
          : 'No other active devices found',
      );
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to revoke other devices'));
    }
  };

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    setRenameSubmitted(true);
    const trimmed = renameValue.trim();
    if (!renamingDevice || !trimmed) return;
    try {
      await renameDevice({ deviceId: renamingDevice.id, deviceName: trimmed }).unwrap();
      toast.success('Device label updated');
      setRenamingDevice(null);
      setRenameValue('');
      setRenameSubmitted(false);
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to rename device'));
    }
  };

  return (
    <>
      <div className="users-toolbar">
        <SearchInput
          id="devices-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={filterFields}
          values={{
            scope: scopeFilter,
            userId: userFilter,
            deviceType: deviceTypeFilter,
            session: sessionFilter,
          }}
          onChange={(key, value) => {
            if (key === 'scope') {
              setScopeFilter(value);
              if (value === 'mine') setUserFilter('');
            } else if (key === 'userId') {
              setUserFilter(value);
            } else if (key === 'deviceType') {
              setDeviceTypeFilter(value);
            } else if (key === 'session') {
              setSessionFilter(value);
            }
            setPage(1);
          }}
          onClearAll={() => {
            setScopeFilter('');
            setUserFilter('');
            setDeviceTypeFilter('');
            setSessionFilter('');
            setPage(1);
          }}
        />
        {otherOwnDevicesCount > 0 && (
          <div className="sec-toolbar-actions">
            <button
              type="button"
              className="sec-toolbar-btn is-danger"
              disabled={revokingOthers}
              onClick={handleRevokeOthers}
              title="Sign out all of your own other devices"
            >
              {revokingOthers ? <Loader2 size={14} className="spin" /> : <LogOut size={14} />}
              <span>Revoke My Others ({otherOwnDevicesCount})</span>
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <TableSkeleton columns={6} rows={5} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="devices-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 190 }}>User</th>
                    <th style={{ minWidth: 210 }}>Device</th>
                    <th style={{ minWidth: 170 }}>OS / Browser</th>
                    <th style={{ width: 145 }}>IP Address</th>
                    <th style={{ width: 175 }}>Last Seen</th>
                    <th style={{ width: 128, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedDevices.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {devices.length === 0
                          ? 'No registered devices yet. Sign in again to register this device.'
                          : 'No devices match your search or filters.'}
                      </td>
                    </tr>
                  ) : (
                    pagedDevices.map((d) => {
                      const id = d.id as string;
                      const deviceName = (d.deviceName as string) || 'Unknown Device';
                      const deviceType = ((d.deviceType as string) || 'desktop').toLowerCase();
                      const isCurrent = Boolean(d.isCurrent);
                      const isLockedRaw = Boolean(d.isLocked);
                      const lockedUntilStr = (d.lockedUntil as string | null) || null;
                      const isDeviceLocked =
                        isLockedRaw && (!lockedUntilStr || new Date(lockedUntilStr).getTime() > Date.now());
                      const u = d.user as SecurityUserRef | undefined;
                      const ownerId = (d.userId as string) || u?.id;
                      const isOwnDevice = Boolean(currentUserId && ownerId === currentUserId);
                      const canLockDevice = !isCurrent && !isOwnDevice && !u?.isSuperAdmin;
                      const ownerLabel = u?.fullName || u?.email || '';
                      const osBrowser = [d.os as string | null, d.browser as string | null]
                        .filter(Boolean)
                        .join(' · ');

                      return (
                        <tr key={id}>
                          <td>
                            {u ? (
                              <div className="sec-locked-user-cell">
                                <span className="sec-locked-user-name">{u.fullName}</span>
                                <span className="sec-locked-user-email">{u.email}</span>
                              </div>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td>
                            <div className="sec-device-cell">
                              <span className="sec-device-icon" aria-hidden="true">
                                {deviceType === 'mobile' ? (
                                  <Smartphone size={16} />
                                ) : deviceType === 'tablet' ? (
                                  <Tablet size={16} />
                                ) : (
                                  <Monitor size={16} />
                                )}
                              </span>
                              <div className="sec-device-name-wrap">
                                <span className="sec-device-name">{deviceName}</span>
                                {isCurrent && <span className="status-badge active">Current</span>}
                                {isDeviceLocked && <span className="status-badge danger">Locked</span>}
                              </div>
                            </div>
                          </td>
                          <td>{osBrowser || <span className="text-muted">—</span>}</td>
                          <td className="text-mono">
                            {d.lastIp ? formatIpAddress(d.lastIp) : <span className="text-muted">—</span>}
                          </td>
                          <td>
                            {d.lastSeenAt
                              ? new Date(d.lastSeenAt as string).toLocaleString()
                              : <span className="text-muted">Never</span>}
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <div className="sec-row-actions-group">
                              <button
                                type="button"
                                className="sec-row-action-btn"
                                onClick={() => {
                                  setRenamingDevice({ id, deviceName });
                                  setRenameValue(deviceName);
                                  setRenameSubmitted(false);
                                }}
                                title="Rename device"
                                aria-label={`Rename ${deviceName}`}
                              >
                                <Pencil size={14} />
                              </button>
                              {canLockDevice && (
                                isDeviceLocked ? (
                                  <button
                                    type="button"
                                    className="sec-row-action-btn"
                                    disabled={unlockingDeviceId === id}
                                    onClick={async () => {
                                      if (
                                        !(await confirmDialog(`Unlock device "${deviceName}" for ${ownerLabel}?`, {
                                          confirmText: 'Unlock',
                                        }))
                                      ) {
                                        return;
                                      }
                                      setUnlockingDeviceId(id);
                                      try {
                                        await unlockDevice(id).unwrap();
                                        toast.success(`Unlocked ${deviceName}`);
                                      } catch (err: unknown) {
                                        toast.error(extractError(err, 'Failed to unlock device'));
                                      } finally {
                                        setUnlockingDeviceId(null);
                                      }
                                    }}
                                    title="Unlock device"
                                    aria-label={`Unlock ${deviceName}`}
                                  >
                                    {unlockingDeviceId === id ? (
                                      <Loader2 size={14} className="spin" />
                                    ) : (
                                      <Unlock size={14} />
                                    )}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="sec-row-action-btn is-danger"
                                    onClick={() => onRequestLockDevice(id)}
                                    title="Lock device"
                                    aria-label={`Lock ${deviceName}`}
                                  >
                                    <Lock size={14} />
                                  </button>
                                )
                              )}
                              <button
                                type="button"
                                className="sec-row-action-btn is-danger"
                                disabled={revokingId === id}
                                onClick={() => handleRevoke(id, isCurrent, deviceName, ownerLabel, isOwnDevice)}
                                title="Revoke device"
                                aria-label={`Revoke ${deviceName}`}
                              >
                                {revokingId === id ? (
                                  <Loader2 size={14} className="spin" />
                                ) : (
                                  <Trash2 size={14} />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {filteredDevices.length > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredDevices.length)} of{' '}
                  {filteredDevices.length}
                </span>
              </div>
              <div className="page-btns">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  title="Next page"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {renamingDevice && (
        <div className="modal-overlay" onClick={() => setRenamingDevice(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <h2>Rename Device</h2>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setRenamingDevice(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveRename} className="modal-body" noValidate>
              <div className="form-group">
                <label>Device Label *</label>
                <input
                  type="text"
                  className={`input-full${renameSubmitted && !renameValue.trim() ? ' input-error' : ''}`}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  placeholder="e.g. Reception PC, Finance Laptop, MD iPhone"
                  maxLength={100}
                  autoFocus
                />
                {renameSubmitted && !renameValue.trim() && (
                  <span className="field-error-text">Device label is required</span>
                )}
                <span className="sec-hint-text">
                  Custom labels are preserved across future sign-ins for easier device tracking.
                </span>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setRenamingDevice(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingRename}>
                  {savingRename ? 'Saving...' : 'Save Label'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

/* ─── Tab 4: Authentication Audit Log ────────────────────────── */

const AUDIT_EVENT_TYPES = [
  { value: 'login_success', label: 'Login Success' },
  { value: 'login_failure', label: 'Login Failure' },
  { value: 'logout', label: 'Logout' },
  { value: 'token_refresh', label: 'Token Refresh' },
  { value: 'mfa_enabled', label: 'MFA Enabled' },
  { value: 'mfa_disabled', label: 'MFA Disabled' },
  { value: 'mfa_verify_success', label: 'MFA Verify Success' },
  { value: 'mfa_verify_failure', label: 'MFA Verify Failure' },
  { value: 'password_change', label: 'Password Change' },
  { value: 'password_reset_request', label: 'Password Reset Request' },
  { value: 'password_reset_complete', label: 'Password Reset Complete' },
  { value: 'account_locked', label: 'Account Locked' },
  { value: 'account_unlocked', label: 'Account Unlocked' },
  { value: 'device_trusted', label: 'Device Trusted' },
  { value: 'device_revoked', label: 'Device Revoked' },
  { value: 'sso_login', label: 'SSO Login' },
  { value: 'ip_blocked', label: 'IP Blocked' },
  { value: 'token_reuse', label: 'Token Reuse' },
  { value: 'session_locked', label: 'Session Locked' },
  { value: 'session_unlocked', label: 'Session Unlocked' },
];

const AUDIT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'scope',
    label: 'Scope',
    options: [
      { value: 'all', label: 'All Users' },
      { value: 'mine', label: 'My Activity' },
    ],
  },
  {
    key: 'eventType',
    label: 'Event Type',
    options: AUDIT_EVENT_TYPES,
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'success', label: 'Success' },
      { value: 'failure', label: 'Failure' },
    ],
  },
  {
    key: 'dateRange',
    label: 'Date Range',
    type: 'date-range',
    fromKey: 'dateFrom',
    toKey: 'dateTo',
  },
];

function AuditLogSection() {
  const [auditMode, setAuditMode] = useState<'current' | 'archive'>('current');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [scope, setScope] = useState('');
  const [eventType, setEventType] = useState('');
  const [status, setStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedLog, setSelectedLog] = useState<Record<string, unknown> | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const isArchiveWaitingForDates = auditMode === 'archive' && !dateFrom && !dateTo;

  const filterParams = useMemo(() => {
    const p: Record<string, string> = {};
    if (scope === 'mine') p.scope = 'mine';
    if (debouncedSearch) p.search = debouncedSearch;
    if (eventType) p.eventType = eventType;
    if (status) p.status = status;

    if (auditMode === 'current') {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      sevenDaysAgo.setHours(0, 0, 0, 0);
      const effectiveFrom = dateFrom
        ? new Date(Math.max(new Date(dateFrom).getTime(), sevenDaysAgo.getTime()))
        : sevenDaysAgo;
      p.from = effectiveFrom.toISOString();
      if (dateTo) p.to = new Date(dateTo + 'T23:59:59').toISOString();
    } else {
      if (dateFrom) p.from = new Date(dateFrom).toISOString();
      if (dateTo) p.to = new Date(dateTo + 'T23:59:59').toISOString();
    }
    return p;
  }, [auditMode, scope, debouncedSearch, eventType, status, dateFrom, dateTo]);

  const queryParams = useMemo(
    () => ({ page: String(page), limit: String(PAGE_SIZE), ...filterParams }),
    [page, filterParams],
  );

  const { data, isLoading } = useGetAuditLogsQuery(queryParams, { skip: isArchiveWaitingForDates });
  const [fetchLogsForExport] = useLazyGetAuditLogsQuery();

  const logs = isArchiveWaitingForDates ? [] : (data?.data ?? []);
  const meta = isArchiveWaitingForDates
    ? { total: 0, totalPages: 0, page: 1 }
    : (data?.meta ?? { total: 0, totalPages: 0, page: 1 });
  const totalCount = meta.total ?? logs.length;
  const totalPages = Math.max(1, meta.totalPages || Math.ceil(totalCount / PAGE_SIZE));
  const startItem = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endItem = Math.min(page * PAGE_SIZE, totalCount);

  const hasFilters = Boolean(scope || debouncedSearch || eventType || status || dateFrom || dateTo);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await fetchLogsForExport({ ...filterParams, page: '1', limit: '500' }).unwrap();
      const rows = res.data ?? [];
      if (rows.length === 0) {
        toast.error('No audit logs to export');
        return;
      }
      const header = ['User', 'Email', 'Event', 'Status', 'IP Address', 'Device', 'User Agent', 'Date'];
      const lines = [
        header.join(','),
        ...rows.map((r) => {
          const u = r.user as SecurityUserRef | null | undefined;
          const userName = u?.fullName || '';
          const userEmail = u?.email || (r.email as string) || '';
          return [
            escapeCsvCell(userName),
            escapeCsvCell(userEmail),
            escapeCsvCell(r.eventType),
            escapeCsvCell(r.status),
            escapeCsvCell(formatIpAddress(r.ipAddress)),
            escapeCsvCell(formatUserAgent(String(r.userAgent || ''))),
            escapeCsvCell(r.userAgent || ''),
            escapeCsvCell(r.createdAt ? new Date(String(r.createdAt)).toISOString() : ''),
          ].join(',');
        }),
      ];
      const dateStamp = new Date().toISOString().slice(0, 10);
      downloadFile(`auth-audit-log-${dateStamp}.csv`, lines.join('\r\n'), 'text/csv;charset=utf-8');
      toast.success(`Exported ${rows.length} audit log${rows.length === 1 ? '' : 's'}`);
    } catch {
      toast.error('Failed to export audit logs');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="utm-toolbar" style={{ marginBottom: 14 }}>
        <div className="utm-toolbar-left">
          <div className="utm-search-wrap">
            <Search size={14} className="utm-search-ico" />
            <input
              type="text"
              id="audit-log-search"
              className="utm-search-input"
              placeholder="Search user, email, event, IP…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <select
            className="utm-select"
            value={auditMode}
            aria-label="Audit log range mode"
            onChange={(e) => {
              const next = e.target.value as 'current' | 'archive';
              setAuditMode(next);
              setDateFrom('');
              setDateTo('');
              setPage(1);
            }}
          >
            <option value="current">Current (Last 7 Days)</option>
            <option value="archive">Archive</option>
          </select>
          {auditMode === 'archive' && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input
                type="date"
                className="utm-select"
                value={dateFrom}
                aria-label="Archive from date"
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
              />
              <span className="text-muted text-small">to</span>
              <input
                type="date"
                className="utm-select"
                value={dateTo}
                aria-label="Archive to date"
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          )}
          <AddFilterBar
            fields={auditMode === 'archive' ? AUDIT_FILTER_FIELDS.filter((f) => f.key !== 'dateRange') : AUDIT_FILTER_FIELDS}
            values={{
              scope,
              eventType,
              status,
              dateFrom,
              dateTo,
            }}
            onChange={(key, value) => {
              if (key === 'scope') setScope(value);
              else if (key === 'eventType') setEventType(value);
              else if (key === 'status') setStatus(value);
              else if (key === 'dateFrom') setDateFrom(value);
              else if (key === 'dateTo') setDateTo(value);
              setPage(1);
            }}
            onClearAll={() => {
              setScope('');
              setEventType('');
              setStatus('');
              setDateFrom('');
              setDateTo('');
              setPage(1);
            }}
          />
        </div>
        <div className="utm-toolbar-right">
          <button
            type="button"
            className="utm-refresh-btn"
            disabled={exporting || totalCount === 0 || isArchiveWaitingForDates}
            onClick={handleExportCsv}
            title="Export filtered audit logs as CSV"
          >
            {exporting ? <Loader2 size={13} className="spin" /> : <Download size={13} />}
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {!isArchiveWaitingForDates && isLoading ? (
        <TableSkeleton columns={7} rows={5} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="audit-logs-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 185 }}>User</th>
                    <th style={{ minWidth: 155 }}>Event</th>
                    <th style={{ width: 105 }}>Status</th>
                    <th style={{ width: 135 }}>IP Address</th>
                    <th style={{ minWidth: 170 }}>Device</th>
                    <th style={{ width: 170 }}>Date</th>
                    <th style={{ width: 70, textAlign: 'right' }}>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {isArchiveWaitingForDates
                          ? 'Select a date range (From / To) to view archived audit logs.'
                          : hasFilters
                            ? 'No audit logs match your filters.'
                            : 'No audit logs in the last 7 days.'}
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => {
                      const ua = String(log.userAgent || '');
                      const u = log.user as SecurityUserRef | null | undefined;
                      const displayName = u?.fullName || (log.email as string) || '';
                      const displayEmail = u?.email && u.email !== displayName ? u.email : '';
                      const metaObj = log.metadata as Record<string, unknown> | null | undefined;
                      const uaMatchedBot = AI_BOT_UA_RE.test(ua);
                      const isAutomation = metaObj?.automationSuspected === true || uaMatchedBot;
                      const autoSignals = Array.isArray(metaObj?.automationSignals)
                        ? (metaObj.automationSignals as string[])
                        : uaMatchedBot
                          ? ['bot_user_agent']
                          : [];
                      return (
                        <tr
                          key={log.id as string}
                          className="sec-clickable-row"
                          onClick={() => setSelectedLog(log)}
                        >
                          <td data-label="User">
                            {displayName ? (
                              <div className="sec-locked-user-cell">
                                <span className="sec-locked-user-name">{displayName}</span>
                                {displayEmail && <span className="sec-locked-user-email">{displayEmail}</span>}
                              </div>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </td>
                          <td data-label="Event">
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className={`event-badge ${log.eventType as string}`}>
                                {(log.eventType as string).replace(/_/g, ' ')}
                              </span>
                              {isAutomation && (
                                <span
                                  className="utm-ai-badge"
                                  title={`AI / Automation detected: ${formatAutomationSignals(autoSignals) || 'Automated browser'}`}
                                >
                                  <Bot size={11} /> AI / Bot
                                </span>
                              )}
                            </div>
                          </td>
                          <td data-label="Status">
                            {log.status === 'success' ? (
                              <span className="status-success">
                                <CheckCircle size={14} /> Success
                              </span>
                            ) : (
                              <span className="status-failure">
                                <AlertTriangle size={14} /> Failure
                              </span>
                            )}
                          </td>
                          <td data-label="IP Address" className="text-mono">
                            {formatIpAddress(log.ipAddress)}
                          </td>
                          <td data-label="Device" className="text-small text-muted" title={ua || undefined}>
                            {formatUserAgent(ua)}
                          </td>
                          <td data-label="Date">{new Date(log.createdAt as string).toLocaleString()}</td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="sec-row-action-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedLog(log);
                              }}
                              title="View event details"
                              aria-label="View event details"
                            >
                              <Eye size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {totalCount > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {startItem}–{endItem} of {totalCount}
                </span>
              </div>
              <div className="page-btns">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  title="Next page"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {selectedLog && <AuditLogDetailModal log={selectedLog} onClose={() => setSelectedLog(null)} />}
    </>
  );
}

function AuditLogDetailModal({
  log,
  onClose,
}: {
  log: Record<string, unknown>;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const ua = String(log.userAgent || '');
  const u = log.user as SecurityUserRef | null | undefined;
  const displayEmail = u?.email || (log.email ? String(log.email) : '');
  const geo = [log.geoCity, log.geoCountry].filter(Boolean).join(', ');
  const metadata = log.metadata && typeof log.metadata === 'object' ? log.metadata : null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div className="modal-header">
          <h2>Audit Event Details</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="sec-detail-grid">
            {u?.fullName && (
              <>
                <span className="sec-detail-label">User</span>
                <span className="sec-detail-value">{u.fullName}</span>
              </>
            )}

            {Boolean(displayEmail) && (
              <>
                <span className="sec-detail-label">Email</span>
                <span className="sec-detail-value">{displayEmail}</span>
              </>
            )}

            <span className="sec-detail-label">Event</span>
            <span className="sec-detail-value">
              <span className={`event-badge ${log.eventType as string}`}>
                {(log.eventType as string).replace(/_/g, ' ')}
              </span>
            </span>

            <span className="sec-detail-label">Status</span>
            <span className="sec-detail-value">
              {log.status === 'success' ? (
                <span className="status-success">
                  <CheckCircle size={14} /> Success
                </span>
              ) : (
                <span className="status-failure">
                  <AlertTriangle size={14} /> Failure
                </span>
              )}
            </span>

            <span className="sec-detail-label">Timestamp</span>
            <span className="sec-detail-value">
              {log.createdAt ? new Date(String(log.createdAt)).toLocaleString() : '—'}
            </span>

            <span className="sec-detail-label">IP Address</span>
            <span className="sec-detail-value text-mono">{formatIpAddress(log.ipAddress)}</span>

            <span className="sec-detail-label">Device</span>
            <span className="sec-detail-value">{formatUserAgent(ua)}</span>

            {geo && (
              <>
                <span className="sec-detail-label">Location</span>
                <span className="sec-detail-value">{geo}</span>
              </>
            )}

            <span className="sec-detail-label">User-Agent</span>
            <span className="sec-detail-value text-small text-muted">{ua || '—'}</span>

            {metadata && Object.keys(metadata).length > 0 && (
              <>
                <span className="sec-detail-label">Metadata</span>
                <pre className="sec-detail-pre">{JSON.stringify(metadata, null, 2)}</pre>
              </>
            )}
          </div>

          <div className="modal-actions" style={{ marginTop: 20 }}>
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Tab 5: Security & Login Alerts ─────────────────────────── */

const DEFAULT_ALERTS: SecurityAlertPrefs = {
  newDeviceLogin: { inApp: true, email: true },
  loginFailed: { inApp: true, email: true },
  accountLockout: { inApp: true, email: true },
  passwordChanged: { inApp: true, email: true },
  ipBlocked: { inApp: true, email: true },
};

const ALERT_ROWS: { key: keyof SecurityAlertPrefs; title: string; description: string }[] = [
  {
    key: 'newDeviceLogin',
    title: 'User Sign-In Activity',
    description: 'Notify Super Admins whenever any user or Super Admin signs in from any device or IP.',
  },
  {
    key: 'loginFailed',
    title: 'Failed Login Attempt',
    description: 'Notify Super Admins whenever an invalid password or MFA verification code is submitted.',
  },
  {
    key: 'accountLockout',
    title: 'Account Lockout',
    description: 'Notify Super Admins when repeated failed login attempts temporarily lock any user account.',
  },
  {
    key: 'passwordChanged',
    title: 'Password Changed',
    description: 'Notify Super Admins whenever any user updates their account password.',
  },
  {
    key: 'ipBlocked',
    title: 'Blocked IP Access Attempt',
    description: 'Notify Super Admins when a login or session is blocked by an active IP policy rule.',
  },
];

function SecurityAlertsSection() {
  const { data, isLoading } = useGetSecurityAlertsQuery();
  const [updateAlerts, { isLoading: saving }] = useUpdateSecurityAlertsMutation();
  const [prefs, setPrefs] = useState<SecurityAlertPrefs>(DEFAULT_ALERTS);
  const [savedSnapshot, setSavedSnapshot] = useState<SecurityAlertPrefs>(DEFAULT_ALERTS);

  useEffect(() => {
    if (data?.data) {
      const merged: SecurityAlertPrefs = { ...DEFAULT_ALERTS, ...data.data };
      setPrefs(merged);
      setSavedSnapshot(merged);
    }
  }, [data?.data]);

  const isDirty = JSON.stringify(prefs) !== JSON.stringify(savedSnapshot);

  const toggleChannel = (key: keyof SecurityAlertPrefs, channel: 'inApp' | 'email', next: boolean) => {
    setPrefs((prev) => ({
      ...prev,
      [key]: { ...prev[key], [channel]: next },
    }));
  };

  const handleSave = async () => {
    try {
      await updateAlerts(prefs).unwrap();
      setSavedSnapshot(prefs);
      toast.success('Security alert preferences saved');
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to save alert preferences'));
    }
  };

  if (isLoading) return <TableSkeleton columns={3} rows={4} />;

  return (
    <div className="sec-panel">
      <div className="sec-panel-header">
        <div>
          <h2 className="sec-panel-title">Security Alerts (Super Admin)</h2>
          <p className="sec-panel-subtitle">
            Only Super Admins receive organization-wide security alerts across all users and Super Admin devices.
          </p>
        </div>
        <div className="sec-panel-actions">
          {isDirty && (
            <button type="button" className="btn" onClick={() => setPrefs(savedSnapshot)} disabled={saving}>
              Reset
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving || !isDirty}>
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </div>

      {ALERT_ROWS.map((row) => (
        <div key={row.key} className="sec-setting-row">
          <div className="sec-row-info">
            <p className="sec-row-title">{row.title}</p>
            <p className="sec-row-desc">{row.description}</p>
          </div>
          <div className="sec-row-control">
            <div className="sec-alert-channels">
              <label className="sec-channel-toggle">
                <span>In-App</span>
                <ToggleSwitch
                  checked={prefs[row.key].inApp}
                  onChange={(next) => toggleChannel(row.key, 'inApp', next)}
                  ariaLabel={`${row.title} in-app notification`}
                />
              </label>
              <label className="sec-channel-toggle">
                <span>Email</span>
                <ToggleSwitch
                  checked={prefs[row.key].email}
                  onChange={(next) => toggleChannel(row.key, 'email', next)}
                  ariaLabel={`${row.title} email notification`}
                />
              </label>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ─── Tab 6: IP Access Policy (Admin Only) ───────────────────── */

const IP_POLICY_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'policyType',
    label: 'Type',
    options: [
      { value: 'allow', label: 'Allow' },
      { value: 'deny', label: 'Block' },
    ],
  },
  {
    key: 'status',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active' },
      { value: 'inactive', label: 'Inactive' },
    ],
  },
];

function IpPolicySection({
  showAddModal,
  onCloseAddModal,
}: {
  showAddModal: boolean;
  onCloseAddModal: () => void;
}) {
  const confirmDialog = useConfirm();
  const { data, isLoading } = useGetIpPoliciesQuery();
  const [togglePolicy] = useToggleIpPolicyMutation();
  const [deletePolicy] = useDeleteIpPolicyMutation();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const policies = useMemo(() => data?.data ?? [], [data?.data]);
  const currentIp = data?.meta?.currentIp || '';
  const currentIpAllowed = data?.meta?.currentIpAllowed ?? true;

  const filteredPolicies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return policies.filter((p) => {
      const ruleType = String(p.policyType ?? p.type ?? 'allow');
      const isActive = p.isActive !== false;
      if (typeFilter && ruleType !== typeFilter) return false;
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      if (q) {
        const cidr = String(p.cidr ?? p.ipAddress ?? '').toLowerCase();
        const desc = String(p.description ?? '').toLowerCase();
        if (!cidr.includes(q) && !desc.includes(q)) return false;
      }
      return true;
    });
  }, [policies, search, typeFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredPolicies.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedPolicies = filteredPolicies.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleToggle = async (id: string, nextActive: boolean) => {
    setTogglingId(id);
    try {
      const res = await togglePolicy({ id, isActive: nextActive }).unwrap();
      const kicked = Math.max(res?.meta?.revokedSessions ?? 0, res?.meta?.kickedSockets ?? 0);
      toast.success(
        nextActive
          ? kicked > 0
            ? `IP rule enabled — signed out ${kicked} active session${kicked === 1 ? '' : 's'}`
            : 'IP rule enabled'
          : 'IP rule disabled',
      );
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to update rule status'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id: string, cidr: string) => {
    if (
      !(await confirmDialog(`Delete IP rule "${cidr}"?`, {
        danger: true,
        confirmText: 'Delete',
      }))
    ) {
      return;
    }
    try {
      await deletePolicy(id).unwrap();
      toast.success('IP rule deleted');
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to delete IP rule'));
    }
  };

  const hasActiveAllowRules = useMemo(
    () => policies.some((p) => p.isActive !== false && String(p.policyType ?? p.type) === 'allow'),
    [policies],
  );

  return (
    <>
      {!currentIpAllowed && currentIp && (
        <div className="sec-alert-banner is-warning">
          <div className="sec-alert-banner-left">
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <span>
              <strong>Self-lockout warning:</strong> Your current IP (<code className="text-mono">{currentIp}</code>) is not permitted by the active IP policies. Add <code className="text-mono">{currentIp}/32</code> as an Allow rule before signing out.
            </span>
          </div>
        </div>
      )}

      <div className="users-toolbar">
        <SearchInput
          id="ip-policy-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={IP_POLICY_FILTER_FIELDS}
          values={{
            policyType: typeFilter,
            status: statusFilter,
          }}
          onChange={(key, value) => {
            if (key === 'policyType') setTypeFilter(value);
            else if (key === 'status') setStatusFilter(value);
            setPage(1);
          }}
          onClearAll={() => {
            setTypeFilter('');
            setStatusFilter('');
            setPage(1);
          }}
        />
      </div>

      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="ip-policies-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 180 }}>IP / CIDR</th>
                    <th style={{ width: 110 }}>Type</th>
                    <th style={{ minWidth: 200 }}>Description</th>
                    <th style={{ width: 110 }}>Status</th>
                    <th style={{ width: 90, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedPolicies.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {policies.length === 0
                          ? 'No IP policies configured. All IP addresses are currently allowed.'
                          : 'No IP policies match your search or filters.'}
                      </td>
                    </tr>
                  ) : (
                    pagedPolicies.map((p) => {
                      const id = p.id as string;
                      const ruleType = String(p.policyType ?? p.type ?? 'allow');
                      const ruleCidr = String(p.cidr ?? p.ipAddress ?? '');
                      const isAllow = ruleType === 'allow';
                      const isActive = p.isActive !== false;

                      return (
                        <tr key={id} style={{ opacity: isActive ? 1 : 0.65 }}>
                          <td className="text-mono">{ruleCidr}</td>
                          <td>
                            <span className={`status-badge ${isAllow ? 'active' : 'danger'}`}>
                              {isAllow ? 'Allow' : 'Block'}
                            </span>
                          </td>
                          <td>{(p.description as string) || <span className="text-muted">—</span>}</td>
                          <td>
                            <ToggleSwitch
                              checked={isActive}
                              disabled={togglingId === id}
                              onChange={(next) => handleToggle(id, next)}
                              ariaLabel={`Toggle rule ${ruleCidr}`}
                            />
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="sec-row-action-btn is-danger"
                              onClick={() => handleDelete(id, ruleCidr)}
                              title="Delete rule"
                              aria-label={`Delete ${ruleCidr}`}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {filteredPolicies.length > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredPolicies.length)} of{' '}
                  {filteredPolicies.length}
                </span>
              </div>
              <div className="page-btns">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  title="Next page"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {showAddModal && (
        <AddIpPolicyModal
          currentIp={currentIp}
          hasActiveAllowRules={hasActiveAllowRules}
          currentIpAllowed={currentIpAllowed}
          onClose={onCloseAddModal}
        />
      )}
    </>
  );
}

function AddIpPolicyModal({
  currentIp,
  hasActiveAllowRules,
  currentIpAllowed,
  onClose,
}: {
  currentIp: string;
  hasActiveAllowRules: boolean;
  currentIpAllowed: boolean;
  onClose: () => void;
}) {
  const [createPolicy, { isLoading: creating }] = useCreateIpPolicyMutation();
  const [cidr, setCidr] = useState('');
  const [policyType, setPolicyType] = useState<'allow' | 'deny'>('allow');
  const [description, setDescription] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const trimmedCidr = cidr.trim();
  const isIpv6 = currentIp.includes(':');
  const currentIpWithPrefix = currentIp ? `${currentIp}/${isIpv6 ? 128 : 32}` : '';

  const mayLockOutSelf =
    Boolean(currentIp) &&
    policyType === 'allow' &&
    !hasActiveAllowRules &&
    Boolean(trimmedCidr) &&
    trimmedCidr !== currentIp &&
    trimmedCidr !== currentIpWithPrefix &&
    trimmedCidr !== '0.0.0.0/0' &&
    trimmedCidr !== '::/0';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!trimmedCidr) return;
    try {
      const res = await createPolicy({
        cidr: trimmedCidr,
        policyType,
        ...(description.trim() ? { description: description.trim() } : {}),
      }).unwrap();
      const kicked = Math.max(res?.meta?.revokedSessions ?? 0, res?.meta?.kickedSockets ?? 0);
      toast.success(
        kicked > 0
          ? `IP policy added — signed out ${kicked} active session${kicked === 1 ? '' : 's'}`
          : 'IP policy added',
      );
      onClose();
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to add IP policy'));
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
        <div className="modal-header">
          <h2>Add IP Policy Rule</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body" noValidate>
          {currentIp && (
            <div className="sec-current-ip-bar">
              <span>
                Your current IP: <strong className="text-mono">{currentIp}</strong>
              </span>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  setCidr(currentIpWithPrefix);
                  setPolicyType('allow');
                  if (!description.trim()) setDescription('Current Admin IP');
                }}
              >
                Use Current IP ({isIpv6 ? '/128' : '/32'})
              </button>
            </div>
          )}

          {(mayLockOutSelf || (!currentIpAllowed && policyType === 'deny')) && (
            <div className="sec-alert-banner is-warning" style={{ marginBottom: 14 }}>
              <div className="sec-alert-banner-left">
                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                <span>
                  Adding your first <strong>Allow</strong> rule blocks all other IPs. Make sure your own IP ({currentIp}) is also allowed so you don&apos;t lock yourself out.
                </span>
              </div>
            </div>
          )}

          <div className="form-group">
            <label>IP Address / CIDR *</label>
            <input
              className={`input-full${submitted && !trimmedCidr ? ' input-error' : ''}`}
              value={cidr}
              onChange={(e) => setCidr(e.target.value)}
              placeholder="e.g. 203.81.70.12/32 or 192.168.1.0/24"
              autoFocus
            />
            {submitted && !trimmedCidr ? (
              <span className="field-error-text">IP address or CIDR is required</span>
            ) : (
              <span className="sec-hint-text">
                Single IP: x.x.x.x/32 · Subnet range: 192.168.1.0/24
              </span>
            )}
          </div>

          <div className="form-group">
            <label>Rule Type</label>
            <select
              className="input-full"
              value={policyType}
              onChange={(e) => setPolicyType(e.target.value as 'allow' | 'deny')}
            >
              <option value="allow">Allow (Whitelist)</option>
              <option value="deny">Block (Blacklist)</option>
            </select>
          </div>

          <div className="form-group">
            <label>Description</label>
            <input
              className="input-full"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Head Office Wi-Fi, VPN Gateway"
              maxLength={255}
            />
          </div>

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose} disabled={creating}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? 'Adding...' : 'Add Rule'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ─── Tab 7: Password & Session Policy (Admin Only) ──────────── */

interface PasswordPolicyFormState {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
  maxAgeDays: number;
  historyCount: number;
  maxFailedAttempts: number;
  lockoutDurationMins: number;
  sessionTimeoutMins: number;
  maxConcurrentDevices: number;
  mfaRequired: boolean;
}

const STANDARD_POLICY_PRESET: PasswordPolicyFormState = {
  minLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true,
  maxAgeDays: 90,
  historyCount: 5,
  maxFailedAttempts: 5,
  lockoutDurationMins: 30,
  sessionTimeoutMins: 480,
  maxConcurrentDevices: 0,
  mfaRequired: false,
};

const STRICT_POLICY_PRESET: PasswordPolicyFormState = {
  minLength: 12,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true,
  maxAgeDays: 60,
  historyCount: 10,
  maxFailedAttempts: 3,
  lockoutDurationMins: 60,
  sessionTimeoutMins: 60,
  maxConcurrentDevices: 2,
  mfaRequired: true,
};

const MAX_DEVICES_OPTIONS = [
  { label: 'Unlimited', count: 0 },
  { label: '1 device', count: 1 },
  { label: '2 devices', count: 2 },
  { label: '3 devices', count: 3 },
  { label: '5 devices', count: 5 },
  { label: '10 devices', count: 10 },
];

const SESSION_TIMEOUT_OPTIONS = [
  { label: '1 minute', mins: 1 },
  { label: '5 minutes', mins: 5 },
  { label: '10 minutes', mins: 10 },
  { label: '15 minutes', mins: 15 },
  { label: '30 minutes', mins: 30 },
  { label: '1 hour', mins: 60 },
  { label: '2 hours', mins: 120 },
  { label: '4 hours', mins: 240 },
  { label: '8 hours', mins: 480 },
  { label: '12 hours', mins: 720 },
  { label: '24 hours', mins: 1440 },
];

function policiesEqual(a: PasswordPolicyFormState, b: PasswordPolicyFormState): boolean {
  return (
    a.minLength === b.minLength &&
    a.requireUppercase === b.requireUppercase &&
    a.requireLowercase === b.requireLowercase &&
    a.requireNumber === b.requireNumber &&
    a.requireSpecial === b.requireSpecial &&
    a.maxAgeDays === b.maxAgeDays &&
    a.historyCount === b.historyCount &&
    a.maxFailedAttempts === b.maxFailedAttempts &&
    a.lockoutDurationMins === b.lockoutDurationMins &&
    a.sessionTimeoutMins === b.sessionTimeoutMins &&
    a.maxConcurrentDevices === b.maxConcurrentDevices &&
    a.mfaRequired === b.mfaRequired
  );
}

function formatTimeoutLabel(mins: number): string {
  const preset = SESSION_TIMEOUT_OPTIONS.find((o) => o.mins === mins);
  if (preset) return preset.label;
  if (mins === 1) return '1 minute';
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60} ${mins === 60 ? 'hour' : 'hours'}`;
  return `${mins} minutes`;
}

function mapPolicyToForm(policy: Record<string, unknown>): PasswordPolicyFormState {
  return {
    minLength: Number(policy.minLength ?? 8),
    requireUppercase: Boolean(policy.requireUppercase ?? true),
    requireLowercase: Boolean(policy.requireLowercase ?? true),
    requireNumber: Boolean(policy.requireNumber ?? policy.requireNumbers ?? true),
    requireSpecial: Boolean(policy.requireSpecial ?? true),
    maxAgeDays: Number(policy.maxAgeDays ?? 90),
    historyCount: Number(policy.historyCount ?? policy.preventReuse ?? 5),
    maxFailedAttempts: Number(policy.maxFailedAttempts ?? policy.lockoutThreshold ?? 5),
    lockoutDurationMins: Number(policy.lockoutDurationMins ?? policy.lockoutDurationMinutes ?? 30),
    sessionTimeoutMins: Number(policy.sessionTimeoutMins ?? 480),
    maxConcurrentDevices: Number(policy.maxConcurrentDevices ?? 0),
    mfaRequired: Boolean(policy.mfaRequired ?? false),
  };
}

function PasswordPolicySection({ readOnly = false }: { readOnly?: boolean }) {
  const { data: adminPolicyData, isLoading: adminLoading } = useGetPasswordPolicyQuery(undefined, {
    skip: readOnly,
  });
  const { data: reqPolicyData, isLoading: reqLoading } = useGetPasswordRequirementsQuery(undefined, {
    skip: !readOnly,
  });
  const isLoading = readOnly ? reqLoading : adminLoading;
  const rawPolicy = readOnly
    ? (reqPolicyData?.data as unknown as Record<string, unknown> | undefined)
    : (adminPolicyData?.data ?? undefined);

  const [updatePolicy, { isLoading: saving }] = useUpdatePasswordPolicyMutation();
  const [form, setForm] = useState<PasswordPolicyFormState>(STANDARD_POLICY_PRESET);
  const [savedSnapshot, setSavedSnapshot] = useState<PasswordPolicyFormState>(STANDARD_POLICY_PRESET);

  useEffect(() => {
    if (rawPolicy) {
      const mapped = mapPolicyToForm(rawPolicy);
      setForm(mapped);
      setSavedSnapshot(mapped);
    }
  }, [rawPolicy]);

  const isDirty = !readOnly && !policiesEqual(form, savedSnapshot);
  const activePreset: 'standard' | 'strict' | 'custom' = policiesEqual(form, STANDARD_POLICY_PRESET)
    ? 'standard'
    : policiesEqual(form, STRICT_POLICY_PRESET)
      ? 'strict'
      : 'custom';

  const hasCustomTimeout = !SESSION_TIMEOUT_OPTIONS.some((o) => o.mins === form.sessionTimeoutMins);
  const hasCustomDeviceLimit = !MAX_DEVICES_OPTIONS.some((o) => o.count === form.maxConcurrentDevices);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    try {
      await updatePolicy(form as unknown as Record<string, unknown>).unwrap();
      setSavedSnapshot(form);
      toast.success('Security policy updated');
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to save password policy'));
    }
  };

  if (isLoading) return <TableSkeleton columns={3} rows={6} />;

  return (
    <form onSubmit={handleSave}>
      {!readOnly && (
        <div className="sec-policy-topbar">
          <div className="sec-policy-presets">
            <span className="sec-policy-presets-label">Preset:</span>
            <button
              type="button"
              className={`sec-preset-pill${activePreset === 'standard' ? ' is-active' : ''}`}
              onClick={() => setForm(STANDARD_POLICY_PRESET)}
            >
              Standard
            </button>
            <button
              type="button"
              className={`sec-preset-pill${activePreset === 'strict' ? ' is-active' : ''}`}
              onClick={() => setForm(STRICT_POLICY_PRESET)}
            >
              Strict
            </button>
            {activePreset === 'custom' && (
              <span className="sec-preset-pill is-active" style={{ cursor: 'default' }}>
                Custom
              </span>
            )}
          </div>

          <div className="sec-panel-actions">
            {isDirty && (
              <button type="button" className="btn" onClick={() => setForm(savedSnapshot)} disabled={saving}>
                Reset
              </button>
            )}
            <button type="submit" className="btn btn-primary" disabled={saving || !isDirty}>
              {saving ? 'Saving...' : 'Save Policy'}
            </button>
          </div>
        </div>
      )}

      <div className="sec-policy-grid">
        {/* Card 1: Password Strength & Expiry */}
        <div className="sec-policy-card">
          <h3 className="sec-policy-card-title">Password Strength &amp; Expiry</h3>
          <p className="sec-policy-card-sub">Set minimum length, rotation schedule, and password history.</p>

          <div className="sec-policy-fields-3">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Min Length</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={6}
                  max={128}
                  disabled={readOnly}
                  value={form.minLength}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      minLength: Math.max(6, Math.min(128, Number(e.target.value) || 6)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">chars</span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Max Age</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={0}
                  max={365}
                  disabled={readOnly}
                  value={form.maxAgeDays}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      maxAgeDays: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">{form.maxAgeDays === 0 ? 'never' : 'days'}</span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Prevent Reuse</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={0}
                  max={24}
                  disabled={readOnly}
                  value={form.historyCount}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      historyCount: Math.max(0, Math.min(24, Number(e.target.value) || 0)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">{form.historyCount === 0 ? 'off' : 'last'}</span>
              </div>
            </div>
          </div>

          <p className="sec-policy-note">
            Set Max Age or Prevent Reuse to <strong>0</strong> to disable expiration or history checks.
          </p>
        </div>

        {/* Card 2: Character Requirements */}
        <div className="sec-policy-card">
          <h3 className="sec-policy-card-title">Character Requirements</h3>
          <p className="sec-policy-card-sub">Required character classes for every new password.</p>

          <div className="sec-switch-list">
            {(
              [
                ['requireUppercase', 'Uppercase letters (A–Z)'],
                ['requireLowercase', 'Lowercase letters (a–z)'],
                ['requireNumber', 'Numbers (0–9)'],
                ['requireSpecial', 'Special characters (!@#$%^&*)'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="sec-switch-row">
                <span className="sec-switch-row-label">{label}</span>
                <ToggleSwitch
                  checked={form[key]}
                  disabled={readOnly}
                  onChange={(next) => setForm((prev) => ({ ...prev, [key]: next }))}
                  ariaLabel={`Require ${label}`}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Card 3: Account Lockout */}
        <div className="sec-policy-card">
          <h3 className="sec-policy-card-title">Account Lockout</h3>
          <p className="sec-policy-card-sub">Protect accounts from repeated brute-force login attempts.</p>

          <div className="sec-policy-fields-2">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Failed Attempts</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={1}
                  max={20}
                  disabled={readOnly}
                  value={form.maxFailedAttempts}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      maxFailedAttempts: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">tries</span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Lockout Duration</label>
              <div className="sec-unit-input">
                <input
                  type="number"
                  className="input-full"
                  min={1}
                  max={1440}
                  disabled={readOnly}
                  value={form.lockoutDurationMins}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      lockoutDurationMins: Math.max(1, Math.min(1440, Number(e.target.value) || 1)),
                    }))
                  }
                />
                <span className="sec-unit-suffix">min</span>
              </div>
            </div>
          </div>

          <p className="sec-policy-note">
            Accounts lock for <strong>{form.lockoutDurationMins} min</strong> after{' '}
            <strong>{form.maxFailedAttempts}</strong> consecutive failed attempts.
          </p>
        </div>

        {/* Card 4: Session & MFA */}
        <div className="sec-policy-card">
          <h3 className="sec-policy-card-title">Session &amp; MFA</h3>
          <p className="sec-policy-card-sub">Idle timeout, concurrent device cap, and 2FA enforcement.</p>

          <div className="sec-policy-fields-2">
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Idle Session Timeout</label>
              <select
                className="input-full"
                aria-label="Idle session timeout"
                disabled={readOnly}
                value={form.sessionTimeoutMins}
                onChange={(e) => setForm((prev) => ({ ...prev, sessionTimeoutMins: Number(e.target.value) }))}
              >
                {hasCustomTimeout && (
                  <option value={form.sessionTimeoutMins}>
                    {formatTimeoutLabel(form.sessionTimeoutMins)} (Custom)
                  </option>
                )}
                {SESSION_TIMEOUT_OPTIONS.map((opt) => (
                  <option key={opt.mins} value={opt.mins}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>Max Active Devices</label>
              <select
                className="input-full"
                aria-label="Max active devices per user"
                disabled={readOnly}
                value={form.maxConcurrentDevices}
                onChange={(e) => setForm((prev) => ({ ...prev, maxConcurrentDevices: Number(e.target.value) }))}
              >
                {hasCustomDeviceLimit && (
                  <option value={form.maxConcurrentDevices}>
                    {form.maxConcurrentDevices} devices (Custom)
                  </option>
                )}
                {MAX_DEVICES_OPTIONS.map((opt) => (
                  <option key={opt.count} value={opt.count}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="sec-policy-note">
            {form.maxConcurrentDevices > 0
              ? `Blocks new device sign-ins for non-Super Admin users once they reach ${form.maxConcurrentDevices} active device${form.maxConcurrentDevices === 1 ? '' : 's'} (Super Admin is unlimited).`
              : 'Users can stay signed in on unlimited devices simultaneously.'}
          </p>

          <div className="sec-policy-divider" />

          <div className="sec-switch-row" style={{ paddingTop: 0, paddingBottom: 0 }}>
            <div>
              <div className="sec-switch-row-label">Enforce Two-Factor Authentication</div>
              <div className="sec-switch-row-hint">
                Require all organization users to set up TOTP 2FA.
              </div>
            </div>
            <ToggleSwitch
              checked={form.mfaRequired}
              disabled={readOnly}
              onChange={(next) => setForm((prev) => ({ ...prev, mfaRequired: next }))}
              ariaLabel="Enforce two-factor authentication"
            />
          </div>
        </div>
      </div>
    </form>
  );
}

/* ─── Tab 8: Locked Accounts (Admin Only) ────────────────────── */

const LOCKED_ACCOUNT_FILTER_FIELDS: FilterFieldDef[] = [
  {
    key: 'lockType',
    label: 'Type',
    options: [
      { value: 'manual', label: 'Manual Lock' },
      { value: 'auto', label: 'Auto-Lock' },
    ],
  },
  {
    key: 'lockStatus',
    label: 'Status',
    options: [
      { value: 'active', label: 'Active Lock' },
      { value: 'expired', label: 'Expired (Auto-unlocks on login)' },
    ],
  },
  {
    key: 'targetType',
    label: 'Target',
    options: [
      { value: 'user', label: 'User Account' },
      { value: 'device', label: 'Device' },
    ],
  },
];

function formatRemainingUnlock(autoUnlockAt: string | null, isExpired: boolean): string {
  if (!autoUnlockAt) return 'Admin unlock only';
  if (isExpired) return 'Expired';
  const diffMins = Math.max(1, Math.ceil((new Date(autoUnlockAt).getTime() - Date.now()) / 60000));
  if (diffMins < 60) return `In ${diffMins}m (${new Date(autoUnlockAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
  const hrs = Math.floor(diffMins / 60);
  const mins = diffMins % 60;
  return `In ${hrs}h${mins > 0 ? ` ${mins}m` : ''}`;
}

function LockedAccountsSection({
  showLockModal,
  preselectedDeviceId,
  onCloseLockModal,
}: {
  showLockModal: boolean;
  preselectedDeviceId?: string | null;
  onCloseLockModal: () => void;
}) {
  const confirmDialog = useConfirm();
  const currentUserId = useAppSelector((s) => s.auth.user?.id);
  const { data, isLoading } = useGetLockedAccountsQuery();
  const { data: lockableData, isLoading: loadingLockable } = useGetLockableUsersQuery(undefined, {
    skip: !showLockModal,
  });
  const { data: allDevicesData, isLoading: loadingDevices } = useGetDevicesQuery(
    { scope: 'all' },
    { skip: !showLockModal },
  );
  const [lockAccount, { isLoading: lockingUser }] = useLockAccountMutation();
  const [lockDevice, { isLoading: lockingDevice }] = useLockDeviceMutation();
  const locking = lockingUser || lockingDevice;
  const [unlockAccount] = useUnlockAccountMutation();
  const [unlockDevice] = useUnlockDeviceMutation();
  const [unlockAllAccounts, { isLoading: unlockingAll }] = useUnlockAllAccountsMutation();

  const [search, setSearch] = useState('');
  const [lockTypeFilter, setLockTypeFilter] = useState('');
  const [lockStatusFilter, setLockStatusFilter] = useState('');
  const [targetTypeFilter, setTargetTypeFilter] = useState('');
  const [unlockingId, setUnlockingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [lockTargetType, setLockTargetType] = useState<'user' | 'device'>('user');
  const [selectedLockUserId, setSelectedLockUserId] = useState('');
  const [selectedLockDeviceId, setSelectedLockDeviceId] = useState('');
  const [lockReason, setLockReason] = useState('');
  const [lockDurationPreset, setLockDurationPreset] = useState<'15' | '30' | '60' | '1440' | 'custom' | 'indefinite'>('30');
  const [customLockMins, setCustomLockMins] = useState('45');
  const [lockSubmitted, setLockSubmitted] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    if (showLockModal && preselectedDeviceId) {
      setLockTargetType('device');
      setSelectedLockDeviceId(preselectedDeviceId);
    }
  }, [showLockModal, preselectedDeviceId]);

  // Refresh countdown display every 30s only when there is at least one active timed lock
  const hasActiveTimedLock = useMemo(
    () => (data?.data ?? []).some((a) => Boolean(a.autoUnlockAt) && !a.isExpired),
    [data?.data],
  );
  useEffect(() => {
    if (!hasActiveTimedLock) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, [hasActiveTimedLock]);

  const lockedAccounts = useMemo(() => data?.data ?? [], [data?.data]);
  const lockableUsers = useMemo(() => lockableData?.data ?? [], [lockableData?.data]);
  const lockableDevices = useMemo(() => {
    const raw = allDevicesData?.data ?? [];
    return raw.filter((d) => {
      const u = d.user as SecurityUserRef | undefined;
      const ownerId = (d.userId as string) || u?.id;
      const isOwn = Boolean(currentUserId && ownerId === currentUserId);
      const isCurrent = Boolean(d.isCurrent);
      const isLockedRaw = Boolean(d.isLocked);
      const lockedUntilStr = (d.lockedUntil as string | null) || null;
      const isLockedActive =
        isLockedRaw && (!lockedUntilStr || new Date(lockedUntilStr).getTime() > Date.now());
      return !isCurrent && !isOwn && !u?.isSuperAdmin && !isLockedActive;
    });
  }, [allDevicesData?.data, currentUserId]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lockedAccounts.filter((acc) => {
      const rowTarget = acc.targetType ?? 'user';
      if (targetTypeFilter && rowTarget !== targetTypeFilter) return false;
      if (lockTypeFilter === 'manual' && !acc.isManualLock) return false;
      if (lockTypeFilter === 'auto' && acc.isManualLock) return false;
      if (lockStatusFilter === 'active' && acc.isExpired) return false;
      if (lockStatusFilter === 'expired' && !acc.isExpired) return false;
      if (q) {
        const hay = `${acc.fullName} ${acc.email} ${acc.deviceName || ''} ${acc.lockedReason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [lockedAccounts, search, targetTypeFilter, lockTypeFilter, lockStatusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredAccounts.length / PAGE_SIZE));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const currentPage = Math.min(page, totalPages);
  const pagedAccounts = filteredAccounts.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleCloseLockModal = () => {
    setLockTargetType('user');
    setSelectedLockUserId('');
    setSelectedLockDeviceId('');
    setLockReason('');
    setLockDurationPreset('30');
    setCustomLockMins('45');
    setLockSubmitted(false);
    onCloseLockModal();
  };

  const resolvedDurationMinutes: number | null = useMemo(() => {
    if (lockDurationPreset === 'indefinite') return null;
    if (lockDurationPreset === 'custom') {
      const parsed = Math.round(Number(customLockMins));
      return Number.isFinite(parsed) && parsed >= 1 && parsed <= 43200 ? parsed : NaN;
    }
    return Number(lockDurationPreset);
  }, [lockDurationPreset, customLockMins]);

  const formatLockDuration = (mins: number): string => {
    const days = Math.floor(mins / 1440);
    const hours = Math.floor((mins % 1440) / 60);
    const remMins = mins % 60;
    const parts: string[] = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (remMins > 0 || parts.length === 0) parts.push(`${remMins}m`);
    return parts.join(' ');
  };

  const handleSubmitLock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockSubmitted(true);
    if (lockTargetType === 'user' && !selectedLockUserId) return;
    if (lockTargetType === 'device' && !selectedLockDeviceId) return;
    if (resolvedDurationMinutes !== null && Number.isNaN(resolvedDurationMinutes)) return;
    const timerNote = resolvedDurationMinutes
      ? ` for ${formatLockDuration(resolvedDurationMinutes)}`
      : ' (manual unlock required)';
    try {
      if (lockTargetType === 'device') {
        await lockDevice({
          deviceId: selectedLockDeviceId,
          reason: lockReason.trim() || undefined,
          durationMinutes: resolvedDurationMinutes,
        }).unwrap();
        const lockedDev = lockableDevices.find((d) => (d.id as string) === selectedLockDeviceId);
        const devLabel = (lockedDev?.deviceName as string) || 'device';
        toast.success(`Locked ${devLabel}${timerNote} and signed out its session`);
      } else {
        await lockAccount({
          userId: selectedLockUserId,
          reason: lockReason.trim() || undefined,
          durationMinutes: resolvedDurationMinutes,
        }).unwrap();
        const lockedUser = lockableUsers.find((u) => u.id === selectedLockUserId);
        toast.success(`Locked ${lockedUser?.fullName || 'account'}${timerNote} and signed out all sessions`);
      }
      handleCloseLockModal();
    } catch (err: unknown) {
      toast.error(extractError(err, lockTargetType === 'device' ? 'Failed to lock device' : 'Failed to lock account'));
    }
  };

  const handleUnlock = async (acc: { id: string; targetType?: 'user' | 'device'; fullName: string; deviceName?: string | null }) => {
    const isDevice = acc.targetType === 'device';
    const label = isDevice ? `${acc.deviceName || 'Device'} (${acc.fullName})` : acc.fullName;
    const prompt = isDevice
      ? `Unlock device "${acc.deviceName || 'Unknown Device'}" for "${acc.fullName}"?`
      : `Unlock account for "${acc.fullName}"? Failed login attempts will be reset to 0.`;
    if (!(await confirmDialog(prompt, { confirmText: 'Unlock' }))) {
      return;
    }
    setUnlockingId(acc.id);
    try {
      if (isDevice) {
        await unlockDevice(acc.id).unwrap();
      } else {
        await unlockAccount(acc.id).unwrap();
      }
      toast.success(`Unlocked ${label}`);
    } catch (err: unknown) {
      toast.error(extractError(err, isDevice ? 'Failed to unlock device' : 'Failed to unlock account'));
    } finally {
      setUnlockingId(null);
    }
  };

  const handleUnlockAll = async () => {
    if (
      !(await confirmDialog(
        `Unlock all ${lockedAccounts.length} locked item${lockedAccounts.length === 1 ? '' : 's'}?`,
        { confirmText: 'Unlock All' },
      ))
    ) {
      return;
    }
    try {
      const res = await unlockAllAccounts().unwrap();
      const count = res.data?.unlockedCount ?? 0;
      toast.success(`Unlocked ${count} item${count === 1 ? '' : 's'}`);
    } catch (err: unknown) {
      toast.error(extractError(err, 'Failed to unlock accounts'));
    }
  };

  return (
    <>
      <div className="users-toolbar">
        <SearchInput
          id="locked-accounts-search"
          value={search}
          onChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
        />
        <AddFilterBar
          fields={LOCKED_ACCOUNT_FILTER_FIELDS}
          values={{ lockType: lockTypeFilter, lockStatus: lockStatusFilter, targetType: targetTypeFilter }}
          onChange={(key, value) => {
            if (key === 'lockType') setLockTypeFilter(value);
            else if (key === 'lockStatus') setLockStatusFilter(value);
            else if (key === 'targetType') setTargetTypeFilter(value);
            setPage(1);
          }}
          onClearAll={() => {
            setLockTypeFilter('');
            setLockStatusFilter('');
            setTargetTypeFilter('');
            setPage(1);
          }}
        />
        {lockedAccounts.length > 1 && (
          <div className="sec-toolbar-actions">
            <button
              type="button"
              className="sec-toolbar-btn"
              disabled={unlockingAll}
              onClick={handleUnlockAll}
            >
              {unlockingAll ? <Loader2 size={14} className="spin" /> : <Unlock size={14} />}
              <span>Unlock All ({lockedAccounts.length})</span>
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <TableSkeleton columns={6} rows={4} />
      ) : (
        <>
          <div className="users-table-wrap billing-table-wrap">
            <TableScrollWrapper>
              <table className="audit-table billing-table users-table" id="locked-accounts-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 240 }}>User / Device</th>
                    <th style={{ minWidth: 200 }}>Reason</th>
                    <th style={{ width: 130, textAlign: 'right' }}>Failed Attempts</th>
                    <th style={{ width: 175 }}>Locked At</th>
                    <th style={{ width: 175 }}>Unlock Policy</th>
                    <th style={{ width: 110, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '44px 16px' }} className="text-muted">
                        {lockedAccounts.length === 0
                          ? 'No accounts or devices are currently locked.'
                          : 'No locked items match your search or filters.'}
                      </td>
                    </tr>
                  ) : (
                    pagedAccounts.map((acc) => {
                      const isDevice = acc.targetType === 'device';
                      return (
                      <tr key={`${acc.targetType ?? 'user'}-${acc.id}`}>
                        <td>
                          <div className="sec-locked-user-cell">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className="sec-locked-user-name">
                                {isDevice ? (acc.deviceName || 'Unknown Device') : acc.fullName}
                              </span>
                              <span className={`status-badge ${isDevice ? 'info' : 'warning'}`} style={{ fontSize: '0.68rem', padding: '1px 6px' }}>
                                {isDevice ? 'Device' : 'User Account'}
                              </span>
                            </div>
                            {isDevice ? (
                              <span className="sec-locked-user-email">
                                {acc.fullName}{acc.fullName !== acc.email ? ` · ${acc.email}` : ''}
                              </span>
                            ) : (
                              acc.fullName !== acc.email && (
                                <span className="sec-locked-user-email">{acc.email}</span>
                              )
                            )}
                          </div>
                        </td>
                        <td>{acc.lockedReason}</td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                          {isDevice ? <span className="text-muted">—</span> : acc.failedAttempts}
                        </td>
                        <td>
                          {acc.lockedAt ? new Date(acc.lockedAt).toLocaleString() : <span className="text-muted">—</span>}
                        </td>
                        <td>
                          {(() => {
                            const unlockMs = acc.autoUnlockAt ? new Date(acc.autoUnlockAt).getTime() : null;
                            const expiredNow = acc.isExpired || (unlockMs !== null && nowTick >= unlockMs);
                            if (acc.isManualLock && !acc.autoUnlockAt) {
                              return <span className="status-badge warning">Manual Lock</span>;
                            }
                            if (expiredNow) {
                              return <span className="status-badge active">Expired</span>;
                            }
                            return (
                              <span className="text-small">
                                {acc.isManualLock ? 'Timed · ' : ''}
                                {formatRemainingUnlock(acc.autoUnlockAt, expiredNow)}
                              </span>
                            );
                          })()}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="sec-unlock-btn"
                            disabled={unlockingId === acc.id}
                            onClick={() => handleUnlock(acc)}
                          >
                            {unlockingId === acc.id ? (
                              <Loader2 size={13} className="spin" />
                            ) : (
                              <Unlock size={13} />
                            )}
                            <span>Unlock</span>
                          </button>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableScrollWrapper>
          </div>

          {filteredAccounts.length > PAGE_SIZE && (
            <div className="billing-pagination">
              <div className="pagination-left">
                <span className="page-info">
                  {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredAccounts.length)} of{' '}
                  {filteredAccounts.length}
                </span>
              </div>
              <div className="page-btns">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  title="Previous page"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="page-num-display">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  title="Next page"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {showLockModal && (
        <div className="modal-overlay" onClick={handleCloseLockModal}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 480 }}>
            <div className="modal-header">
              <h2>Lock Account / Device</h2>
              <button type="button" className="btn-icon" onClick={handleCloseLockModal} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleSubmitLock} className="modal-body" noValidate>
              <div className="sec-alert-banner is-warning" style={{ marginBottom: 16, minHeight: 54, alignItems: 'center' }}>
                <div className="sec-alert-banner-left">
                  <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                  <span>
                    {lockTargetType === 'device'
                      ? lockDurationPreset === 'indefinite'
                        ? 'This device is signed out immediately and blocked from signing in until manually unlocked.'
                        : resolvedDurationMinutes !== null && !Number.isNaN(resolvedDurationMinutes)
                          ? `This device is signed out immediately. Auto-unlocks in ${formatLockDuration(resolvedDurationMinutes)} (${new Date(Date.now() + resolvedDurationMinutes * 60000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}).`
                          : 'This device is signed out immediately. Auto-unlocks after the set duration.'
                      : lockDurationPreset === 'indefinite'
                        ? 'Signed out immediately from all devices. Remains locked until manually unlocked.'
                        : resolvedDurationMinutes !== null && !Number.isNaN(resolvedDurationMinutes)
                          ? `Signed out immediately from all devices. Auto-unlocks in ${formatLockDuration(resolvedDurationMinutes)} (${new Date(Date.now() + resolvedDurationMinutes * 60000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}).`
                          : 'Signed out immediately from all devices. Auto-unlocks after the set duration.'}
                  </span>
                </div>
              </div>

              <div className="form-group">
                <label>Lock Target</label>
                <div className="sec-timer-chips">
                  <button
                    type="button"
                    className={`sec-timer-chip${lockTargetType === 'user' ? ' is-active' : ''}`}
                    onClick={() => {
                      setLockTargetType('user');
                      setLockSubmitted(false);
                    }}
                  >
                    User Account
                  </button>
                  <button
                    type="button"
                    className={`sec-timer-chip${lockTargetType === 'device' ? ' is-active' : ''}`}
                    onClick={() => {
                      setLockTargetType('device');
                      setLockSubmitted(false);
                    }}
                  >
                    Device
                  </button>
                </div>
              </div>

              {lockTargetType === 'user' ? (
                <div className="form-group">
                  <label>User *</label>
                  <select
                    className={`input-full${lockSubmitted && !selectedLockUserId ? ' input-error' : ''}`}
                    value={selectedLockUserId}
                    disabled={loadingLockable}
                    onChange={(e) => setSelectedLockUserId(e.target.value)}
                  >
                    <option value="">
                      {loadingLockable ? 'Loading users...' : 'Select a user to lock'}
                    </option>
                    {lockableUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName}
                        {u.roles.length > 0 ? ` (${u.roles.join(', ')})` : ''}
                      </option>
                    ))}
                  </select>
                  {lockSubmitted && !selectedLockUserId && (
                    <span className="field-error-text">Please select a user to lock</span>
                  )}
                </div>
              ) : (
                <div className="form-group">
                  <label>Device *</label>
                  <select
                    className={`input-full${lockSubmitted && !selectedLockDeviceId ? ' input-error' : ''}`}
                    value={selectedLockDeviceId}
                    disabled={loadingDevices}
                    onChange={(e) => setSelectedLockDeviceId(e.target.value)}
                  >
                    <option value="">
                      {loadingDevices ? 'Loading devices...' : 'Select a device to lock'}
                    </option>
                    {lockableDevices.map((d) => {
                      const devId = d.id as string;
                      const devName = (d.deviceName as string) || 'Unknown Device';
                      const u = d.user as SecurityUserRef | undefined;
                      const owner = u?.fullName || u?.email || 'Unknown User';
                      return (
                        <option key={devId} value={devId}>
                          {devName} — {owner}
                        </option>
                      );
                    })}
                  </select>
                  {lockSubmitted && !selectedLockDeviceId && (
                    <span className="field-error-text">Please select a device to lock</span>
                  )}
                </div>
              )}

              <div className="form-group">
                <label>Lock Timer</label>
                <div className="sec-timer-chips">
                  {(
                    [
                      { key: '15', label: '15 min' },
                      { key: '30', label: '30 min' },
                      { key: '60', label: '1 hour' },
                      { key: '1440', label: '24 hours' },
                      { key: 'custom', label: 'Custom' },
                      { key: 'indefinite', label: 'Indefinite' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      className={`sec-timer-chip${lockDurationPreset === opt.key ? ' is-active' : ''}`}
                      onClick={() => setLockDurationPreset(opt.key)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {lockDurationPreset === 'custom' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                    <input
                      type="number"
                      min={1}
                      max={43200}
                      className={`input-full${lockSubmitted && Number.isNaN(resolvedDurationMinutes) ? ' input-error' : ''}`}
                      value={customLockMins}
                      onChange={(e) => setCustomLockMins(e.target.value)}
                      placeholder="Minutes"
                      style={{ width: 110, flexShrink: 0 }}
                    />
                    <span className="sec-hint-text" style={{ whiteSpace: 'nowrap', margin: 0 }}>
                      min
                      {resolvedDurationMinutes !== null && !Number.isNaN(resolvedDurationMinutes)
                        ? ` = ${formatLockDuration(resolvedDurationMinutes)}`
                        : ''}
                      {' · max 30d'}
                    </span>
                  </div>
                )}
                {lockSubmitted && lockDurationPreset === 'custom' && Number.isNaN(resolvedDurationMinutes) && (
                  <span className="field-error-text">Enter a valid duration between 1 and 43,200 minutes</span>
                )}
              </div>

              <div className="form-group">
                <label>Reason</label>
                <input
                  type="text"
                  className="input-full"
                  value={lockReason}
                  onChange={(e) => setLockReason(e.target.value)}
                  placeholder="e.g. Suspicious activity, employee offboarding"
                  maxLength={255}
                />
                <span className="sec-hint-text">
                  Shown in Locked Accounts and the Authentication Audit Log.
                </span>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn" onClick={handleCloseLockModal}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-danger" disabled={locking}>
                  {locking
                    ? 'Locking...'
                    : lockTargetType === 'device'
                      ? 'Lock Device'
                      : 'Lock Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
