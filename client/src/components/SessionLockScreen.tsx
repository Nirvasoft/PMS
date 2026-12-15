import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Eye, EyeOff, Loader2, AlertTriangle } from 'lucide-react';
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
import './SessionLockScreen.css';

const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';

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
  const authUser = useAppSelector((s) => s.auth.user);
  const { data: statusData } = useGetSessionStatusQuery(undefined, { refetchOnMountOrArgChange: true });
  const [unlockSession, { isLoading: unlocking }] = useUnlockSessionMutation();
  const [logout, { isLoading: signingOut }] = useLogoutMutation();

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const status = statusData?.data;
  const fullName = status?.fullName || authUser?.email || 'User';
  const email = status?.email || authUser?.email || '';
  const companyCode = status?.companyCode || authUser?.companyCode || '';
  const timeoutMins = status?.sessionTimeoutMins ?? fallbackTimeoutMins;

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
    <div className="lock-screen-overlay" role="dialog" aria-modal="true" aria-labelledby="lock-screen-title">
      <div className="lock-screen-card">
        <div className="lock-screen-icon" aria-hidden="true">
          <Lock size={24} strokeWidth={2} />
        </div>

        <h1 id="lock-screen-title" className="lock-screen-title">Locked</h1>
        <p className="lock-screen-desc">
          PMS locked after {formatIdleDuration(timeoutMins)} without use. Sign in to carry on where you left off.
        </p>

        <div className="lock-screen-user">
          <span className="lock-screen-user-name">{fullName}</span>
          <span className="lock-screen-user-meta">
            {email}
            {companyCode ? ` · ${companyCode}` : ''}
          </span>
        </div>

        <form onSubmit={handleUnlock} className="lock-screen-form" noValidate>
          {error && (
            <div className="lock-screen-error" role="alert">
              <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          <label htmlFor="lock-screen-password" className="lock-screen-label">Password</label>
          <div className="lock-screen-input-wrap">
            <input
              id="lock-screen-password"
              type={showPassword ? 'text' : 'password'}
              className={`lock-screen-input${submitted && !password ? ' is-invalid' : ''}`}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setError('');
              }}
              autoComplete="current-password"
              autoFocus
            />
            <button
              type="button"
              className="lock-screen-eye"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              tabIndex={-1}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          {submitted && !password && (
            <span className="lock-screen-field-error">Password is required</span>
          )}

          <button type="submit" className="lock-screen-submit" disabled={unlocking || signingOut}>
            {unlocking ? (
              <>
                <Loader2 size={17} className="spin" /> Signing In...
              </>
            ) : (
              'Sign In'
            )}
          </button>
        </form>

        <button
          type="button"
          className="lock-screen-signout"
          onClick={() => void handleSignOut()}
          disabled={signingOut || unlocking}
        >
          {signingOut ? 'Signing Out...' : 'Sign Out'}
        </button>

        <div className="lock-screen-footer">PMS Enterprise{APP_VERSION ? ` ${APP_VERSION}` : ''}</div>
      </div>
    </div>
  );
}
