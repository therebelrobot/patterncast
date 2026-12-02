/**
 * Completing a close handshake.
 *
 * A Durable Object's `webSocketClose` is handed whatever code the peer sent — and a peer that
 * vanished (a closed tab, a dropped phone) arrives as **1006**, or **1005** if it sent no frame at
 * all. Both are reserved for exactly that situation and cannot be *sent*: echoing one throws
 * `InvalidStateError`, which fails the handler after it has already told the other peer. This
 * happened on every abrupt disconnect of the first pairing session and is invisible from the
 * browser; wrangler's log is where it showed.
 */

/** Reserved codes that describe a connection ending without a frame, and must never be echoed. */
const UNSENDABLE = new Set([1004, 1005, 1006, 1015])

/** A close reason is capped at 123 UTF-8 bytes by the WebSocket spec. */
const MAX_REASON_BYTES = 123

export interface CloseFrame {
  code?: number
  reason?: string
}

/** The frame to close with: the peer's code when it is sendable, otherwise a bare close. */
export function closeFrame(code: number, reason: string): CloseFrame {
  const sendable =
    Number.isInteger(code) && code >= 1000 && code <= 4999 && !UNSENDABLE.has(code)
  if (!sendable) return {}
  const trimmed = truncate(reason, MAX_REASON_BYTES)
  return trimmed ? { code, reason: trimmed } : { code }
}

/** Truncates on a character boundary, so a multi-byte character is never split in half. */
function truncate(text: string, bytes: number): string {
  let out = ''
  let used = 0
  for (const character of text) {
    const size = new TextEncoder().encode(character).length
    if (used + size > bytes) break
    out += character
    used += size
  }
  return out
}
