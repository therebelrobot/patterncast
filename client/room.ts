import type { Role, SignalMessage } from '../shared/protocol'
import { deriveRoom } from '../shared/ticket'

/**
 * The room socket: one WebSocket to the signalling Worker, and the `hello` handshake that tells
 * the other devices who is on the end.
 *
 * This module knows nothing about WebRTC. It carries addressed `signal` frames between peers and
 * nothing else; the Worker routes them on the top-level `to` peer id and never reads their
 * payloads.
 */

/** A peer notice: which role and which per-session peer id joined or left. */
export interface PeerNotice {
  readonly role: Role
  readonly peer: string
}

export interface RoomEvents {
  /** Another device arrived or left. `joined` is also when each side re-sends its hello. */
  onPeer(event: 'joined' | 'left', notice: PeerNotice): void
  /** Another device said who it is. Verified against the ticket by the caller, not here. */
  onHello(hello: { role: Role; fingerprint: string; peer: string }): void
  /** An opaque signalling frame, already parsed, and the peer id the Worker stamped on it. */
  onSignal?(payload: unknown, from: string | null): void
  /** The socket is gone, with a reason fit to show a person. */
  onClosed(reason: string): void
  /**
   * The handshake never completed. The browser hides why — a dead Worker, a spent quota and a room
   * refusing a code all look the same — so the caller owns the outcome and asks `/health` before
   * blaming anything (`client/signalling.ts`). Once this fires, the socket's own `close` says
   * nothing more.
   */
  onUnreachable(): void
}

export interface RoomSession {
  /** This socket's per-session routing id; gone when the socket closes. */
  readonly peer: string
  send(message: SignalMessage): void
  close(): void
}

export interface ConnectOptions extends RoomEvents {
  signalUrl: string
  code: string
  role: Role
  fingerprint: string
  /** Override the random per-session peer id (tests use this). */
  peer?: string
}

function isRole(value: unknown): value is Role {
  return value === 'rig' || value === 'handheld' || value === 'desktop'
}

function randomPeerId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Opens the room and sends its hello. Throws only if the code cannot name a room. */
export async function connectRoom(options: ConnectOptions): Promise<RoomSession> {
  const room = await deriveRoom(options.code)
  if (!room) throw new Error('That code is not a pairing code.')

  const peer = options.peer ?? randomPeerId()
  const base = options.signalUrl.replace(/\/+$/, '').replace(/^http/, 'ws')
  const socket = new WebSocket(
    `${base}/room/${room}?code=${encodeURIComponent(options.code)}&role=${options.role}&peer=${encodeURIComponent(peer)}`
  )

  const hello: SignalMessage = {
    type: 'hello',
    room,
    role: options.role,
    fingerprint: options.fingerprint,
    peer
  }

  const sendHello = (): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(hello))
  }

  let opened = false
  socket.addEventListener('open', () => {
    opened = true
    sendHello()
  })

  socket.addEventListener('message', (event) => {
    let message: SignalMessage
    try {
      message = JSON.parse(String(event.data)) as SignalMessage
    } catch {
      return
    }
    if (!message || typeof message !== 'object') return
    switch (message.type) {
      case 'peer-joined':
        // The peer may have joined before our first hello reached anyone, so say it again.
        sendHello()
        options.onPeer('joined', {
          // Old test doubles omit the role; treat a bare notice as the rig joining, as before.
          role: isRole(message.role) ? message.role : 'rig',
          peer: typeof message.peer === 'string' ? message.peer : ''
        })
        break
      case 'peer-left':
        options.onPeer('left', {
          role: isRole(message.role) ? message.role : 'rig',
          peer: typeof message.peer === 'string' ? message.peer : ''
        })
        break
      case 'hello':
        if (!isRole(message.role)) return
        if (typeof message.fingerprint !== 'string') return
        options.onHello({
          role: message.role,
          fingerprint: message.fingerprint,
          peer: typeof message.peer === 'string' ? message.peer : ''
        })
        break
      case 'signal':
        options.onSignal?.(
          message.payload,
          typeof message.from === 'string' ? message.from : null
        )
        break
      case 'error':
        options.onClosed(message.reason)
        break
    }
  })

  let closed = false
  const reportClosed = (reason: string): void => {
    if (closed) return
    closed = true
    options.onClosed(reason)
  }

  // A socket that opened and then closed was a working room that dropped: say that. A socket that
  // never opened could be anything — a dead Worker, a spent quota, a refused code — so the caller
  // decides. Browsers disagree on whether a failed handshake emits `error`, `close`, or both.
  const unreachable = (): void => {
    if (closed) return
    closed = true
    options.onUnreachable()
  }

  socket.addEventListener('close', () => {
    if (opened) reportClosed('The connection to the pairing room closed.')
    else unreachable()
  })
  socket.addEventListener('error', () => {
    if (opened) reportClosed('The connection to the pairing room closed.')
    else unreachable()
  })

  return {
    peer,
    send(message) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    },
    close() {
      closed = true
      socket.close()
    }
  }
}
