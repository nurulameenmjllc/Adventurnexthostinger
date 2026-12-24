/**
 * Service worker for Adventur Next.
 * Cache-first for versioned (hashed) assets only.
 * Network-first for HTML so users get latest application after deploy.
 * Safe cache versioning using __BUILD_SHA__ (stamped by postbuild).
 * Offline fallback only when valid cached response exists.
 * No caching of API, auth, notifications, or realtime requests.
 */

// Cache name includes build SHA (stamped by scripts/postbuild.mjs).
// In dev builds the token __BUILD_SHA__ remains, giving a stable cache name
// without versioning; on production each deploy changes the cache name.
const CACHE_VERSION = '__BUILD_SHA__';
const CACHE_NAME = `adventurnext-${CACHE_VERSION}`;

// Essential static files precached on install
const ASSETS_TO_CACHE = [
  '/',
  '/manifest.json',
  '/favicon.svg',
  '/theme-init.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch(() => {
        // Precaching failure is non-fatal; the SW still installs.
      });
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys
          .filter((key) => key.startsWith('adventurnext-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Only handle GET requests.
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Only same-origin requests are considered; cross-origin goes through normally.
  if (url.origin !== self.origin) return;

  // Never cache API, auth, notifications, or realtime endpoints.
  if (url.pathname.startsWith('/api/')) return;

  // Do not cache sw.js itself.
  if (url.pathname === '/sw.js') return;

  const requestPath = url.pathname;

  // --- HTML: network-first, fallback to valid cached shell ---
  if (requestPath.endsWith('.html') || requestPath === '/') {
    event.respondWith(
      fetch(event.request).then((response) => {
        if (response.ok) {
          try {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          } catch {/* ignore */}
        }
        return response;
      }).catch(() => {
        // Network failed — try a valid cached response only.
        return caches.match(event.request).then((cached) => {
          if (cached) return cached;
          return caches.match('/index.html').then((shell) => {
            if (shell) return shell;
            // No valid cache: return a proper error response.
            return new Response('Not found', { status: 404 });
          });
        });
      })
    );
    return;
  }

  // --- Versioned assets: cache-first for genuinely versioned (hashed) files ---
  // Regex matches Vite hashed filenames like /assets/index-Db3mqLc1.js or fonts.
  // The space after the hyphen was removed from the earlier unsafe version.
  if (/-[A-Za-z0-9_-]{8,}\.\w+$/.test(requestPath)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response.status === 200) {
            try {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
            } catch {/* ignore */}
          }
          return response;
        }).catch(() => {
          // Network failed and no cache: return a safe error.
          return new Response('Network error', { status: 503, statusText: 'Service Unavailable' });
        });
      })
    );
    return;
  }

  // --- Everything else: network only, no caching ---
  // Unversioned JS, CSS, images, etc. always go to the network.
  event.respondWith(fetch(event.request));
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'trip-queue-sync') {
    event.waitUntil(
      clients.matchAll({ type: 'window' }).then((clients) => {
        clients.forEach((client) => {
          if (client.visibilityState === 'visible') {
            client.postMessage({ type: 'SYNC_QUEUE' });
          }
        });
      })
    );
  }
});