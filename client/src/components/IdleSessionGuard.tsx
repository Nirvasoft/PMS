import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, LogOut } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAppDispatch, useAppSelector } from '../store';
import { setSessionLocked } from '../store/slices/authSlice';
import { useGetMeQuery, useLockSessionMutation, useLogoutMutation } from '../store/api/authApi';
import {
  SESSION_LOCK_EVENT_KEY,
  broadcastSessionLock,
  releaseSessionLockGate,
} from '../utils/sessionLockGate';
import SessionLockScreen from './SessionLockScreen';
import { isPortalOnlyUser } from './RouteGuards';
import './IdleSessionGuard.css';

const LAST_ACTIVITY_KEY = 'pms-idle-last-activity';
const ACTIVITY_EVENTS: (keyof WindowEventMap)[] = [
  'mousemove',
  'mousedown',
  'keydown',
  'scroll',
  'touchstart',
  'pointerdown',
  'click',
];

function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export default function IdleSessionGuard() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { isAuthenticated, accessToken, sessionLocked, user } = useAppSelector((s) => s.auth);
  const isPortalUser = Boolean(user && isPortalOnlyUser(user.roles ?? [], user.permissions ?? []));
  const active = isAuthenticated && Boolean(accessToken) && !isPortalUser;

  // Ensure portal-only users are never stuck behind a client-side session lock
  useEffect(() => {
    if (isPortalUser && sessionLocked) {
      dispatch(setSessionLocked(false));
      releaseSessionLockGate();
    }
  }, [isPortalUser, sessionLocked, dispatch]);

  const { data: meData } = useGetMeQuery(undefined, { skip: !active });
  const [logout] = useLogoutMutation();
  const [lockSessionApi] = useLockSessionMutation();

  const rawTimeout = Number(meData?.data?.sessionTimeoutMins);
  const timeoutMins = Number.isFinite(rawTimeout) && rawTimeout >= 1 ? rawTimeout : 480;
  const timeoutMs = timeoutMins * 60 * 1000;
  // Warn 60s before locking (or 15s–25% for very short timeouts like 1 min)
  const warningLeadMs = Math.min(60_000, Math.max(15_000, Math.floor(timeoutMs * 0.25)));

  const [warningOpen, setWarningOpen] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(60);

  const lastActivityRef = useRef<number>(Date.now());
  const lastStorageWriteRef = useRef<number>(0);
  const warningOpenRef = useRef<boolean>(false);
  const lockingRef = useRef<boolean>(false);
  const sessionLockedRef = useRef<boolean>(sessionLocked);

  useEffect(() => {
    warningOpenRef.current = warningOpen;
  }, [warningOpen]);

  useEffect(() => {
    sessionLockedRef.current = sessionLocked;
  }, [sessionLocked]);

  const recordActivity = useCallback((forceWrite = false) => {
    const now = Date.now();
    lastActivityRef.current = now;
    if (forceWrite || now - lastStorageWriteRef.current >= 2000) {
      lastStorageWriteRef.current = now;
      try {
        localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
      } catch {
        // Ignore storage quota / private mode errors
      }
    }
  }, []);

  // Release any held API requests once the session is unlocked or ended
  useEffect(() => {
    if (!active || !sessionLocked) {
      releaseSessionLockGate();
      lockingRef.current = false;
    }
    if (active && !sessionLocked) {
      recordActivity(true);
    }
  }, [active, sessionLocked, recordActivity]);

  const performLock = useCallback(async () => {
    if (lockingRef.current || sessionLockedRef.current) return;
    lockingRef.current = true;
    setWarningOpen(false);
    dispatch(setSessionLocked(true));
    broadcastSessionLock(true);
    try {
      await lockSessionApi().unwrap();
    } catch {
      // Lock screen stays visible client-side even if the server call fails
    }
  }, [dispatch, lockSessionApi]);

  const performManualLogout = useCallback(async () => {
    setWarningOpen(false);
    try {
      await logout({ allDevices: false }).unwrap();
    } catch {
      // logout mutation clears client auth regardless
    }
    toast.success('Signed out successfully');
    navigate('/login', { replace: true });
  }, [logout, navigate]);

  // Reset state whenever an authenticated session starts or ends
  useEffect(() => {
    setWarningOpen(false);
    if (active) recordActivity(true);
  }, [active, recordActivity]);

  // User activity + cross-tab synchronization
  useEffect(() => {
    if (!active) return;

    const handleUserActivity = () => {
      // Ignore activity while locked or while the warning requires an explicit choice
      if (warningOpenRef.current || sessionLockedRef.current) return;
      recordActivity(false);
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === LAST_ACTIVITY_KEY && e.newValue) {
        const ts = Number(e.newValue);
        if (Number.isFinite(ts) && ts > lastActivityRef.current) {
          lastActivityRef.current = ts;
          if (warningOpenRef.current) setWarningOpen(false);
        }
      } else if (e.key === SESSION_LOCK_EVENT_KEY && e.newValue) {
        try {
          const evt = JSON.parse(e.newValue) as { locked?: boolean };
          if (evt.locked) {
            setWarningOpen(false);
            dispatch(setSessionLocked(true));
          } else {
            dispatch(setSessionLocked(false));
          }
        } catch {
          // Ignore malformed payloads
        }
      }
    };

    ACTIVITY_EVENTS.forEach((evt) => {
      window.addEventListener(evt, handleUserActivity, { passive: true });
    });
    window.addEventListener('storage', handleStorage);

    return () => {
      ACTIVITY_EVENTS.forEach((evt) => {
        window.removeEventListener(evt, handleUserActivity);
      });
      window.removeEventListener('storage', handleStorage);
    };
  }, [active, dispatch, recordActivity]);

  // 1-second inactivity timer (paused while locked)
  useEffect(() => {
    if (!active || sessionLocked) return;

    const tick = () => {
      if (lockingRef.current || sessionLockedRef.current) return;
      const elapsed = Date.now() - lastActivityRef.current;
      const remainingMs = timeoutMs - elapsed;

      if (remainingMs <= 0) {
        void performLock();
        return;
      }

      if (remainingMs <= warningLeadMs) {
        setRemainingSeconds(Math.max(1, Math.ceil(remainingMs / 1000)));
        if (!warningOpenRef.current) setWarningOpen(true);
      } else if (warningOpenRef.current) {
        setWarningOpen(false);
      }
    };

    const intervalId = window.setInterval(tick, 1000);
    return () => window.clearInterval(intervalId);
  }, [active, sessionLocked, timeoutMs, warningLeadMs, performLock]);

  const handleStaySignedIn = () => {
    recordActivity(true);
    setWarningOpen(false);
  };

  if (!active) return null;

  if (sessionLocked) {
    return <SessionLockScreen fallbackTimeoutMins={timeoutMins} />;
  }

  if (!warningOpen) return null;

  return (
    <div className="modal-overlay idle-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="idle-modal-title">
      <div className="modal-card idle-modal-card">
        <div className="idle-modal-body">
          <div className="idle-modal-icon" aria-hidden="true">
            <Clock size={22} />
          </div>
          <h2 id="idle-modal-title" className="idle-modal-title">
            Session Locking Soon
          </h2>
          <p className="idle-modal-desc">
            You have been inactive for a while. For your security, this session will be locked in:
          </p>
          <div className="idle-modal-countdown" aria-live="polite">
            {formatCountdown(remainingSeconds)}
          </div>
          <div className="idle-modal-actions">
            <button type="button" className="btn idle-logout-btn" onClick={() => void performManualLogout()}>
              <LogOut size={14} />
              <span>Log Out Now</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={handleStaySignedIn} autoFocus>
              Stay Signed In
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
