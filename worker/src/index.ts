import type { SignalMessage } from '../../shared/protocol'
import { TICKET_TTL_MS, deriveRoom } from '../../shared/ticket'
import { closeFrame } from './close'
import { MAX_PEERS, RECORD_KEY, admit, reserveTurn } from './roomGate'
import type { RoomRecord } from './roomGate'
import { iceServers } from './turn'
import type { TurnEnv } from './turn'

/**
 * The signalling Worker.
 *
 * Its whole job is to let two devices find each other and exchange SDP/ICE, then get out of the
 * way. It **never reads a frame** — it forwards every message verbatim to the room's other socket,
 * and emits bare presence notices from connection events. It holds no state that outlives a room.
 *
 * The room is not a name a client picks: it is `deriveRoom(code)`, and the Worker recomputes it, so
 * a room exists only where a code names it (`shared/ticket.ts`). Authentication is still not done
 * here and cannot be — the pairing ticket's fingerprint is checked by the two devices themselves,
 * out of band, so this server can stay untrusted. See `docs/pairing.md`.
 *
 * It is built to be reachable by strangers, so the cheap guards against abuse are here as well as
 * in account configuration ([#21](https://github.com/therebelrobot/patterncast/issues/21)):
 * a `RELAY_ENABLED` kill switch, an origin allow-list, a frame-size cap, a message rate limit, a
 * pairing window, and a per-room TURN cap.
 */

export interface Env extends TurnEnv {
  ROOMS: DurableObjectNamespace
  /** `"false"` refuses every upgrade and every TURN credential — the bill kill switch. */
  RELAY_ENABLED?: string
  /**
   * Comma-separated origins allowed to open a room or mint credentials. Unset (or empty) allows
   * any.
   *
   * A **soft, browser-only** filter: a non-browser client sends no `Origin` and gets through. It
   * keeps other sites from embedding the endpoint, not a determined attacker.
   */
  ALLOWED_ORIGINS?: string
}

/** `/room/<room>` — always the 24-character derivation of a code, never a name a client chose. */
const ROOM_PATH = /^\/room\/([0-9a-z]{24})$/

/** Where TURN credentials are minted on request. */
const TURN_PATH = '/turn'

/**
 * A cheap `GET` that answers whether this Worker is running at all.
 *
 * A failed WebSocket upgrade exposes no HTTP status to the client — a spent quota, a deploy, a
 * DNS failure and a room refusing a code all look identical from the browser. So when the handshake
 * fails the client asks here instead of guessing, and only blames the code if this answers healthy
 * ([#68](https://github.com/therebelrobot/patterncast/issues/68)).
 */
const HEALTH_PATH = '/health'

/** The room's internal route for reserving one credential; not reachable from outside the Worker. */
const TURN_RESERVE_PATH = '/__turn'

/** SDP and ICE candidates are small; anything larger is not signalling. */
const MAX_FRAME_BYTES = 64 * 1024

/** A room may relay this many messages per window before an abusive socket is closed. */
const RATE_WINDOW_MS = 10_000
const RATE_MAX_MESSAGES = 120

const PEER_JOINED: SignalMessage = { type: 'peer-joined' }
const PEER_LEFT: SignalMessage = { type: 'peer-left' }

/** One socket's message window. Stored on the socket so one peer cannot spend another's budget. */
interface RateWindow {
  readonly start: number
  readonly count: number
}

/**
 * Whether this socket may send one more frame in its own window.
 *
 * The counter lives in the socket's attachment rather than on the Durable Object: a room holds two
 * peers, and the object hibernates between messages, so a shared in-memory counter would both punish
 * the innocent peer for a flood and lose its place on wake. The attachment travels with the socket
 * through hibernation.
 */
function withinRateLimit(ws: WebSocket, now: number): boolean {
  const stored = ws.deserializeAttachment() as RateWindow | null
  const current: RateWindow =
    stored &&
    typeof stored.start === 'number' &&
    typeof stored.count === 'number' &&
    now - stored.start <= RATE_WINDOW_MS
      ? stored
      : { start: now, count: 0 }
  const next: RateWindow = { start: current.start, count: current.count + 1 }
  ws.serializeAttachment(next)
  return next.count <= RATE_MAX_MESSAGES
}

/**
 * One room. Uses the WebSocket Hibernation API: the object sleeps while clients stay connected and
 * wakes on a message, so an idle room costs nothing.
 *
 * Calling `accept()` instead of `acceptWebSocket()` would bill duration for the whole life of the
 * connection; do not.
 */
export class Room {
  private readonly ctx: DurableObjectState

  constructor(ctx: DurableObjectState, _env: Env) {
    this.ctx = ctx
  }

  async fetch(request: Request): Promise<Response> {
    // One credential per request, counted in the same record the alarm deletes. The Worker asks
    // here before it mints anything; the route is internal, so an outside caller cannot reach it.
    if (new URL(request.url).pathname === TURN_RESERVE_PATH) {
      const now = Date.now()
      const record = await this.ctx.storage.get<RoomRecord>(RECORD_KEY)
      const permitted = reserveTurn(record, this.ctx.getWebSockets().length, now)
      if (!permitted.ok) {
        return new Response(permitted.reason, { status: permitted.status })
      }
      await this.ctx.storage.put(RECORD_KEY, permitted.record)
      return new Response(null, { status: 204 })
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected a websocket upgrade', { status: 426 })
    }

    const now = Date.now()
    const record = await this.ctx.storage.get<RoomRecord>(RECORD_KEY)
    const existing = this.ctx.getWebSockets()
    const permitted = admit(record, existing.length, now)
    if (!permitted.ok) {
      return new Response(permitted.reason, { status: permitted.status })
    }

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    this.ctx.acceptWebSocket(server)
    for (const peer of existing) {
      peer.send(JSON.stringify(PEER_JOINED))
    }

    if (permitted.opensWindow) {
      await this.ctx.storage.put(RECORD_KEY, { openedAt: now })
      await this.ctx.storage.setAlarm(now + TICKET_TTL_MS)
    } else if (record) {
      // The second peer: the pairing is spent.
      await this.ctx.storage.put(RECORD_KEY, { ...record, pairedAt: now })
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  /** Relay every frame, unread, to the room's other sockets — after the abuse guards. */
  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    const bytes =
      typeof message === 'string'
        ? new TextEncoder().encode(message).byteLength
        : message.byteLength
    if (bytes > MAX_FRAME_BYTES) {
      ws.close(1009, 'frame too large')
      return
    }

    if (!withinRateLimit(ws, Date.now())) {
      ws.close(1008, 'rate limited')
      return
    }

    for (const peer of this.ctx.getWebSockets()) {
      if (peer === ws) continue
      try {
        peer.send(message)
      } catch {
        // The peer is going away; its own close handler turns the failure into a peer-left.
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    for (const peer of this.ctx.getWebSockets()) {
      if (peer === ws) continue
      try {
        peer.send(JSON.stringify(PEER_LEFT))
      } catch {
        // Already gone; nothing to tell.
      }
    }
    // A peer that vanished arrives as 1006, which cannot be sent back; echoing it throws.
    const frame = closeFrame(code, reason)
    try {
      ws.close(frame.code, frame.reason)
    } catch {
      // Already closed; the handshake is over either way.
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error')
    } catch {
      // Already closed.
    }
  }

  /** The end of the pairing window: the room forgets it ever existed. */
  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }
}

/** The kill switch, read the same way everywhere. `"false"` (any case) means the relay is off. */
function relayOn(env: Env): boolean {
  return (env.RELAY_ENABLED ?? '').toLowerCase() !== 'false'
}

/** Whether a request is allowed by the origin allow-list. No `Origin` (a non-browser) passes. */
function originAllowed(request: Request, allowed: string | undefined): boolean {
  const list = (allowed ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (list.length === 0) return true
  const origin = request.headers.get('Origin')
  if (!origin) return true
  return list.includes(origin)
}

/** CORS for the one endpoint a browser fetches cross-origin. Credentials are per request, not per user. */
function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin')
  return origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        Vary: 'Origin'
      }
    : {}
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!originAllowed(request, env.ALLOWED_ORIGINS)) {
      return new Response('forbidden', { status: 403 })
    }

    const url = new URL(request.url)

    // Health reports the relay's state rather than hiding behind it: a switched-off relay is a
    // working Worker with the door shut, and the caller needs to tell that from a dead one.
    if (url.pathname === HEALTH_PATH) {
      return Response.json(
        { ok: true, relay: relayOn(env) ? 'enabled' : 'disabled' },
        {
          // A cached health answer would outlive the outage it is meant to report.
          headers: { 'Cache-Control': 'no-store', ...corsHeaders(request) }
        }
      )
    }

    if (!relayOn(env)) {
      return new Response('relay disabled', { status: 503 })
    }

    if (url.pathname === TURN_PATH) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders(request) })
      }
      // A credential belongs to a pairing, not to whoever asks. The code names a room; the room
      // says whether it is live and has not spent its cap.
      const code = url.searchParams.get('code') ?? ''
      const turnRoom = await deriveRoom(code)
      if (!turnRoom) {
        return new Response('not a room', { status: 403, headers: corsHeaders(request) })
      }
      const reserved = await env.ROOMS.get(env.ROOMS.idFromName(turnRoom)).fetch(
        new Request(`https://room${TURN_RESERVE_PATH}`, { method: 'POST' })
      )
      if (!reserved.ok) {
        return new Response(await reserved.text(), {
          status: reserved.status,
          headers: corsHeaders(request)
        })
      }
      const servers = await iceServers(env)
      return Response.json(
        { iceServers: servers },
        {
          // Short-lived credentials: no shared cache should hold them.
          headers: { 'Cache-Control': 'no-store', ...corsHeaders(request) }
        }
      )
    }

    const room = ROOM_PATH.exec(url.pathname)?.[1]
    if (!room) return new Response('not found', { status: 404 })

    const code = url.searchParams.get('code') ?? ''
    if ((await deriveRoom(code)) !== room) {
      return new Response('not a room', { status: 403 })
    }

    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request)
  }
} satisfies ExportedHandler<Env>
