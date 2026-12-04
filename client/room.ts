import type { Role, SignalMessage } from '../shared/protocol'
import { deriveRoom } from '../shared/ticket'

/**
 * The room socket: one WebSocket to the signalling Worker, and the `hello` handshake that tells
 * the other device who is on the end.
 *
 * This module knows nothing about WebRTC. It carries `signal` frames between the two peers and
 * nothing else; `#7` hands it an offer and an answer. The Worker never reads them.
 */

export interface RoomEvents {
  /** The other device arrived or left. `joined` is also when each side re-sends its hello. */
  onPeer(event: 'joined' | 'left'): void
  /** The other device said who it is. Verified against the ticket by the caller, not here. */
  onHello(hello: { role: Role; fingerprint: string }): void
  /** An opaque signalling frame, already parsed. */
  onSignal?(payload: unknown): void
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
  send(message: SignalMessage): void
  close(): void
}

export interface ConnectOptions extends RoomEvents {
  signalUrl: string
  code: string
  role: Role
  fingerprint: string
}

/** Opens the room and sends its hello. Throws only if the code cannot name a room. */
export async function connectRoom(options: ConnectOptions): Promise<RoomSession> {
  const room = await deriveRoom(options.code)
  if (!room) throw new Error('That code is not a pairing code.')

  const base = options.signalUrl.replace(/\/+$/, '').replace(/^http/, 'ws')
  const socket = new WebSocket(`${base}/room/${room}?code=${encodeURIComponent(options.code)}`)

  const hello: SignalMessage = {
    type: 'hello',
    room,
    role: options.role,
    fingerprint: options.fingerprint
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
    switch (message.type) {
      case 'peer-joined':
        // The peer may have joined before our first hello reached anyone, so say it again.
        sendHello()
        options.onPeer('joined')
        break
      case 'peer-left':
        options.onPeer('left')
        break
      case 'hello':
        if (message.role !== 'rig' && message.role !== 'handheld') return
        if (typeof message.fingerprint !== 'string') return
        options.onHello({ role: message.role, fingerprint: message.fingerprint })
        break
      case 'signal':
        options.onSignal?.(message.payload)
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
    send(message) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    },
    close() {
      closed = true
      socket.close()
    }
  }
}
