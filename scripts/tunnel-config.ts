/**
 * How `npm run dev:tunnel` exposes the dev server, resolved from the environment.
 *
 * The default is a Cloudflare **quick** tunnel: no account, no DNS, and a fresh
 * `*.trycloudflare.com` hostname every run. Setting `PATTERNCAST_HOSTNAME` switches to a
 * **named** tunnel at that hostname, which is stable across runs and needs a Cloudflare account
 * that owns the hostname's zone.
 *
 * Kept free of `cloudflared` and of Node APIs so `vite.config.ts` and the tests can share it.
 */

export type TunnelConfig =
  | { mode: 'quick' }
  | {
      mode: 'named'
      hostname: string
      name: string
      /** Set for a remotely-managed tunnel; the hostname's ingress lives in the dashboard. */
      token?: string
    }

const DEFAULT_TUNNEL_NAME = 'patterncast-dev'

// A public DNS hostname: lowercase labels, at least one dot, no scheme, port or path.
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/**
 * Normalise a hostname someone typed: accept a bare host or a full URL, lowercase it, and drop
 * the port, path and trailing dot. Throws rather than letting `cloudflared` fail on it later.
 */
export function normalizeHostname(raw: string | undefined): string | undefined {
  const value = raw?.trim()
  if (!value) return undefined

  let host = value.toLowerCase()
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  host = host.split('/')[0] ?? ''
  host = host.replace(/:\d+$/, '')
  host = host.replace(/\.$/, '')

  if (!HOSTNAME.test(host)) {
    throw new Error(
      `PATTERNCAST_HOSTNAME must be a hostname like dev.example.com (got ${JSON.stringify(value)})`
    )
  }

  return host
}

export function resolveTunnel(env: Record<string, string | undefined>): TunnelConfig {
  const hostname = normalizeHostname(env.PATTERNCAST_HOSTNAME)
  const token = env.PATTERNCAST_TUNNEL_TOKEN?.trim() || undefined

  if (!hostname) {
    if (token) {
      throw new Error(
        'PATTERNCAST_TUNNEL_TOKEN needs PATTERNCAST_HOSTNAME too, so the script knows which URL ' +
          'to print and Vite knows which host to accept.'
      )
    }
    return { mode: 'quick' }
  }

  return {
    mode: 'named',
    hostname,
    name: env.PATTERNCAST_TUNNEL_NAME?.trim() || DEFAULT_TUNNEL_NAME,
    ...(token ? { token } : {})
  }
}
