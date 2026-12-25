import { BUILD_SHA } from '../shared/build-info'

/**
 * The service worker script, served by the app at /sw.js with the current
 * build stamped into its cache name. Serving it from the Worker (instead of a
 * fixed file under public/) means the cache name changes on every deploy and
 * the script carries `no-cache`, so a browser picks up a new worker at once.
 * Cache-first applies only to hashed assets; HTML is network-first; API, auth,
 * notifications and realtime requests are never cached.
 */

/**
 * The build stamping step replaces the placeholder token with the commit, so a
 * guard that compares against that full token would compare the commit with
 * itself and never see a real build. An unstamped build still starts with the
 * placeholder prefix, which a commit hash never does.
 */
function cacheVersion(): string {
  if (!BUILD_SHA || BUILD_SHA.startsWith('__BUILD')) return 'dev'
  return BUILD_SHA.replace(/[^a-zA-Z0-9_-]/g, '')
}

const SCRIPT = `/**
 * Service worker for Adventur Next.
 * Cache-first for versioned (hashed) assets only.
 * Network-first for HTML so users get latest application after deploy.
 * Cache name carries the build commit, stamped by the server that serves it.
 * Offline fallback only when a valid cached response exists.
 * No caching of API, auth, notifications, or realtime requests.
 */

const CACHE_VERSION = '__CACHE_VERSION__';
const CACHE_NAME = 'adventurnext-' + CACHE_VERSION;

// Essential static files precached on install. The app shell is network-first
// and is cached when fetched, so a stale shell is never served as the fallback.
const ASSETS_TO_CACHE = [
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

  // Never handle the worker script itself.
  if (url.pathname === '/sw.js') return;

  const requestPath = url.pathname;

  // --- HTML: network-first, fallback to a valid cached response ---
  if (requestPath.endsWith('.html') || requestPath === '/' || requestPath === '/signin') {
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
        return caches.match(event.request).then((cached) => {
          if (cached) return cached;
          return caches.match('/index.html').then((shell) => {
            if (shell) return shell;
            return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
          });
        });
      })
    );
    return;
  }

  // --- Versioned assets: cache-first for hashed files ---
  if (/-[A-Za-z0-9_-]{8,}\\.\\w+$/.test(requestPath)) {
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
          return new Response('Network error', { status: 503, statusText: 'Service Unavailable' });
        });
      })
    );
    return;
  }

  // --- Everything else: network only, no caching ---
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
`

export function serviceWorkerScript(): string {
  return SCRIPT.replace('__CACHE_VERSION__', cacheVersion())
}

export function serviceWorkerVersion(): string {
  return cacheVersion()
}
