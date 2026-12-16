import { useMemo, useState } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { useGetResetPasswordPolicyQuery, useResetPasswordMutation } from '../../store/api/authApi';
import { Lock, ArrowLeft, Loader2, Eye, EyeOff, AlertTriangle, CheckCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import AuthLayout from '../../components/AuthLayout';
import PasswordStrengthMeter from '../../components/PasswordStrengthMeter';

const DEFAULT_RESET_REQS = {
  minLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumber: true,
  requireSpecial: true,
  historyCount: 5,
};

export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';
  const { data: policyRes, isLoading: policyLoading } = useGetResetPasswordPolicyQuery(token, {
    skip: !token,
  });
  const [resetPassword, { isLoading }] = useResetPasswordMutation();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const tokenInvalid = Boolean(token && !policyLoading && policyRes?.data && !policyRes.data.valid);
  const reqs = policyRes?.data?.requirements ?? DEFAULT_RESET_REQS;

  const policyErrors = useMemo(() => {
    const errs: string[] = [];
    if (newPassword.length < reqs.minLength) {
      errs.push(`Password must be at least ${reqs.minLength} characters`);
    }
    if (reqs.requireUppercase && !/[A-Z]/.test(newPassword)) {
      errs.push('Password must contain at least one uppercase letter');
    }
    if (reqs.requireLowercase && !/[a-z]/.test(newPassword)) {
      errs.push('Password must contain at least one lowercase letter');
    }
    if (reqs.requireNumber && !/[0-9]/.test(newPassword)) {
      errs.push('Password must contain at least one number');
    }
    if (reqs.requireSpecial && !/[^A-Za-z0-9]/.test(newPassword)) {
      errs.push('Password must contain at least one special character');
    }
    return errs;
  }, [newPassword, reqs]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (policyErrors.length > 0) {
      setError(policyErrors[0]);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    try {
      await resetPassword({ token, newPassword, confirmPassword }).unwrap();
      setSuccess(true);
      toast.success('Password reset successfully!');
      setTimeout(() => navigate('/login'), 3000);
    } catch (err: unknown) {
      const eObj = err as { data?: { errors?: Array<{ message: string }>; message?: string } };
      const msg = eObj?.data?.errors?.[0]?.message || eObj?.data?.message;
      setError(msg || 'Failed to reset password');
    }
  };

  if (!token || tokenInvalid) {
    return (
      <AuthLayout title="Reset Password" subtitle="Unable to verify your reset link">
        <div className="alert alert-error">
          <AlertTriangle size={18} /> Invalid or expired reset link. Please request a new password reset.
        </div>
        <div className="auth-links">
          <Link to="/forgot-password" className="link-subtle">Request New Link</Link>
          <span style={{ margin: '0 8px', opacity: 0.4 }}>·</span>
          <Link to="/login" className="link-subtle"><ArrowLeft size={14} /> Back to Sign In</Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Set New Password" subtitle="Choose a strong password for your account">
      {error && <div className="alert alert-error"><AlertTriangle size={18} /> {error}</div>}

      {success ? (
        <div className="success-state">
          <CheckCircle size={48} className="text-success" />
          <p>Your password has been reset. Redirecting to login...</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="auth-form" noValidate>
          <div className="form-group">
            <label htmlFor="newPassword">New Password</label>
            <div className="input-with-icon">
              <Lock size={18} className="input-icon" />
              <input
                id="newPassword"
                type={showPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => { setNewPassword(e.target.value); setError(''); }}
                placeholder={`At least ${reqs.minLength} characters`}
                required
              />
              <button
                type="button"
                className="input-action"
                onClick={() => setShowPassword(!showPassword)}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <PasswordStrengthMeter password={newPassword} policy={reqs} />
          </div>
          <div className="form-group">
            <label htmlFor="confirmPassword">Confirm Password</label>
            <div className="input-with-icon">
              <Lock size={18} className="input-icon" />
              <input
                id="confirmPassword"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => { setConfirmPassword(e.target.value); setError(''); }}
                placeholder="Confirm new password"
                required
              />
            </div>
          </div>
          <button type="submit" className="btn btn-primary btn-block" disabled={isLoading || policyLoading}>
            {isLoading ? <><Loader2 size={18} className="spin" /> Resetting...</> : 'Reset Password'}
          </button>
        </form>
      )}

      <div className="auth-links">
        <Link to="/login" className="link-subtle"><ArrowLeft size={14} /> Back to Sign In</Link>
      </div>
    </AuthLayout>
  );
}
