// BRC Mail's helper: opens the app without a connection, and says "you have mail".
const NAME = 'brc-mail-__BUILD__';
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(['./', 'manifest.webmanifest', 'icon-192.png'].map((x) => new Request(x, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((l) => Promise.all(l.filter((n) => n.startsWith('brc-mail-') && n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== 'GET' || u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname)) return;
  // The newest page first; the kept copy only when there is no connection.
  // Browsers keep pages from GitHub for ten minutes, so ask whether there is a newer one.
  e.respondWith((e.request.mode === 'navigate' ? fetch(u.href, { cache: 'no-cache' }) : fetch(e.request)).then((r) => { if (r.ok && e.request.mode === 'navigate') { const c = r.clone(); caches.open(NAME).then((x) => x.put('./', c)); } return r; }).catch(() => caches.match(e.request.mode === 'navigate' ? './' : e.request).then((r) => r || Response.error())));
});
self.addEventListener('push', (e) => e.waitUntil(self.clients.matchAll({ type: 'window' }).then((l) => (l.some((c) => c.focused) ? null : self.registration.showNotification('BRC Mail', { body: 'You have new mail.', icon: 'icon-192.png', tag: 'mail' })))));
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then((l) => (l[0] ? l[0].focus() : self.clients.openWindow('./')))); });
