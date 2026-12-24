import toast from 'react-hot-toast';
import { Bell, X } from 'lucide-react';

export const INCOMING_NOTIFICATION_EVENT = 'pms:notification:incoming';

/**
 * Resolves a notification's actionUrl so Tenant Portal users are never routed
 * to /admin/* pages (which would show Access Denied) and instead land on the
 * matching Tenant Portal page.
 */
export function resolveNotificationUrl(
  actionUrl: string | null | undefined,
  isPortalContext: boolean,
  fallbackPath?: string,
): string | null {
  if (!actionUrl) return fallbackPath ?? null;
  if (!isPortalContext) return actionUrl;
  if (actionUrl.startsWith('/portal')) return actionUrl;

  if (actionUrl.startsWith('/admin/billing/invoices') || actionUrl.startsWith('/admin/ar')) {
    return '/portal/invoices';
  }
  if (actionUrl.startsWith('/admin/maintenance')) {
    return '/portal/maintenance';
  }
  if (actionUrl.startsWith('/admin/leases')) {
    return '/portal/lease';
  }
  if (actionUrl.startsWith('/admin/facility')) {
    return '/portal/bookings';
  }
  if (actionUrl.startsWith('/admin/security/visitors') || actionUrl.startsWith('/admin/visitors')) {
    return '/portal/visitors';
  }
  if (actionUrl.startsWith('/admin/community')) {
    return '/portal/community';
  }
  if (actionUrl.startsWith('/settings/notifications')) {
    return '/portal/settings/notifications';
  }
  if (actionUrl.startsWith('/notifications')) {
    return '/portal/notifications';
  }
  // Never send a portal user to an /admin/* or staff-only route
  if (actionUrl.startsWith('/admin') || actionUrl.startsWith('/tasks')) {
    return fallbackPath ?? '/portal/notifications';
  }
  return actionUrl;
}

export interface IncomingNotificationPayload {
  id: string;
  title: string;
  body?: string | null;
  icon?: string | null;
  actionUrl?: string | null;
}

const ICON_EMOJI: Record<string, string> = {
  bell: '🔔',
  home: '🏠',
  user: '👤',
  'git-branch': '🔀',
  'file-text': '📄',
  tool: '🔧',
  'dollar-sign': '💰',
  'check-circle': '✅',
  'alert-triangle': '⚠️',
  warning: '⚠️',
};

/**
 * Tracks notification IDs that have already triggered an alert toast so
 * WebSocket push and 30s polling never show duplicate popups for the same item.
 */
const announcedIds = new Set<string>();
const MAX_ANNOUNCED_CACHE = 200;

export function markNotificationAnnounced(id: string): void {
  if (!id) return;
  announcedIds.add(id);
  if (announcedIds.size > MAX_ANNOUNCED_CACHE) {
    const oldest = announcedIds.values().next().value;
    if (oldest) announcedIds.delete(oldest);
  }
}

export function isNotificationAnnounced(id: string): boolean {
  return Boolean(id && announcedIds.has(id));
}

export function clearAnnouncedNotifications(): void {
  announcedIds.clear();
}

export function notifyBellIncoming(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(INCOMING_NOTIFICATION_EVENT));
  }
}

/**
 * Displays a rich clickable popup card for a newly arrived notification
 * and rings the topbar NotificationBell. Deduplicates automatically by ID.
 */
export function showIncomingNotificationToast(
  payload: IncomingNotificationPayload,
  onOpen?: (payload: IncomingNotificationPayload) => void,
): boolean {
  if (payload.id && isNotificationAnnounced(payload.id)) {
    return false;
  }
  if (payload.id) {
    markNotificationAnnounced(payload.id);
  }
  notifyBellIncoming();

  const emoji = payload.icon ? ICON_EMOJI[payload.icon] : undefined;

  toast.custom(
    (t) => (
      <div
        role="status"
        aria-live="polite"
        className={`notif-toast-card${t.visible ? ' notif-toast-card--enter' : ' notif-toast-card--leave'}`}
        onClick={() => {
          toast.dismiss(t.id);
          onOpen?.(payload);
        }}
      >
        <div className="notif-toast-icon" aria-hidden="true">
          {emoji ? <span>{emoji}</span> : <Bell size={17} />}
        </div>
        <div className="notif-toast-content">
          <div className="notif-toast-top">
            <span className="notif-toast-pill">NEW</span>
            <span className="notif-toast-title">{payload.title}</span>
          </div>
          {payload.body && <div className="notif-toast-body">{payload.body}</div>}
          <div className="notif-toast-hint">Click to view</div>
        </div>
        <button
          type="button"
          className="notif-toast-close"
          aria-label="Dismiss notification"
          onClick={(e) => {
            e.stopPropagation();
            toast.dismiss(t.id);
          }}
        >
          <X size={14} />
        </button>
      </div>
    ),
    {
      id: payload.id ? `notif-${payload.id}` : undefined,
      duration: 6000,
    },
  );

  return true;
}
