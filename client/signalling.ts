/**
 * Telling a dead signalling server from a code it refused.
 *
 * A failed WebSocket upgrade is opaque on purpose: the browser exposes no status, so an exhausted
 * Worker quota, a deploy, a DNS failure and a room turning a code away all arrive as the same
 * `error` event. Blaming the person's code for an outage is the one wrong answer, so when the
 * handshake fails the caller asks the Worker's `/health` and this module reads the reply.
 *
 * The rules lean towards "unavailable" on purpose. Only a 200 that says `ok: true` with the relay
 * explicitly **enabled** means the Worker answered and the room itself refused. Anything else — a
 * network error, a timeout, Cloudflare's 1027 page, a 503 from the kill switch, a body this build
 * does not recognise — is the service being unavailable, never the code being bad.
 *
 * See `worker/src/index.ts` for the endpoint and [#68](https://github.com/therebelrobot/patterncast/issues/68)
 * for the outage this exists to stop mislabelling.
 */

/** What a health request produced: an HTTP answer, or nothing at all. */
export interface HealthProbe {
  /** The status, or `null` when no answer arrived (network, DNS, timeout, blocked). */
  readonly status: number | null
  /** The parsed JSON body, or `null` when there was none. An HTML error page parses to `null`. */
  readonly body: unknown
}

export type SignallingVerdict = 'unavailable' | 'rejected'

/** Reads a health reply. `rejected` means the Worker is healthy, so the room refused the code. */
export function signallingVerdict(probe: HealthProbe): SignallingVerdict {
  if (probe.status !== 200) return 'unavailable'
  const body = probe.body
  if (!body || typeof body !== 'object') return 'unavailable'
  const record = body as Record<string, unknown>
  if (record.ok !== true) return 'unavailable'
  // A relay that is switched off is a working Worker with the door shut: pairing still cannot work.
  if (record.relay !== 'enabled') return 'unavailable'
  return 'rejected'
}

/** Long enough for a slow mobile network, short enough that nobody waits to be told. */
export const PROBE_TIMEOUT_MS = 4_000

/**
 * Asks the Worker's `/health`. Never throws: a failure to ask is itself an answer.
 *
 * `fetchImpl` is a parameter so the decision above can be tested without a browser or a server.
 */
export async function probeSignalling(
  signalUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = PROBE_TIMEOUT_MS
): Promise<HealthProbe> {
  if (!signalUrl) return { status: null, body: null }
  try {
    const response = await fetchImpl(`${signalUrl.replace(/\/+$/, '')}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs)
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // A 1027 page, a WAF challenge or a plain-text 503: no JSON to read.
      body = null
    }
    return { status: response.status, body }
  } catch {
    return { status: null, body: null }
  }
}
