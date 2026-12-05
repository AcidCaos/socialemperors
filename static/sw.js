const SHELL = 'social-empires-shell-v3';
const SHELL_ASSETS = [
  '/css/app.css?v=3', '/static/game-settings.css?v=3', '/static/game-settings.js?v=3',
  '/static/game-viewport.js?v=3', '/static/game-sync.js', '/static/game-capture.js?v=2',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(SHELL_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('social-empires-shell-') && key !== SHELL)
      .map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const path = new URL(request.url).pathname;
  // Never cache game data, SWF files, account pages, or API responses.
  if (path.startsWith('/dynamic.') || path.startsWith('/api/') || path.includes('.swf') || path === '/play.html' || path === '/ruffle.html') return;
  event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
});
