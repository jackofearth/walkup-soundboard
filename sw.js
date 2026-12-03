// Service worker: makes the app and every clip work with no signal.
// App files: stale-while-revalidate (instant launch; the Refresh button forces the newest).
// Clips: cache-first (each clip URL carries a content hash, so changed clips re-download).
// When a new clips.json arrives, its clips are downloaded straight away so the next offline launch has them.
// Bump VERSION on every release: a new version installs a fresh, matching set of app files all at once.
const VERSION = '2026-12-03-a';
const SHELL = 'shell-' + VERSION;
const CLIPS = 'clips-v1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'clips.json',
  'assets/logo.png', 'assets/logo-sm.png', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-600-normal.woff2',
  'fonts/barlow-condensed-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(SHELL)
      .then((c) => Promise.all(FILES.map((f) => fetch(new Request(f, { cache: 'reload' })).then((r) => {
        if (!r.ok) throw new Error('precache failed: ' + f);
        return c.put(f, r);
      }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== CLIPS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.searchParams.has('fresh')) return; // the page asked for the live network copy
  if (url.pathname.includes('/clips/')) { e.respondWith(cacheFirst(req)); return; }
  e.respondWith(staleWhileRevalidate(e));
});

async function cacheFirst(req) {
  const cache = await caches.open(CLIPS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(e) {
  const req = e.request;
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req.url, { cache: 'no-cache' }).then((res) => {
    if (res.ok) {
      cache.put(req, res.clone());
      if (new URL(req.url).pathname.endsWith('clips.json')) e.waitUntil(precacheClips(res.clone()));
    }
    return res;
  }).catch(() => null);
  if (hit) { e.waitUntil(net); return hit; }
  const res = await net;
  return res || (await cache.match('index.html')) || Response.error();
}

async function precacheClips(res) {
  try {
    const list = (await res.json()).players || [];
    const cache = await caches.open(CLIPS);
    const keep = new Set(list.map((p) => new URL(p.file, self.registration.scope).href));
    await Promise.all(list.map(async (p) => {
      if (await cache.match(p.file)) return;
      const r = await fetch(new URL(p.file, self.registration.scope).href);
      if (r.ok) await cache.put(p.file, r);
    }));
    for (const k of await cache.keys()) if (!keep.has(k.url)) await cache.delete(k);
  } catch (e) { /* offline or partial: the page retries on next open */ }
}
