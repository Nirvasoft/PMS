import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAppSelector, useAppDispatch } from '../store';
import { clearAuth } from '../store/slices/authSlice';
import { notificationsApi } from '../store/api/notificationsApi';
import { authApi } from '../store/api/authApi';
import { getDeviceFingerprint } from '../utils/deviceFingerprint';
import { showIncomingNotificationToast } from '../components/notifications/notificationAlert';
import toast from 'react-hot-toast';
import { triggerNotificationHaptic } from '../utils/haptics';

type AuthTag =
  | 'Devices'
  | 'AuditLogs'
  | 'IpPolicies'
  | 'PasswordPolicy'
  | 'Me'
  | 'SsoConfigs'
  | 'SecurityAlerts'
  | 'LockedAccounts'
  | 'MfaUsers';

const VALID_AUTH_TAGS = new Set<AuthTag>([
  'Devices',
  'AuditLogs',
  'IpPolicies',
  'PasswordPolicy',
  'Me',
  'SsoConfigs',
  'SecurityAlerts',
  'LockedAccounts',
  'MfaUsers',
]);

let socketInstance: Socket | null = null;

export function useRealtimeNotifications() {
  const { accessToken } = useAppSelector((s) => s.auth);
  const dispatch = useAppDispatch();
  const tokenRef = useRef<string | null>(accessToken);
  tokenRef.current = accessToken;

  useEffect(() => {
    if (!accessToken) {
      if (socketInstance) {
        socketInstance.disconnect();
        socketInstance = null;
      }
      return;
    }

    // Reuse existing live socket when accessToken rotates (refresh) — just update auth payload
    if (socketInstance) {
      socketInstance.auth = {
        token: accessToken,
        deviceFingerprint: getDeviceFingerprint(),
      };
      if (!socketInstance.connected) {
        socketInstance.connect();
      }
      return;
    }

    // Connect to same-origin root namespace so Vite dev proxy and production /socket.io route both work seamlessly
    const sock = io({
      auth: {
        token: accessToken,
        deviceFingerprint: getDeviceFingerprint(),
      },
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    socketInstance = sock;

    sock.on('connect', () => {
      console.info('[WS] Connected');
    });

    sock.on('notification', (payload: { id: string; title: string; body?: string; icon?: string; actionUrl?: string | null }) => {
      dispatch(notificationsApi.util.invalidateTags(['InAppNotifications']));
      showIncomingNotificationToast(payload);
      // Vibrate the phone when a notification arrives while the app is open on screen
      triggerNotificationHaptic();
    });

    sock.on('devices:updated', () => {
      dispatch(authApi.util.invalidateTags(['Devices', 'AuditLogs']));
    });

    sock.on('security:updated', (payload?: { tags?: string[] }) => {
      const validTags = (payload?.tags || []).filter((t): t is AuthTag =>
        VALID_AUTH_TAGS.has(t as AuthTag),
      );
      if (validTags.length > 0) {
        dispatch(authApi.util.invalidateTags(validTags));
        if (validTags.includes('SecurityAlerts')) {
          dispatch(notificationsApi.util.invalidateTags(['Preferences']));
        }
      } else {
        dispatch(
          authApi.util.invalidateTags([
            'Devices',
            'AuditLogs',
            'IpPolicies',
            'PasswordPolicy',
            'LockedAccounts',
            'SecurityAlerts',
            'MfaUsers',
            'Me',
          ]),
        );
        dispatch(notificationsApi.util.invalidateTags(['Preferences']));
      }
    });

    sock.on('auth:force-logout', (payload?: { code?: string; message?: string }) => {
      const msg = payload?.message || 'Your session has been terminated.';
      toast.error(msg, { id: 'security-force-logout', duration: 6000 });
      void fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).catch(() => {});
      sock.disconnect();
      socketInstance = null;
      dispatch(clearAuth());
      dispatch(authApi.util.resetApiState());
    });

    sock.on('disconnect', () => {
      console.info('[WS] Disconnected');
    });

    sock.on('connect_error', (err) => {
      if (err.message === 'IP_BLOCKED') {
        toast.error('Access from your IP address is not allowed', {
          id: 'security-force-logout',
          duration: 6000,
        });
        sock.disconnect();
        socketInstance = null;
        dispatch(clearAuth());
        dispatch(authApi.util.resetApiState());
        return;
      }
      // If token expired while reconnecting, keep latest token ready
      if (tokenRef.current) {
        sock.auth = {
          token: tokenRef.current,
          deviceFingerprint: getDeviceFingerprint(),
        };
      }
      console.warn('[WS] Connection error:', err.message);
    });

    return () => {
      // Only disconnect on unmount if token was cleared; avoid churn across token refresh renders
      if (!tokenRef.current && socketInstance === sock) {
        sock.disconnect();
        socketInstance = null;
      }
    };
  }, [accessToken, dispatch]);

  // Clean disconnect on full DashboardLayout unmount
  useEffect(() => {
    return () => {
      if (socketInstance) {
        socketInstance.disconnect();
        socketInstance = null;
      }
    };
  }, []);
}
