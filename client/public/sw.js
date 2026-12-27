/* Tenant Portal Service Worker — Web Push Notifications */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Tenant Portal',
    body: 'You have a new notification.',
    url: '/portal',
    tag: 'pms-portal-noti',
    badgeCount: 0,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || payload.body,
        url: parsed.url || payload.url,
        tag: parsed.tag || payload.tag,
        badgeCount: Number(parsed.badgeCount) || 0,
      };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  // Update installed app icon badge with the unread count (iOS 16.4+ / desktop Chrome & Edge)
  const badgePromise =
    payload.badgeCount > 0 && self.navigator && 'setAppBadge' in self.navigator
      ? self.navigator.setAppBadge(payload.badgeCount).catch(() => {})
      : Promise.resolve();

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: '/pwa-icon-192.png?v=3',
        badge: '/pwa-icon-192.png?v=3',
        tag: payload.tag,
        renotify: true,
        silent: false,
        vibrate: [300, 120, 300, 120, 300],
        timestamp: Date.now(),
        data: { url: payload.url },
      }),
      badgePromise,
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/portal';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client && client.url.includes('/portal')) {
          if ('navigate' in client) {
            client.navigate(targetUrl).catch(() => {});
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
