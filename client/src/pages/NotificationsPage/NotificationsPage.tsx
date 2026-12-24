import { TableSkeleton } from '../../components/common/SkeletonLoaders';
import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Bell, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useGetInAppNotificationsQuery,
  useMarkAsReadMutation,
  useMarkAllReadMutation,
  useDeleteNotificationMutation,
} from '../../store/api/notificationsApi';
import { useAppSelector } from '../../store';
import { isPortalOnlyUser } from '../../components/RouteGuards';
import { resolveNotificationUrl } from '../../components/notifications/notificationAlert';
import '../admin/MaintenancePage/MaintenancePage.css';

export default function NotificationsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAppSelector((s) => s.auth.user);
  const isPortalContext =
    location.pathname.startsWith('/portal') ||
    isPortalOnlyUser(user?.roles ?? [], user?.permissions ?? []);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState(1);

  const { data, isLoading } = useGetInAppNotificationsQuery({
    ...(filter === 'unread' ? { isRead: 'false' } : {}),
    page: String(page),
    limit: '25',
  });

  const [markAsRead] = useMarkAsReadMutation();
  const [markAllRead] = useMarkAllReadMutation();
  const [deleteNotif] = useDeleteNotificationMutation();

  const notifications = data?.data ?? [];
  const meta = data?.meta;
  const unreadCount = meta?.unreadCount ?? 0;

  const timeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(dateStr).toLocaleDateString();
  };

  const iconMap: Record<string, string> = {
    bell: '🔔', home: '🏠', user: '👤', 'git-branch': '🔀',
    'file-text': '📄', tool: '🔧', 'dollar-sign': '💰',
    'check-circle': '✅', 'alert-triangle': '⚠️',
  };

  const handleClick = async (n: typeof notifications[0]) => {
    if (!n.isRead) await markAsRead(n.id);
    const target = resolveNotificationUrl(n.actionUrl, isPortalContext);
    if (target) navigate(target);
  };

  return (
    <div className="page-content maint-page">
      <div className="page-header">
        <div className="page-title-row">
          <div className="page-icon-lg"><Bell size={22} /></div>
          <div>
            <h1>Notifications</h1>
            <p>
              {`${meta?.total ?? notifications.length} total`}
            </p>
          </div>
        </div>
      </div>

      <div className="toolbar">
        <div className="filter-group">
          <button className={`btn btn-sm ${filter === 'all' ? 'btn-primary' : ''}`}
            onClick={() => { setFilter('all'); setPage(1); }}>All</button>
          <button className={`btn btn-sm ${filter === 'unread' ? 'btn-primary' : ''}`}
            onClick={() => { setFilter('unread'); setPage(1); }}>
            Unread {unreadCount > 0 && `(${unreadCount})`}
          </button>
        </div>
        {unreadCount > 0 && (
          <button className="btn btn-sm" onClick={() => markAllRead()}>✓ Mark all read</button>
        )}
      </div>

      {isLoading ? (
        <TableSkeleton columns={5} rows={5} />
      ) : notifications.length === 0 ? (
        <div className="notif-empty-state">
          <div className="notif-empty-icon">🔔</div>
          <h3>{filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}</h3>
          <p className="text-muted">When something happens, you'll see it here.</p>
        </div>
      ) : (
        <div className="notif-list">
          {notifications.map((n) => (
            <div key={n.id} className={`notif-list-item ${n.isRead ? '' : 'unread'}`}>
              <div className="notif-list-icon">{iconMap[n.icon] || '🔔'}</div>
              <div className="notif-list-content" onClick={() => handleClick(n)}>
                <div className="notif-list-title">
                  {n.title}
                  {!n.isRead && <span className="notification-dot" />}
                </div>
                <div className="notif-list-body">{n.body}</div>
                <div className="notif-list-time">{timeAgo(n.createdAt)}</div>
              </div>
              <div className="notif-list-actions">
                {!n.isRead && (
                  <button className="btn btn-sm" onClick={() => markAsRead(n.id)} title="Mark read">✓</button>
                )}
                <button className="btn btn-sm" onClick={() => deleteNotif(n.id)} title="Delete">✕</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {meta && meta.total > 25 && (
        <div className="maint-pagination" style={{ marginTop: 12, borderRadius: 12, border: '1px solid var(--border)' }}>
          <div className="pagination-left">
            <span className="page-info">{(page - 1) * 25 + 1}–{Math.min(page * 25, meta.total)} of {meta.total}</span>
          </div>
          <div className="maint-pagination-right">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></button>
            <span className="maint-page-info">Page {meta.page} of {Math.max(1, meta.totalPages)}</span>
            <button disabled={page >= meta.totalPages} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></button>
          </div>
        </div>
      )}
    </div>
  );
}
