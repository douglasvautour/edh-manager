// Service worker: keeps the app working offline and saves card images as you view them.
const VERSION = 'v13'; // keep in step with js/version.js
const SHELL = 'edhm-shell-' + VERSION;
const IMAGES = 'edhm-images';
const MAX_IMAGES = 3000;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/browser.js', 'js/cards.js', 'js/edhrec.js', 'js/game.js', 'js/convert.js', 'js/data-worker.js', 'js/decks.js',
  'js/idb.js', 'js/io.js', 'js/pages.js', 'js/playtest.js', 'js/settings.js', 'js/store.js', 'js/ui.js', 'js/version.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('edhm-shell-') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

let puts = 0;
async function trimImages() {
  const cache = await caches.open(IMAGES);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_IMAGES; i++) await cache.delete(keys[i]);
}

async function imageResponse(request) {
  const cache = await caches.open(IMAGES);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  let res;
  try { res = await fetch(request.url, { mode: 'cors', credentials: 'omit' }); }
  catch { res = await fetch(request); } // fall back to a plain request
  if (res && (res.ok || res.type === 'opaque')) {
    cache.put(request.url, res.clone()).then(() => { if (++puts % 50 === 0) trimImages(); });
  }
  return res;
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'cards.scryfall.io' || url.hostname === 'svgs.scryfall.io') {
    e.respondWith(imageResponse(e.request));
    return;
  }
  if (url.origin === location.origin) {
    if (url.pathname.includes('/dev/')) return;
    // App files: serve from cache straight away, refresh the cache in the background.
    e.respondWith(caches.open(SHELL).then(async cache => {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => null);
      return hit || (await net) || new Response('Offline', { status: 503 });
    }));
  }
});
