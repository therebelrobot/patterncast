import { TICKET_TTL_MS } from '../../shared/ticket'

/**
 * Whether a room may admit another peer.
 *
 * Split out of the Durable Object so the rules that matter — the window, the single pairing, the
 * two-peer cap — can be tested against a clock instead of only through a live runtime.
 */

/** A rig and a handheld: two sockets, and no third. */
export const MAX_PEERS = 2

/**
 * The only thing a room keeps: when it opened, and when it paired.
 *
 * It is in storage rather than memory because hibernation would drop a field, and it is deleted by
 * an alarm at the end of the pairing window, so nothing outlives the room. Two timestamps — not a
 * code, a fingerprint, a frame or a user.
 */
export interface RoomRecord {
  openedAt: number
  pairedAt?: number
  /** TURN credentials minted for this room in its window. Deleted with the record by the alarm. */
  turnMints?: number
}

/**
 * How many TURN credentials one room may mint in its ten-minute window.
 *
 * A pair needs one each; the rest is headroom for a retry. The cap is the difference between a
 * pairing and an open relay billed per GB — see [#33](https://github.com/therebelrobot/patterncast/issues/33).
 */
export const MAX_TURN_MINTS_PER_ROOM = 4

export const RECORD_KEY = 'pairing'

export type Admission =
  | { ok: true; opensWindow: boolean }
  | { ok: false; status: number; reason: string }

export function admit(record: RoomRecord | undefined, peers: number, now: number): Admission {
  // The window opens on the rig's first join and does not move. A device with a wrong clock cannot
  // extend it, because the clock here is the Worker's.
  if (record && now - record.openedAt >= TICKET_TTL_MS) {
    return { ok: false, status: 410, reason: 'pairing window closed' }
  }
  // One rig and one handheld, once. A peer that leaves does not reopen the room: re-pairing is a
  // new code, which is also what makes "single use" mean something.
  if (record?.pairedAt !== undefined) {
    return { ok: false, status: 409, reason: 'room already paired' }
  }
  if (peers >= MAX_PEERS) {
    return { ok: false, status: 409, reason: 'room is full' }
  }
  return { ok: true, opensWindow: record === undefined }
}

export type TurnReservation =
  | { ok: true; record: RoomRecord }
  | { ok: false; status: number; reason: string }

/**
 * Whether this room may mint one more TURN credential, and the record to store if it may.
 *
 * A credential is only minted for a room someone is actually in. Without the `peers` check a room
 * that has paired and emptied would keep minting until its window closed, which is the relay
 * abuse [#21](https://github.com/therebelrobot/patterncast/issues/21) exists to stop.
 */
export function reserveTurn(
  record: RoomRecord | undefined,
  peers: number,
  now: number
): TurnReservation {
  if (!record) return { ok: false, status: 403, reason: 'not a live room' }
  if (now - record.openedAt >= TICKET_TTL_MS) {
    return { ok: false, status: 410, reason: 'pairing window closed' }
  }
  if (peers < 1) return { ok: false, status: 403, reason: 'no peer in the room' }
  const minted = record.turnMints ?? 0
  if (minted >= MAX_TURN_MINTS_PER_ROOM) {
    return { ok: false, status: 429, reason: 'turn credential cap reached' }
  }
  return { ok: true, record: { ...record, turnMints: minted + 1 } }
}
