// Cache only the public app shell. Financial data, downloads and bank requests
// never pass through this cache. Use a distinct prefix for each hosted path.
const prefix = 'finch-shell-' + self.registration.scope + '-';
const cacheName = prefix + 'v1';
const assets = [
  './', 'index.html', 'style.css', 'extras.css', 'mark.svg', 'icon.png', 'app.js',
  'ui.js', 'dashboard.js', 'extras.js', 'ledger.js', 'reports.js', 'planner.js',
  'importers.js', 'import-ui.js', 'folder-sync.js', 'xlsx.js', 'sync.js', 'app.webmanifest', 'seed.js', 'register.js',
  'planner.css', 'reports.css'
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(url => new Request(url, { cache: 'reload' })))
  ));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(prefix) && k !== cacheName).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !assets.includes(req.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const live = await fetch(req);
      if (live.ok && !live.redirected) {
        try { await cache.put(req, live.clone()); } catch { /* Eviction must not prevent online use. */ }
        return live;
      }
      return (await cache.match(req)) || live;
    } catch (error) {
      const offline = await cache.match(req);
      if (!offline) throw error;
      return offline;
    }
  })());
});
