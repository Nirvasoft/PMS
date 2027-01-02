import { useEffect, useRef } from 'react';
import { useAppSelector, useAppDispatch } from '../store';
import { clearAuth } from '../store/slices/authSlice';
import { notificationsApi } from '../store/api/notificationsApi';
import { authApi } from '../store/api/authApi';
import { getDeviceFingerprint } from '../utils/deviceFingerprint';
import {
  acquireSharedSocket,
  updateSharedSocketToken,
  releaseSharedSocket,
  disconnectSharedSocket,
} from '../utils/socketManager';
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

export function useRealtimeNotifications() {
  const { accessToken } = useAppSelector((s) => s.auth);
  const dispatch = useAppDispatch();
  const isAuthenticated = Boolean(accessToken);
  const tokenRef = useRef<string | null>(accessToken);
  tokenRef.current = accessToken;

  // Keep shared socket auth in sync across token refreshes without reconnecting
  useEffect(() => {
    updateSharedSocketToken(accessToken);
  }, [accessToken]);

  useEffect(() => {
    if (!isAuthenticated || !tokenRef.current) {
      return;
    }

    const sock = acquireSharedSocket(tokenRef.current);

    const onConnect = () => {
      console.info('[WS] Connected');
    };

    const onNotification = (payload: { id: string; title: string; body?: string; icon?: string; actionUrl?: string | null }) => {
      dispatch(notificationsApi.util.invalidateTags(['InAppNotifications']));
      showIncomingNotificationToast(payload);
      triggerNotificationHaptic();
    };

    const onDevicesUpdated = () => {
      dispatch(authApi.util.invalidateTags(['Devices', 'AuditLogs']));
    };

    const onSecurityUpdated = (payload?: { tags?: string[] }) => {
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
    };

    const onForceLogout = (payload?: { code?: string; message?: string }) => {
      const msg = payload?.message || 'Your session has been terminated.';
      toast.error(msg, { id: 'security-force-logout', duration: 6000 });
      void fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).catch(() => {});
      disconnectSharedSocket();
      dispatch(clearAuth());
      dispatch(authApi.util.resetApiState());
    };

    const onDisconnect = () => {
      console.info('[WS] Disconnected');
    };

    const onConnectError = (err: Error) => {
      if (err.message === 'IP_BLOCKED') {
        toast.error('Access from your IP address is not allowed', {
          id: 'security-force-logout',
          duration: 6000,
        });
        disconnectSharedSocket();
        dispatch(clearAuth());
        dispatch(authApi.util.resetApiState());
        return;
      }
      if (tokenRef.current) {
        sock.auth = {
          token: tokenRef.current,
          deviceFingerprint: getDeviceFingerprint(),
        };
      }
      console.warn('[WS] Connection error:', err.message);
    };

    sock.on('connect', onConnect);
    sock.on('notification', onNotification);
    sock.on('devices:updated', onDevicesUpdated);
    sock.on('security:updated', onSecurityUpdated);
    sock.on('auth:force-logout', onForceLogout);
    sock.on('disconnect', onDisconnect);
    sock.on('connect_error', onConnectError);

    return () => {
      sock.off('connect', onConnect);
      sock.off('notification', onNotification);
      sock.off('devices:updated', onDevicesUpdated);
      sock.off('security:updated', onSecurityUpdated);
      sock.off('auth:force-logout', onForceLogout);
      sock.off('disconnect', onDisconnect);
      sock.off('connect_error', onConnectError);
      releaseSharedSocket();
    };
  }, [isAuthenticated, dispatch]);
}
