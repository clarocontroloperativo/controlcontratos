const CACHE_NAME = 'contratos-claro-shell-v5';
const SHELL_ASSETS = [
  './',
  './index.html',
  './admin.html',
  './manifest.json',
  './assets/tailwind.css',
  './assets/config.js',
  './assets/shared.js',
  './assets/logo.png',
  './assets/icon-192.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Nunca interceptar llamadas al backend en Cloud Run, flujos SSE, version.json ni descargas APK
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/version.json') || url.pathname.toLowerCase().endsWith('.apk')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const tab = data.tab === 'regularization' ? 'regularization' : 'contracts';
  const targetUrl = new URL(`./index.html?tab=${tab}`, self.location.href).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes('index.html') || client.url.endsWith('/controlcontratos/')) {
          client.postMessage({ type: 'OPEN_TAB', tab });
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
