import type { Role } from '../../shared/protocol'
import { TICKET_TTL_MS } from '../../shared/ticket'

/**
 * Whether a room may admit another peer.
 *
 * Split out of the Durable Object so the rules that matter — the window, the single pairing, the
 * three-peer cap and the one-per-role slots — can be tested against a clock instead of only
 * through a live runtime.
 */

/** One rig, one handheld and one desktop: three sockets, and no fourth. */
export const MAX_PEERS = 3

/** The roles a room admits, at most one of each. */
export const ROLES: readonly Role[] = ['rig', 'handheld', 'desktop']

/**
 * The only thing a room keeps: when it opened, and when it paired.
 *
 * It is in storage rather than memory because hibernation would drop a field, and it is deleted by
 * an alarm at the end of the pairing window, so nothing outlives the room. Two timestamps — not a
 * code, a fingerprint, a frame or a user. Which roles are connected is socket state on each
 * WebSocket's attachment, gone when the socket closes.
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

/** The message a desktop gets when it joins before the pair exists or after either peer left. */
export const WAIT_FOR_PAIR =
  'Wait until the rig and handheld are connected, then join with their code.'

/**
 * Whether `joining` may enter a room whose currently connected roles are `present`.
 *
 * Rules (see `docs/third-desktop.md`, Decision 4):
 * - the window opens on the rig's first join and never moves;
 * - a room admits at most one of each role, and at most three sockets;
 * - the handheld joins only after the rig, and spends the pairing (`pairedAt`);
 * - a desktop joins only while the pair is connected, and never changes the record;
 * - a peer that leaves does not reopen a paired room to a new rig or handheld.
 */
export function admit(
  record: RoomRecord | undefined,
  present: readonly Role[],
  joining: Role,
  now: number
): Admission {
  // The window opens on the rig's first join and does not move. A device with a wrong clock cannot
  // extend it, because the clock here is the Worker's.
  if (record && now - record.openedAt >= TICKET_TTL_MS) {
    return { ok: false, status: 410, reason: 'pairing window closed' }
  }

  const has = (role: Role): boolean => present.includes(role)

  if (!record) {
    // Only the rig opens a room. Anything else arriving first has no window to join.
    if (joining !== 'rig') {
      return { ok: false, status: 409, reason: 'wait for the rig to open the room' }
    }
    return { ok: true, opensWindow: true }
  }

  if (present.length >= MAX_PEERS) {
    return { ok: false, status: 409, reason: 'room is full' }
  }
  // One of each role: a second socket claiming a role already present is refused as a full room.
  if (has(joining)) {
    return { ok: false, status: 409, reason: 'room is full' }
  }

  if (record.pairedAt !== undefined) {
    if (joining === 'desktop') {
      if (!has('rig') || !has('handheld')) {
        return { ok: false, status: 409, reason: WAIT_FOR_PAIR }
      }
      return { ok: true, opensWindow: false }
    }
    return { ok: false, status: 409, reason: 'room already paired' }
  }

  // The window is open but the room has not paired yet.
  if (joining === 'rig') {
    // The rig may rejoin while the room is still unpaired, but not beside another peer.
    if (present.length > 0) return { ok: false, status: 409, reason: 'room is full' }
    return { ok: true, opensWindow: false }
  }
  if (joining === 'handheld') {
    if (!has('rig')) return { ok: false, status: 409, reason: 'wait for the rig to open the room' }
    return { ok: true, opensWindow: false }
  }
  return { ok: false, status: 409, reason: WAIT_FOR_PAIR }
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
