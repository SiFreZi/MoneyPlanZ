// Offline app shell. VERSION is bumped by `npm run build` (dev/version.mjs), so every deploy gets a new cache.
const VERSION = 'mpz-0.3.14';
const SHARE_CACHE = 'mpz-share';
const SHARED_FILE = new URL('./__shared-file__', self.location.href).href;
const SHARED_META = new URL('./__shared-meta__', self.location.href).href;
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/theme.js', 'js/app.js', 'js/ctx.js', 'js/util.js', 'js/model.js', 'js/engine.js', 'js/chart.js', 'js/store.js', 'js/crypto.js',
  'js/sync.js', 'js/xml.js', 'js/importers.js', 'js/forms.js', 'js/views-main.js', 'js/views-more.js',
  'js/views-settings.js', 'js/demo.js', 'js/tagexpr.js', 'js/analysis.js', 'js/viz.js', 'js/views-analysis.js',
  'js/views-salary.js', 'js/views-search.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== SHARE_CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Receives files shared from other apps (Web Share Target). The file is parked in a
// cache entry so the app can pick it up after the redirect, even on a cold start.
async function handleShare(request) {
  const redirect = (state) => Response.redirect(new URL(`./?share-target=${state}`, self.location.href), 303);
  try {
    const form = await request.formData();
    const file = form.getAll('files').find((f) => f instanceof File && f.size > 0);
    if (!file) return redirect('empty');
    if (file.size > 25 * 1024 * 1024) return redirect('toolarge');
    const cache = await caches.open(SHARE_CACHE);
    await cache.put(SHARED_FILE, new Response(file, { headers: { 'Content-Type': file.type || 'application/octet-stream' } }));
    await cache.put(SHARED_META, new Response(JSON.stringify({ name: file.name, type: file.type }), { headers: { 'Content-Type': 'application/json' } }));
    return redirect('file');
  } catch {
    return redirect('error');
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/share-target')) {
    e.respondWith(handleShare(e.request));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  // Network first (fresh after a deploy), cache as offline fallback. "no-cache" revalidates against the
  // server instead of trusting a heuristically cached copy, which otherwise pins an old app.css for days.
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
  );
});
