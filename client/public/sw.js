/*
 * patterncast app-shell service worker.
 *
 * Plain JS on purpose: it is served verbatim from /sw.js and must have no build-time imports.
 * The constants mirror client/offline.ts and a test fails if they drift.
 *
 * Only same-origin GETs are cached — a pattern is a local File and video is a WebRTC track, so no
 * pattern bytes, frames or settings can reach CacheStorage through here.
 */
const CACHE_PREFIX = 'patterncast-shell-'
const CACHE_VERSION = 'v1'
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION

const CORE_ASSETS = [
  '/',
  '/app/',
  '/site.webmanifest',
  '/favicon.ico',
  '/favicon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png'
]

function isCacheable(url, origin, method) {
  if (method !== 'GET') return false
  if (url.origin !== origin) return false
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.pathname === '/sw.js') return false
  return true
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (!isCacheable(url, self.location.origin, request.method)) return

  // Navigations are network-first so a deploy is seen, with the cached shell as the offline
  // fallback. A new deploy also bumps CACHE_VERSION, so the app is never stuck on old assets.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(async () => (await caches.match(request)) || (await caches.match('/app/')) || Response.error())
    )
    return
  }

  // Static assets are cache-first: the worker, CMaps, fonts and hashed JS/CSS are all added here
  // the first time they are fetched, and served from the shell with no network afterwards.
  event.respondWith(
    caches.match(request).then(
      (hit) =>
        hit ||
        fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone()
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy))
          }
          return response
        })
    )
  )
})
