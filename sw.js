/* Offline cache for the app shell. Server calls are never cached. */
const V = '1.2.0';
const CACHE = 'adrah-docs-' + V;
const FILES = ['./', 'index.html', 'app.css', 'config.js', 'util.js', 'fontmetrics.js', 'pdf-lib.min.js', 'pdfengine.js', 'docs.js', 'ui.js', 'api.js', 'app.js',
  'pdf.min.js', 'pdf.worker.min.js', 'Montserrat-400.ttf', 'Montserrat-500.ttf', 'Montserrat-600.ttf', 'logo.png', 'watermark.png', 'icon-192.png', 'manifest.json'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => f === './' ? f : f + '?v=' + V)).catch(() => c.addAll(FILES))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('adrah-docs-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // config.js: network first, so a changed server URL takes effect at once
  if (u.pathname.endsWith('/config.js')) {
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || caches.match(e.request, { ignoreSearch: true }).then(h2 => h2 || fetch(e.request).then(r => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); }
    return r;
  }))));
});
