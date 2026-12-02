/**
 * TURN credentials, minted by the Worker.
 *
 * Cloudflare's TURN service takes a key id and a key secret; the secret would be a bearer
 * capability for the account, so it stays in the Worker's environment and only ever short-lived
 * per-session credentials reach a client. The endpoint is optional: with no key configured the
 * client gets Cloudflare's STUN server and nothing else, which is the normal path anyway.
 *
 * See `docs/pairing.md` and `docs/research-webrtc.md`.
 */

export interface TurnEnv {
  TURN_KEY_ID?: string
  /** The key *secret*, from the TURN key's creation. Named as Cloudflare names it. */
  TURN_KEY_API_TOKEN?: string
  /** Credential lifetime; Cloudflare allows up to 86400. Clamped to an hour here. */
  TURN_TTL_SECONDS?: string
}

/** The public STUN server, offered when TURN is not configured: a direct path is preferred. */
const STUN = { urls: 'stun:stun.cloudflare.com:3478' } as const

const CREDENTIALS_URL = 'https://rtc.live.cloudflare.com/v1/turn/keys'

/**
 * A TURN credential is a bearer capability too. A pairing session needs the relay for minutes at
 * most, and a leaked credential stops working at the end of the hour.
 */
const DEFAULT_TTL_SECONDS = 3_600
const MAX_TTL_SECONDS = 3_600

export interface IceServer {
  urls: string | string[]
  username?: string
  credential?: string
}

/** Trimmed and bounded, so a misconfiguration cannot mint a month-long credential. */
export function turnTtl(env: TurnEnv): number {
  const configured = Number.parseInt(env.TURN_TTL_SECONDS ?? '', 10)
  if (!Number.isFinite(configured) || configured <= 0) return DEFAULT_TTL_SECONDS
  return Math.min(configured, MAX_TTL_SECONDS)
}

/** The request Cloudflare expects. Pure, so it can be tested without a network. */
export function turnRequest(env: TurnEnv): { url: string; init: RequestInit } | null {
  const key = env.TURN_KEY_ID?.trim()
  const token = env.TURN_KEY_API_TOKEN?.trim()
  if (!key || !token) return null
  return {
    url: `${CREDENTIALS_URL}/${encodeURIComponent(key)}/credentials/generate-ice-servers`,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ttl: turnTtl(env) })
    }
  }
}

/**
 * The `iceServers` a client should use. TURN is a fallback candidate ICE nominates only when a
 * direct path fails, so a TURN outage must never stop a pairing: on any failure this returns STUN
 * alone.
 */
export async function iceServers(
  env: TurnEnv,
  fetchImpl: typeof fetch = fetch
): Promise<IceServer[]> {
  const request = turnRequest(env)
  if (!request) return [STUN]

  try {
    const response = await fetchImpl(request.url, request.init)
    if (!response.ok) return [STUN]
    const body = (await response.json()) as { iceServers?: unknown }
    const minted = normalise(body.iceServers)
    return minted.length > 0 ? minted : [STUN]
  } catch {
    return [STUN]
  }
}

/**
 * Cloudflare's `generate-ice-servers` returns an array whose STUN entry has no username, and whose
 * TURN entry does. An older shape returned a single object. Accept either, and keep only entries
 * that actually name a server.
 */
function normalise(value: unknown): IceServer[] {
  const list = Array.isArray(value) ? value : value ? [value] : []
  const servers: IceServer[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const { urls, username, credential } = entry as Record<string, unknown>
    if (typeof urls !== 'string' && !isStringArray(urls)) continue
    if (urls.length === 0) continue
    if (typeof username === 'string' && typeof credential === 'string') {
      servers.push({ urls: urls as string | string[], username, credential })
    } else {
      servers.push({ urls: urls as string | string[] })
    }
  }
  return servers
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}
