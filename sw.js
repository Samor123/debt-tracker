/* Debt Tracker service worker.
 *
 * Cache-first for the app shell: the app works fully offline once
 * installed. Bump CACHE_NAME whenever the shell files change so old
 * caches are dropped on the next visit.
 */
const CACHE_NAME = 'debt-tracker-v4';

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

  event.respondWith(
    (async () => {
      // Serve the cached shell immediately when we have it, and refresh
      // the cache in the background for the next visit.
      const cached = await caches.match(event.request, { ignoreSearch: true });
      if (cached) {
        fetch(event.request)
          .then((response) => {
            if (response && response.ok) {
              caches
                .open(CACHE_NAME)
                .then((cache) => cache.put(event.request, response.clone()));
            }
          })
          .catch(() => {
            /* Offline: the cached copy is already being served. */
          });
        return cached;
      }

      try {
        const response = await fetch(event.request);
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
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
