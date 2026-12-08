/* Debt Tracker service worker.
 *
 * Cache-first for the app shell: the app works fully offline once
 * installed. Bump CACHE_NAME whenever the shell files change so old
 * caches are dropped on the next visit.
 */
const CACHE_NAME = 'debt-tracker-v12';

const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'manifest.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // Only the app shell is cached. Google Drive API calls must always go
  // straight to the network; the one cross-origin exception is the
  // Google Identity Services script, cached for offline use.
  const requestUrl = new URL(event.request.url);
  const isAppAsset = requestUrl.origin === self.location.origin;
  const isGisScript =
    requestUrl.origin === 'https://accounts.google.com' &&
    requestUrl.pathname === '/gsi/client';
  if (!isAppAsset && !isGisScript) return;

  event.respondWith(
    (async () => {
      // Serve the cached shell immediately when we have it, and refresh
      // the cache in the background for the next visit.
      const cached = await caches.match(event.request, { ignoreSearch: true });
      if (cached) {
        fetch(event.request)
          .then((response) => {
            // Opaque cross-origin responses (the Google Identity Services
            // script) cannot be read, but they can still be cached and
            // replayed offline.
            if (response && (response.ok || response.type === 'opaque')) {
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(event.request, response.clone()))
                .catch(() => {
                  /* Cache unavailable: serve from the network. */
                });
            }
          })
          .catch(() => {
            /* Offline: the cached copy is already being served. */
          });
        return cached;
      }

      try {
        const response = await fetch(event.request);
        if (response && (response.ok || response.type === 'opaque')) {
          const copy = response.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(event.request, copy))
            .catch(() => {
              /* Cache unavailable: the response is still returned. */
            });
        }
        return response;
      } catch (err) {
        // Offline and nothing cached: fall back to the app shell for
        // navigation, so the app still opens.
        if (event.request.mode === 'navigate') {
          const shell = await caches.match('index.html');
          if (shell) return shell;
        }
        return new Response('Offline', { status: 504, statusText: 'Offline' });
      }
    })(),
  );
});
