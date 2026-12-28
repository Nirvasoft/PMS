import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Building2, Mail, Lock, Eye, EyeOff, Loader2, AlertTriangle, User } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAppDispatch, useAppSelector } from '../store';
import { clearAuth, setSessionLocked } from '../store/slices/authSlice';
import {
  authApi,
  useGetSessionStatusQuery,
  useLogoutMutation,
  useUnlockSessionMutation,
} from '../store/api/authApi';
import { broadcastSessionLock } from '../utils/sessionLockGate';
import { isPortalOnlyUser } from './RouteGuards';
import AuthLayout from './AuthLayout';
import './SessionLockScreen.css';

function formatIdleDuration(mins: number): string {
  if (mins >= 60 && mins % 60 === 0) {
    const hrs = mins / 60;
    return `${hrs} hour${hrs === 1 ? '' : 's'}`;
  }
  return `${mins} minute${mins === 1 ? '' : 's'}`;
}

export default function SessionLockScreen({ fallbackTimeoutMins }: { fallbackTimeoutMins: number }) {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const authUser = useAppSelector((s) => s.auth.user);
  const { data: statusData } = useGetSessionStatusQuery(undefined, { refetchOnMountOrArgChange: true });
  const [unlockSession, { isLoading: unlocking }] = useUnlockSessionMutation();
  const [logout, { isLoading: signingOut }] = useLogoutMutation();

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const status = statusData?.data;
  const email = status?.email || authUser?.email || '';
  const companyCode = status?.companyCode || authUser?.companyCode || '';
  const timeoutMins = status?.sessionTimeoutMins ?? fallbackTimeoutMins;
  const isPortalContext =
    location.pathname.startsWith('/portal') ||
    isPortalOnlyUser(authUser?.roles ?? [], authUser?.permissions ?? []);
  const portalDisplayName =
    (status?.lastName || '').trim() ||
    (status?.firstName || '').trim() ||
    email;

  // Prevent the underlying page from scrolling while locked
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!password) return;
    setError('');
    try {
      await unlockSession({ password }).unwrap();
      setPassword('');
      setSubmitted(false);
      dispatch(setSessionLocked(false));
      broadcastSessionLock(false);
      toast.success('Welcome back');
    } catch (err: unknown) {
      const apiErr = err as { status?: number; data?: { errors?: Array<{ code?: string; message?: string }> } };
      const first = apiErr?.data?.errors?.[0];
      if (first?.code === 'SESSION_TERMINATED') {
        toast.error(first.message || 'Your session has ended. Please sign in again.', { duration: 6000 });
        dispatch(clearAuth());
        dispatch(authApi.util.resetApiState());
        navigate('/login', { replace: true });
        return;
      }
      setPassword('');
      setError(first?.message || 'Unable to unlock. Please try again.');
    }
  };

  const handleSignOut = async () => {
    try {
      await logout({ allDevices: false }).unwrap();
    } catch {
      // logout mutation clears client auth regardless
    }
    navigate('/login', { replace: true });
  };

  return (
    <div className="lock-screen-overlay" role="dialog" aria-modal="true" aria-label="Session locked">
      <AuthLayout
        title="Locked"
        subtitle={`${isPortalContext ? 'Tenant Portal' : 'PMS'} locked after ${formatIdleDuration(timeoutMins)} without use. Sign in to continue.`}
        disableBrandLink
      >
        {error && (
          <div className="alert alert-error" role="alert">
            <AlertTriangle size={18} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleUnlock} className="auth-form" noValidate>
          {isPortalContext && portalDisplayName && (
            <div className="form-group">
              <label htmlFor="lock-screen-name">Name</label>
              <div className="input-with-icon">
                <User size={18} className="input-icon" />
                <input
                  id="lock-screen-name"
                  type="text"
                  className="lock-screen-readonly-input"
                  value={portalDisplayName}
                  readOnly
                  disabled
                  tabIndex={-1}
                />
              </div>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="lock-screen-email">Email Address</label>
            <div className="input-with-icon">
              <Mail size={18} className="input-icon" />
              <input
                id="lock-screen-email"
                type="email"
                className="lock-screen-readonly-input"
                value={email}
                readOnly
                disabled
                tabIndex={-1}
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="lock-screen-password">Password</label>
            <div className="input-with-icon">
              <Lock size={18} className="input-icon" />
              <input
                id="lock-screen-password"
                type={showPassword ? 'text' : 'password'}
                className={submitted && !password ? 'input-error' : undefined}
                aria-invalid={submitted && !password}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError('');
                }}
                placeholder="Enter your password"
                autoComplete="current-password"
                autoFocus
              />
              <button
                type="button"
                className="input-action"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {submitted && !password && (
              <span className="field-error-text">Password is required</span>
            )}
          </div>

          {!isPortalContext && companyCode && (
            <div className="form-group">
              <label htmlFor="lock-screen-code">Code</label>
              <div className="input-with-icon">
                <Building2 size={18} className="input-icon" />
                <input
                  id="lock-screen-code"
                  type="text"
                  className="lock-screen-readonly-input"
                  value={companyCode}
                  readOnly
                  disabled
                  tabIndex={-1}
                  style={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}
                />
              </div>
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-block" disabled={unlocking || signingOut}>
            {unlocking ? (
              <>
                <Loader2 size={18} className="spin" /> Signing in...
              </>
            ) : (
              'Sign In'
            )}
          </button>
        </form>

        <div className="lock-screen-signout-wrap">
          <button
            type="button"
            className="lock-screen-signout"
            onClick={() => void handleSignOut()}
            disabled={signingOut || unlocking}
          >
            {signingOut ? 'Signing Out...' : 'Sign Out'}
          </button>
        </div>
      </AuthLayout>
    </div>
  );
}
