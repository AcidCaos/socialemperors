const SHELL = 'social-empires-shell-v7';
const SHELL_ASSETS = [
  '/css/app.css?v=5',
  '/static/game-settings.css?v=4',
  '/static/game-settings.js?v=5',
  '/static/game-viewport.js?v=5',
  '/static/game-capture.js?v=4',
  '/static/game-sync.js?v=5',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL).then(cache => Promise.all(SHELL_ASSETS.map(url => cache.add(url).catch(() => null))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('social-empires-shell-') && key !== SHELL)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode === 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;
  // Only cache static shell and vendor assets; never intercept navigations, APIs, saves, or SWFs.
  if (path.startsWith('/dynamic.') || path.startsWith('/api/') || path.includes('.swf')) return;
  if (!path.startsWith('/static/') && !path.startsWith('/css/') && !path.startsWith('/img/')) return;
  event.respondWith(caches.match(request).then(cached => cached || fetch(request)));
});
