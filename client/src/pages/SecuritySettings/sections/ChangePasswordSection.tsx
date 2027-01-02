import { useState, useMemo } from 'react';
import { AlertTriangle, Loader2, Eye, EyeOff, Check, Circle } from 'lucide-react';
import toast from 'react-hot-toast';
import { useChangePasswordMutation, useGetPasswordRequirementsQuery } from '../../../store/api/authApi';
import PasswordStrengthMeter from '../../../components/PasswordStrengthMeter';
import { extractError } from '../securityHelpers';

/* ─── Tab 1: Change Password ─────────────────────────────────── */

export default function ChangePasswordSection() {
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

