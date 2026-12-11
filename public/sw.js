/*
 * Service worker. It makes the app installable (Add to Home Screen) and
 * shows a friendly page when it's opened without a connection. Nothing else
 * is stored: the app always loads from the server, so it needs internet,
 * just as it does in the browser.
 */
const VERSION = '__VERSION__';
const CACHE = 'offline-' + VERSION;
const FILES = ['/offline.html', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Pages load from the server as usual; only if that fails is the offline page shown.
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }
  // The offline page's icon, when there's no connection.
  if (new URL(req.url).pathname === '/icons/icon-192.png') {
    event.respondWith(fetch(req).catch(() => caches.match(req)));
  }
});
