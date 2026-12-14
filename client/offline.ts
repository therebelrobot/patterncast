/**
 * Offline app shell for patterncast.
 *
 * Only the app's own static assets may be cached. The pattern a person opens is a local `File`
 * they picked in the browser, and a camera frame lives in a WebRTC track; neither ever goes
 * through `fetch`, so neither can reach CacheStorage. The pure helpers here are shared with the
 * service worker in `client/public/sw.js` (a test checks the two do not drift).
 */

/** All caches this app owns share this prefix, so an activate can sweep only our own stale ones. */
export const CACHE_PREFIX = 'patterncast-shell-'

/** Bump when a deploy must replace a served shell rather than wait for a browser refresh. */
export const CACHE_VERSION = 'v1'

export const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`

/**
 * Assets put in the cache at install time. Everything else the app loads — the hashed JS and CSS,
 * the pdf.js worker and its CMaps, fonts and wasm — is added on first use by the service worker's
 * cache-first fetch handler. Only paths present in both dev and the production build belong here.
 */
export const CORE_ASSETS: readonly string[] = [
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

/**
 * Whether a request may be served from, and written to, the app-shell cache.
 *
 * A GET to this origin is an app asset; pattern bytes are local files and media uses WebRTC, so
 * neither can be cached here. The service worker's own script is excluded so an update is never
 * masked by a stale copy of itself.
 */
export function isCacheable(url: URL, origin: string, method = 'GET'): boolean {
  if (method !== 'GET') return false
  if (url.origin !== origin) return false
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (url.pathname === '/sw.js') return false
  return true
}

/** Register the shell cache in a production build. */
export function registerOffline(): void {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}
