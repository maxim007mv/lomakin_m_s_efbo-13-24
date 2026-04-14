'use strict';

// ── Cache names (bump version to invalidate on deploy) ──────────────────────
const SHELL_CACHE   = 'notes-shell-v3';
const DYNAMIC_CACHE = 'notes-dynamic-v3';

// ── App Shell assets pre-cached on install ──────────────────────────────────
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/app.js',
  '/manifest.json',
  '/content/home.html',
  '/content/about.html',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
  '/icons/icon-32.svg',
  '/socket.io/socket.io.js',
];

// ═══════════════════════════════════════════════════════════════════════════
// INSTALL — pre-cache the App Shell
// ═══════════════════════════════════════════════════════════════════════════
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch(err => console.error('[SW] install pre-cache failed:', err))
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// ACTIVATE — remove stale caches, claim clients
// ═══════════════════════════════════════════════════════════════════════════
self.addEventListener('activate', event => {
  const KEEP = [SHELL_CACHE, DYNAMIC_CACHE];
  event.waitUntil(
    caches.keys()
      .then(keys =>
        Promise.all(
          keys.filter(k => !KEEP.includes(k)).map(k => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// FETCH — routing strategies
// ═══════════════════════════════════════════════════════════════════════════
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Only handle GET; skip Socket.io transport (polling, WebSocket upgrade)
  if (event.request.method !== 'GET') return;
  if (url.pathname.startsWith('/socket.io/') &&
      url.pathname !== '/socket.io/socket.io.js') return;

  // Cross-origin (e.g. Chota CDN) → dynamic cache
  if (url.origin !== self.location.origin) {
    event.respondWith(dynamicCacheStrategy(event.request));
    return;
  }

  // API routes → Network First (fresh data; fall back to cached)
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirstStrategy(event.request));
    return;
  }

  // Everything else (shell, content pages) → Cache First
  event.respondWith(cacheFirstStrategy(event.request));
});

// ── Cache First ─────────────────────────────────────────────────────────────
async function cacheFirstStrategy(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    // Offline fallback: return the shell
    return caches.match('/index.html');
  }
}

// ── Network First ────────────────────────────────────────────────────────────
async function networkFirstStrategy(request) {
  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      const cache = await caches.open(DYNAMIC_CACHE);
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cached = await caches.match(request);
    return cached || new Response(
      JSON.stringify({ error: 'Offline', message: 'Нет соединения с сервером' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

// ── Dynamic Cache (Cross-origin) ─────────────────────────────────────────────
async function dynamicCacheStrategy(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      const cache = await caches.open(DYNAMIC_CACHE);
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch {
    return new Response('', { status: 503 });
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// PUSH — показать системное уведомление
// ═══════════════════════════════════════════════════════════════════════════
self.addEventListener('push', event => {
  let data = { title: 'Напоминание', body: '', noteId: null };
  try {
    if (event.data) Object.assign(data, event.data.json());
  } catch (e) {
    console.error('[SW] push data parse error:', e);
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon:  '/icons/icon-192.svg',
      badge: '/icons/icon-32.svg',
      tag:     `note-${data.noteId || 'default'}`,
      renotify: true,
      vibrate: [200, 100, 200],
      data: {
        noteId: data.noteId,
        url: self.registration.scope,
      },
      actions: [
        { action: 'snooze', title: '⏰ Отложить на 5 мин' },
        { action: 'open',   title: '📝 Открыть приложение' },
      ],
    })
  );
});

// ═══════════════════════════════════════════════════════════════════════════
// NOTIFICATIONCLICK — кнопки «Отложить» и «Открыть»
// ═══════════════════════════════════════════════════════════════════════════
self.addEventListener('notificationclick', event => {
  event.notification.close();

  if (event.action === 'snooze') {
    // Отложить напоминание: POST /api/snooze → сервер переносит таймер
    const noteId = event.notification.data && event.notification.data.noteId;
    if (!noteId) return;

    event.waitUntil(
      fetch('/api/snooze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ noteId }),
      })
        .then(res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          console.log('[SW] Snooze OK for note', noteId);
        })
        .catch(err => console.error('[SW] Snooze failed:', err))
    );
    return;
  }

  // action === 'open' или по умолчанию — фокус или открытие вкладки
  const targetUrl = (event.notification.data && event.notification.data.url)
    || self.registration.scope;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(windowClients => {
        for (const client of windowClients) {
          if (new URL(client.url).origin === new URL(targetUrl).origin) {
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      })
  );
});
