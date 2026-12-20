// Энгийн service worker: аппын хүрээг кэшлэнэ, API-г үргэлж сүлжээнээс авна.
const CACHE = 'zeel-shell-v3';
const SHELL = ['/app/app.js', '/app/style.css', '/app/icon.svg', '/fonts/inter.css'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
