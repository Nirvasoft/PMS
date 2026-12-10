import { useEffect, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAppSelector, useAppDispatch } from '../store';
import { clearAuth } from '../store/slices/authSlice';
import { notificationsApi } from '../store/api/notificationsApi';
import { authApi } from '../store/api/authApi';
import toast from 'react-hot-toast';

let socketInstance: Socket | null = null;

export function useRealtimeNotifications() {
  const { accessToken } = useAppSelector((s) => s.auth);
  const dispatch = useAppDispatch();
  const connectedRef = useRef(false);

  useEffect(() => {
    if (!accessToken || connectedRef.current) return;

    // Connect to same-origin root namespace so Vite dev proxy and production /socket.io route both work seamlessly
    socketInstance = io({
      auth: { token: accessToken },
      path: '/socket.io',
      transports: ['websocket', 'polling'],
    });

    socketInstance.on('connect', () => {
      console.info('[WS] Connected');
      connectedRef.current = true;
    });

    socketInstance.on('notification', (payload: { id: string; title: string; body: string; icon?: string }) => {
      // Invalidate in-app notifications cache to trigger refetch
      dispatch(notificationsApi.util.invalidateTags(['InAppNotifications']));
      // Show toast
      toast(payload.title, { icon: payload.icon === 'warning' ? '⚠️' : '🔔', duration: 5000 });
    });

    socketInstance.on('devices:updated', () => {
      dispatch(authApi.util.invalidateTags(['Devices', 'AuditLogs']));
    });

    socketInstance.on('auth:force-logout', (payload?: { code?: string; message?: string }) => {
      const msg = payload?.message || 'Access from your IP address has been blocked.';
      toast.error(msg, { id: 'ip-blocked-logout', duration: 6000 });
      // Best-effort clear of httpOnly refresh cookie before clearing local auth state
      void fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }).catch(() => {});
      dispatch(clearAuth());
      dispatch(authApi.util.resetApiState());
    });

    socketInstance.on('disconnect', () => {
      console.info('[WS] Disconnected');
      connectedRef.current = false;
    });

    socketInstance.on('connect_error', (err) => {
      if (err.message === 'IP_BLOCKED') {
        toast.error('Access from your IP address is not allowed', { id: 'ip-blocked-logout', duration: 6000 });
        dispatch(clearAuth());
        dispatch(authApi.util.resetApiState());
        return;
      }
      console.warn('[WS] Connection error:', err.message);
    });

    return () => {
      socketInstance?.disconnect();
      socketInstance = null;
      connectedRef.current = false;
    };
  }, [accessToken, dispatch]);
}
