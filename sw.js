// Service worker: keeps one complete copy of the game per version, so it plays offline and never mixes old and new files.
importScripts('version.js');
const PREFIX = 'build-order-', CACHE = PREFIX + self.VERSION; // other projects share this origin, so only touch our own caches
const FILES = ['./', 'version.js', 'levels.js', 'sim.js', 'quick.js', 'game.js', 'update.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

// "reload" skips the browser's HTTP cache, which could still hold files of the previous version
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));

self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks =>
  Promise.all(ks.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))));

// A new version waits until the player presses the update button (or closes every tab of the game)
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  const key = e.request.mode === 'navigate' && /\/(index\.html)?$/.test(new URL(e.request.url).pathname) ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(c => c.match(key, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
