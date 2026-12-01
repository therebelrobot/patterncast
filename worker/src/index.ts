import type { SignalMessage } from '../../shared/protocol'

/**
 * The signalling Worker.
 *
 * Its whole job is to let two devices find each other and exchange SDP/ICE, then get out of the
 * way. It **never reads a frame** — it forwards every message verbatim to the room's other socket,
 * and emits bare presence notices from connection events. It holds no state that outlives a room:
 * the only thing a room knows is which sockets are connected, and when the last one closes there is
 * nothing left.
 *
 * It is built to be reachable by strangers, so the cheap guards against abuse are here as well as
 * in account configuration ([#21](https://github.com/therebelrobot/patterncast/issues/21)):
 * a `RELAY_ENABLED` kill switch, an origin allow-list, a frame-size cap, a message rate limit, and
 * a minimum room-name length — see the constants below.
 *
 * Authentication is not done here. The pairing ticket (room + code + the rig's DTLS fingerprint) is
 * checked by the two devices themselves, out of band, so this server can stay untrusted.
 */

export interface Env {
  ROOMS: DurableObjectNamespace
  /** `"false"` refuses every upgrade — the bill kill switch. Unset means enabled. */
  RELAY_ENABLED?: string
  /**
   * Comma-separated origins allowed to open a room. Unset (or empty) allows any.
   *
   * A **soft, browser-only** filter: a non-browser client sends no `Origin` and gets through. It
   * keeps other sites from embedding the endpoint, not a determined attacker.
   */
  ALLOWED_ORIGINS?: string
}

/** `/room/<id>` — a high-entropy, URL-safe room name, so rooms cannot be guessed or squatted. */
const ROOM_PATH = /^\/room\/([A-Za-z0-9_-]{16,64})$/

/** A rig and a handheld: two sockets, and no third. */
const MAX_PEERS = 2

/** SDP and ICE candidates are small; anything larger is not signalling. */
const MAX_FRAME_BYTES = 64 * 1024

/** A room may relay this many messages per window before an abusive socket is closed. */
const RATE_WINDOW_MS = 10_000
const RATE_MAX_MESSAGES = 120

const PEER_JOINED: SignalMessage = { type: 'peer-joined' }
const PEER_LEFT: SignalMessage = { type: 'peer-left' }

/**
 * One room. Uses the WebSocket Hibernation API: the object sleeps while clients stay connected and
 * wakes on a message, so an idle room costs nothing. Because it keeps no references between calls
 * and writes no storage, there is nothing to expire — the room is the sockets, and it is over when
 * they are.
 *
 * Calling `accept()` instead of `acceptWebSocket()` would bill duration for the whole life of the
 * connection; do not.
 */
export class Room {
  private readonly ctx: DurableObjectState
  private windowStart = 0
  private windowCount = 0

  constructor(ctx: DurableObjectState, _env: Env) {
    this.ctx = ctx
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected a websocket upgrade', { status: 426 })
    }

    const existing = this.ctx.getWebSockets()
    if (existing.length >= MAX_PEERS) {
      return new Response('room is full', { status: 409 })
    }

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    this.ctx.acceptWebSocket(server)
    for (const peer of existing) {
      peer.send(JSON.stringify(PEER_JOINED))
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  /** Relay every frame, unread, to the room's other sockets — after the abuse guards. */
  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    const bytes = typeof message === 'string' ? message.length : message.byteLength
    if (bytes > MAX_FRAME_BYTES) {
      ws.close(1009, 'frame too large')
      return
    }

    const now = Date.now()
    if (now - this.windowStart > RATE_WINDOW_MS) {
      this.windowStart = now
      this.windowCount = 0
    }
    this.windowCount += 1
    if (this.windowCount > RATE_MAX_MESSAGES) {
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
    ws.close(code, reason)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error')
    } catch {
      // Already closed.
    }
  }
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if ((env.RELAY_ENABLED ?? '').toLowerCase() === 'false') {
      return new Response('relay disabled', { status: 503 })
    }
    if (!originAllowed(request, env.ALLOWED_ORIGINS)) {
      return new Response('forbidden', { status: 403 })
    }

    const match = ROOM_PATH.exec(new URL(request.url).pathname)
    const room = match?.[1]
    if (!room) return new Response('not found', { status: 404 })

    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request)
  }
} satisfies ExportedHandler<Env>
