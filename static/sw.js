const SHELL = 'social-empires-shell-v1';
const SHELL_ASSETS = ['/css/app.css', '/static/game-settings.css', '/static/game-settings.js', '/static/game-sync.js', '/static/game-capture.js'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(SHELL_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== SHELL).map(key => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const path = new URL(request.url).pathname;
  // Never cache game data, SWF files, account pages, or API responses.
  if (path.startsWith('/dynamic.') || path.startsWith('/api/') || path.includes('.swf') || path === '/play.html' || path === '/ruffle.html') return;
  event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
});
