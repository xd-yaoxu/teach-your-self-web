// Caches the app shell only. /api is never touched, so study data and settings always come from the backend.
const CACHE = 'tys-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['/', '/manifest.webmanifest', '/icon.svg'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

const remember = (request, response) => {
  if (response.ok) {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api')) return;

  if (request.mode === 'navigate') {
    // Network first, so a new build is picked up on the next open.
    event.respondWith(fetch(request).then((response) => remember('/', response)).catch(() => caches.match('/')));
  } else if (url.pathname.startsWith('/assets/')) {
    // Vite fingerprints these names, so a cached copy can never be stale.
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((response) => remember(request, response))));
  }
});
