/**
 * The signalling Worker.
 *
 * Its whole job is to let two devices find each other and exchange SDP/ICE, then get out of
 * the way. It never parses the payload and holds no state that outlives a room.
 *
 * Authentication is not done here. The pairing ticket (room + code + the rig's DTLS
 * fingerprint) is checked by the two devices themselves, out of band, so this server can stay
 * untrusted.
 */

export interface Env {
  ROOMS: DurableObjectNamespace
}

const ROOM_PATH = /^\/room\/([A-Za-z0-9_-]{1,64})$/

/**
 * One room. Uses the WebSocket Hibernation API: the object sleeps while clients stay
 * connected, and wakes on a message, so an idle room costs nothing.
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

    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Relay every message to the room's other sockets, unread. */
  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    for (const peer of this.ctx.getWebSockets()) {
      if (peer !== ws) peer.send(message)
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    ws.close(code, reason)
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const match = ROOM_PATH.exec(new URL(request.url).pathname)
    if (!match) return new Response('not found', { status: 404 })

    const room = match[1]
    if (!room) return new Response('not found', { status: 404 })

    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request)
  }
}
