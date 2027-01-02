import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Bell, BellOff, BellRing } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useGetInAppNotificationsQuery,
  useMarkAsReadMutation,
  useMarkAllReadMutation,
} from '../../store/api/notificationsApi';
import {
  useGetPortalPushVapidKeyQuery,
  useSubscribePortalPushMutation,
} from '../../store/api/portalApi';
import {
  getExistingPushSubscription,
  isIosDevice,
  isPushSupported,
  isStandalonePwa,
  subscribeBrowserPush,
} from '../../utils/portalPush';
import { useAppSelector } from '../../store';
import { isPortalOnlyUser } from '../RouteGuards';
import {
  INCOMING_NOTIFICATION_EVENT,
  markNotificationAnnounced,
  resolveNotificationUrl,
  showIncomingNotificationToast,
  type IncomingNotificationPayload,
} from './notificationAlert';
import { syncAppBadge } from '../../utils/appBadge';

export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [isRinging, setIsRinging] = useState(false);
  const [freshIds, setFreshIds] = useState<Set<string>>(() => new Set());
  const dropdownRef = useRef<HTMLDivElement>(null);
  const ringTimerRef = useRef<number | null>(null);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAppSelector((s) => s.auth.user);
  const userId = user?.id;
  const isPortalContext =
    location.pathname.startsWith('/portal') ||
    isPortalOnlyUser(user?.roles ?? [], user?.permissions ?? []);
  const notificationsPath = isPortalContext ? '/portal/notifications' : '/notifications';

  const { data } = useGetInAppNotificationsQuery(
    { limit: '10' },
    { pollingInterval: 30000 }, // Poll every 30s for new notifications
  );

  const [markAsRead] = useMarkAsReadMutation();
  const [markAllRead] = useMarkAllReadMutation();
  const { data: vapidData } = useGetPortalPushVapidKeyQuery(undefined, { skip: !isPortalContext });
  const [subscribePush, { isLoading: enablingPhonePush }] = useSubscribePortalPushMutation();
  const [phonePushState, setPhonePushState] = useState<'checking' | 'enabled' | 'off' | 'denied' | 'unsupported'>('checking');

  const refreshPhonePushState = useCallback(async () => {
    if (!isPortalContext) return;
    if (!isPushSupported() || typeof window === 'undefined' || !window.isSecureContext) {
      setPhonePushState('unsupported');
      return;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
      setPhonePushState('denied');
      return;
    }
    const existing = await getExistingPushSubscription();
    setPhonePushState(existing && Notification.permission === 'granted' ? 'enabled' : 'off');
  }, [isPortalContext]);

  useEffect(() => {
    if (!isPortalContext || !open) return;
    void refreshPhonePushState();
  }, [isPortalContext, open, refreshPhonePushState]);

  useEffect(() => {
    if (!isPortalContext) return;
    const onUpdated = () => { void refreshPhonePushState(); };
    window.addEventListener('pms-portal-push-updated', onUpdated);
    return () => window.removeEventListener('pms-portal-push-updated', onUpdated);
  }, [isPortalContext, refreshPhonePushState]);

  const handleEnablePhonePush = async () => {
    if (!vapidData?.publicKey) {
      toast.error('Push notification server key is not ready yet.');
      return;
    }
    try {
      const sub = await subscribeBrowserPush(vapidData.publicKey);
      await subscribePush(sub).unwrap();
      setPhonePushState('enabled');
      window.dispatchEvent(new Event('pms-portal-push-updated'));
      toast.success('Phone notifications enabled on this device!');
    } catch (err: unknown) {
      const _errObj = (err ?? {}) as { message?: string; data?: { message?: string; error?: string; errors?: Array<{ message?: string }> } };
      await refreshPhonePushState();
      toast.error(_errObj.message || _errObj.data?.errors?.[0]?.message || 'Could not enable phone notifications on this device');
    }
  };

  const notifications = data?.data ?? [];
  const unreadCount = data?.meta?.unreadCount ?? 0;

  // Keep the installed app icon badge in sync with the unread count (clears at 0)
  useEffect(() => {
    if (!data) return;
    syncAppBadge(unreadCount);
  }, [data, unreadCount]);

  const triggerBellRing = useCallback(() => {
    setIsRinging(false);
    requestAnimationFrame(() => {
      setIsRinging(true);
    });
    if (ringTimerRef.current !== null) {
      window.clearTimeout(ringTimerRef.current);
    }
    ringTimerRef.current = window.setTimeout(() => {
      setIsRinging(false);
      ringTimerRef.current = null;
    }, 1500);
  }, []);

  // Reset tracking when signed-in user changes
  useEffect(() => {
    knownIdsRef.current = new Set();
    initializedRef.current = false;
    setFreshIds(new Set());
  }, [userId]);

  // Listen for real-time incoming notification events to ring the bell immediately
  useEffect(() => {
    const onIncoming = () => triggerBellRing();
    window.addEventListener(INCOMING_NOTIFICATION_EVENT, onIncoming);
    return () => {
      window.removeEventListener(INCOMING_NOTIFICATION_EVENT, onIncoming);
      if (ringTimerRef.current !== null) {
        window.clearTimeout(ringTimerRef.current);
      }
    };
  }, [triggerBellRing]);

  const openNotification = useCallback(
    async (item: IncomingNotificationPayload) => {
      try {
        await markAsRead(item.id);
      } catch { /* ignore */ }
      setFreshIds((prev) => {
        if (!prev.has(item.id)) return prev;
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      const target = resolveNotificationUrl(item.actionUrl, isPortalContext, notificationsPath);
      if (target) navigate(target);
      setOpen(false);
    },
    [markAsRead, navigate, isPortalContext, notificationsPath],
  );

  // Detect newly arrived unread notifications from polling (or post-WS refetch)
  useEffect(() => {
    if (!data) return;

    if (!initializedRef.current) {
      for (const n of notifications) {
        knownIdsRef.current.add(n.id);
        markNotificationAnnounced(n.id);
      }
      initializedRef.current = true;
      return;
    }

    const newlyArrived = notifications.filter((n) => !knownIdsRef.current.has(n.id));
    if (newlyArrived.length === 0) return;

    for (const n of newlyArrived) {
      knownIdsRef.current.add(n.id);
    }

    const newlyUnread = newlyArrived.filter((n) => !n.isRead);
    if (newlyUnread.length === 0) return;

    setFreshIds((prev) => {
      const next = new Set(prev);
      for (const n of newlyUnread) next.add(n.id);
      return next;
    });

    // Show clickable popup card for up to 2 newly arrived items (deduped against WS)
    let showedAny = false;
    for (const n of newlyUnread.slice(0, 2)) {
      const shown = showIncomingNotificationToast(
        { id: n.id, title: n.title, body: n.body, icon: n.icon, actionUrl: n.actionUrl },
        openNotification,
      );
      if (shown) showedAny = true;
    }
    if (!showedAny) {
      // Already toasted via WebSocket — ensure bell still animates
      triggerBellRing();
    }
  }, [data, notifications, openNotification, triggerBellRing]);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const handleClick = async (n: typeof notifications[0]) => {
    if (!n.isRead) {
      await markAsRead(n.id);
    }
    setFreshIds((prev) => {
      if (!prev.has(n.id)) return prev;
      const next = new Set(prev);
      next.delete(n.id);
      return next;
    });
    const target = resolveNotificationUrl(n.actionUrl, isPortalContext);
    if (target) {
      navigate(target);
    }
    setOpen(false);
  };

  const handleMarkAllRead = async () => {
    await markAllRead();
    setFreshIds(new Set());
  };

  const timeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  };

  const iconMap: Record<string, string> = {
    bell: '🔔', home: '🏠', user: '👤', 'git-branch': '🔀',
    'file-text': '📄', tool: '🔧', 'dollar-sign': '💰',
    'check-circle': '✅', 'alert-triangle': '⚠️',
  };

  return (
    <div className="notification-bell-container" ref={dropdownRef}>
      <button
        type="button"
        className={`notification-bell-btn${unreadCount > 0 ? ' has-unread' : ''}${isRinging ? ' is-ringing' : ''}`}
        onClick={() => setOpen(!open)}
        id="notification-bell"
        title={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
      >
        <Bell size={19} strokeWidth={1.85} className="notification-bell-icon" />
        {unreadCount > 0 && (
          <span className="notification-badge notification-badge--pulse">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="notification-dropdown">
          <div className="notification-dropdown-header">
            <h4>Notifications</h4>
            {unreadCount > 0 && (
              <button className="btn-link" onClick={handleMarkAllRead}>Mark all read</button>
            )}
          </div>

          {isPortalContext && phonePushState !== 'checking' && phonePushState !== 'enabled' && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '9px 14px',
                borderBottom: '1px solid var(--border)',
                background:
                  phonePushState === 'off'
                    ? 'rgba(16, 185, 129, 0.08)'
                    : 'rgba(245, 158, 11, 0.1)',
                fontSize: '0.76rem',
                lineHeight: 1.35,
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--text-primary)' }}>
                {phonePushState === 'off' ? (
                  <BellRing size={14} style={{ color: '#10b981', flexShrink: 0 }} />
                ) : (
                  <BellOff size={14} style={{ color: '#f59e0b', flexShrink: 0 }} />
                )}
                {phonePushState === 'off'
                  ? 'Phone push alerts are off on this device.'
                  : phonePushState === 'denied'
                    ? 'Blocked — enable Notifications in Chrome Site Settings.'
                    : isIosDevice() && !isStandalonePwa()
                      ? 'Add to Home Screen in Safari to enable iPhone alerts.'
                      : 'Open in Google Chrome to receive phone alerts.'}
              </span>
              {phonePushState === 'off' && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={enablingPhonePush}
                  onClick={handleEnablePhonePush}
                  style={{ flexShrink: 0, padding: '4px 10px', fontSize: '0.73rem' }}
                >
                  {enablingPhonePush ? 'Enabling...' : 'Enable'}
                </button>
              )}
            </div>
          )}

          <div className="notification-dropdown-list">
            {notifications.length === 0 ? (
              <div className="notification-empty">No notifications</div>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className={`notification-item ${n.isRead ? '' : 'unread'}${freshIds.has(n.id) && !n.isRead ? ' notification-item--fresh' : ''}`}
                  onClick={() => handleClick(n)}
                >
                  <span className="notification-icon">{iconMap[n.icon] || '🔔'}</span>
                  <div className="notification-content">
                    <div className="notification-title">
                      <span>{n.title}</span>
                      {freshIds.has(n.id) && !n.isRead && <span className="notification-new-pill">NEW</span>}
                    </div>
                    <div className="notification-body">{n.body}</div>
                    <div className="notification-time">{timeAgo(n.createdAt)}</div>
                  </div>
                  {!n.isRead && <span className="notification-dot" />}
                </div>
              ))
            )}
          </div>

          <div className="notification-dropdown-footer">
            <button className="btn-link" onClick={() => { navigate(notificationsPath); setOpen(false); }}>
              View all notifications
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
