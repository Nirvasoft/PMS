import { useState } from 'react';
import { Smartphone, AlertTriangle, Loader2, CheckCircle, ShieldCheck, Check, Copy, Download, ArrowRight, ArrowLeft, RefreshCw, Key } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSetupMfaMutation, useEnableMfaMutation, useDisableMfaMutation, useRegenerateMfaBackupCodesMutation, useGetMeQuery } from '../../../store/api/authApi';
import { extractError, downloadFile } from '../securityHelpers';

/* ─── Tab 2: MFA Setup & Backup Codes ────────────────────────── */

export default function MfaSetupSection() {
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

