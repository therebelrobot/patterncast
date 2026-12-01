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
 * Authentication is not done here. The pairing ticket (room + code + the rig's DTLS fingerprint) is
 * checked by the two devices themselves, out of band, so this server can stay untrusted.
 */

export interface Env {
  ROOMS: DurableObjectNamespace
}

/** `/room/<id>` — a URL-safe room name, up to 64 characters. */
const ROOM_PATH = /^\/room\/([A-Za-z0-9_-]{1,64})$/

/** A rig and a handheld: two sockets, and no third. */
const MAX_PEERS = 2

const PEER_JOINED: SignalMessage = { type: 'peer-joined' }
const PEER_LEFT: SignalMessage = { type: 'peer-left' }

/**
 * One room. Uses the WebSocket Hibernation API: the object sleeps while clients stay connected and
 * wakes on a message, so an idle room costs nothing. Because it keeps no references between calls
 * and writes no storage, there is nothing to expire — the room is the sockets, and it is over when
 * they are.
 */
export class Room {
  private readonly ctx: DurableObjectState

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

  /** Relay every frame, unread, to the room's other sockets. */
  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const match = ROOM_PATH.exec(new URL(request.url).pathname)
    const room = match?.[1]
    if (!room) return new Response('not found', { status: 404 })

    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request)
  }
} satisfies ExportedHandler<Env>
