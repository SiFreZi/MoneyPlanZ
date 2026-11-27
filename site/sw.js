// Offline app shell. Bump VERSION on every deployment so clients pick up the new files.
const VERSION = 'mpz-0.3.0';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/ctx.js', 'js/util.js', 'js/model.js', 'js/engine.js', 'js/chart.js', 'js/store.js', 'js/crypto.js',
  'js/sync.js', 'js/xml.js', 'js/importers.js', 'js/forms.js', 'js/views-main.js', 'js/views-more.js',
  'js/views-settings.js', 'js/demo.js', 'js/tagexpr.js', 'js/analysis.js', 'js/viz.js', 'js/views-analysis.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // Network first (fresh after a deploy), cache as offline fallback.
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
  );
});
