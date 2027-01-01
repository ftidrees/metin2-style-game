// Service worker — the server injects the published version into
// __GAME_VERSION__ when serving /sw.js, so publishing an update changes this
// file, the browser installs the new worker, and it precaches fresh assets.
const VERSION = '__GAME_VERSION__';
const CACHE = 'three-kingdoms-' + VERSION;
const ASSETS = ['/', '/index.html', '/style.css', '/details.css', '/game.js', '/details.js', '/steamdeck.js', '/steamdeck.css', '/oled.js', '/oled.css', '/graphics.js', '/graphics.css', '/three.min.js', '/three3d.js', '/world3d.js', '/three3d.css', '/manifest.webmanifest',
  '/assets/world/village.glb', '/assets/world/nature.glb', '/assets/world/bark-oak.webp', '/assets/world/bark-pine.webp', '/assets/world/leaf-oak.webp', '/assets/world/leaf-pine.webp',
  '/icon.svg', '/icon-192.png', '/icon-512.png', '/shared/world.js', '/shared/details.js', '/shared/version.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => Promise.all(ASSETS.map(u => fetch(u, { cache: 'reload' }).then(r => { if (r.ok) return c.put(u, r); }).catch(() => {})))));
  // Do not skipWaiting automatically: the page shows an update banner and
  // lets the player apply it (postMessage SKIP_WAITING), so a fight is not
  // interrupted by a surprise reload. First install activates immediately.
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return; // API: network only
  if (e.request.mode === 'navigate') {
    // Page shell: network first so updates land, cache fallback offline.
    e.respondWith(fetch(e.request).catch(() => caches.match('/')));
    return;
  }
  // Static assets: cache first (versioned cache), refresh in background.
  e.respondWith(caches.match(e.request).then(hit => {
    const net = fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return r;
    }).catch(() => hit);
    return hit || net;
  }));
});
