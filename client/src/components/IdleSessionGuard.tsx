import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Clock, LogOut } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAppDispatch, useAppSelector } from '../store';
import { clearAuth } from '../store/slices/authSlice';
import { authApi, useGetMeQuery, useLogoutMutation } from '../store/api/authApi';
import './IdleSessionGuard.css';

const LAST_ACTIVITY_KEY = 'pms-idle-last-activity';
const IDLE_LOGOUT_KEY = 'pms-idle-logout-at';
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
  const { isAuthenticated, accessToken } = useAppSelector((s) => s.auth);
  const active = isAuthenticated && Boolean(accessToken);

  const { data: meData } = useGetMeQuery(undefined, { skip: !active });
  const [logout] = useLogoutMutation();

  const rawTimeout = Number(meData?.data?.sessionTimeoutMins);
  const timeoutMins = Number.isFinite(rawTimeout) && rawTimeout >= 1 ? rawTimeout : 480;
  const timeoutMs = timeoutMins * 60 * 1000;
  // Warn 60s before logout (or 15s–25% for very short timeouts like 1 min)
  const warningLeadMs = Math.min(60_000, Math.max(15_000, Math.floor(timeoutMs * 0.25)));

  const [warningOpen, setWarningOpen] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(60);

  const lastActivityRef = useRef<number>(Date.now());
  const lastStorageWriteRef = useRef<number>(0);
  const warningOpenRef = useRef<boolean>(false);
  const loggingOutRef = useRef<boolean>(false);

  useEffect(() => {
    warningOpenRef.current = warningOpen;
  }, [warningOpen]);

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

  const performLogout = useCallback(
    async (reason: 'timeout' | 'manual' | 'sibling') => {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      setWarningOpen(false);

      if (reason === 'timeout') {
        try {
          localStorage.setItem(IDLE_LOGOUT_KEY, String(Date.now()));
        } catch {
          // Ignore storage errors
        }
      }

      if (reason !== 'sibling') {
        try {
          await logout({ allDevices: false }).unwrap();
        } catch {
          // Clear client auth even if API logout fails
        }
      }

      dispatch(clearAuth());
      dispatch(authApi.util.resetApiState());

      if (reason === 'manual') {
        toast.success('Signed out successfully');
      } else {
        toast.error('You have been signed out due to inactivity.', {
          id: 'idle-session-timeout',
          duration: 6000,
        });
      }

      navigate('/login', { replace: true });
    },
    [dispatch, logout, navigate],
  );

  // Reset activity state whenever authentication session starts or ends
  useEffect(() => {
    if (!active) {
      loggingOutRef.current = false;
      setWarningOpen(false);
      return;
    }
    loggingOutRef.current = false;
    setWarningOpen(false);
    recordActivity(true);
  }, [active, recordActivity]);

  // Listen to user activity and cross-tab storage synchronization
  useEffect(() => {
    if (!active) return;

    const handleUserActivity = () => {
      // Once the warning modal is visible, require explicit "Stay Signed In" click
      // so an accidental mouse bump doesn't silently dismiss it.
      if (warningOpenRef.current) return;
      recordActivity(false);
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === LAST_ACTIVITY_KEY && e.newValue) {
        const ts = Number(e.newValue);
        if (Number.isFinite(ts) && ts > lastActivityRef.current) {
          lastActivityRef.current = ts;
          if (warningOpenRef.current) {
            setWarningOpen(false);
          }
        }
      } else if (e.key === IDLE_LOGOUT_KEY && e.newValue) {
        void performLogout('sibling');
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
  }, [active, performLogout, recordActivity]);

  // 1-second timer checking inactivity against live sessionTimeoutMins
  useEffect(() => {
    if (!active) return;

    const tick = () => {
      if (loggingOutRef.current) return;
      const elapsed = Date.now() - lastActivityRef.current;
      const remainingMs = timeoutMs - elapsed;

      if (remainingMs <= 0) {
        void performLogout('timeout');
        return;
      }

      if (remainingMs <= warningLeadMs) {
        setRemainingSeconds(Math.max(1, Math.ceil(remainingMs / 1000)));
        if (!warningOpenRef.current) {
          setWarningOpen(true);
        }
      } else if (warningOpenRef.current) {
        setWarningOpen(false);
      }
    };

    const intervalId = window.setInterval(tick, 1000);
    return () => window.clearInterval(intervalId);
  }, [active, timeoutMs, warningLeadMs, performLogout]);

  const handleStaySignedIn = () => {
    recordActivity(true);
    setWarningOpen(false);
  };

  if (!active || !warningOpen) return null;

  return (
    <div className="modal-overlay idle-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="idle-modal-title">
      <div className="modal-card idle-modal-card">
        <div className="idle-modal-body">
          <div className="idle-modal-icon" aria-hidden="true">
            <Clock size={22} />
          </div>
          <h2 id="idle-modal-title" className="idle-modal-title">
            Session Expiring Soon
          </h2>
          <p className="idle-modal-desc">
            You have been inactive for a while. For your security, you will be automatically signed out in:
          </p>
          <div className="idle-modal-countdown" aria-live="polite">
            {formatCountdown(remainingSeconds)}
          </div>
          <div className="idle-modal-actions">
            <button
              type="button"
              className="btn idle-logout-btn"
              onClick={() => void performLogout('manual')}
            >
              <LogOut size={14} />
              <span>Log Out Now</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleStaySignedIn}
              autoFocus
            >
              Stay Signed In
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
