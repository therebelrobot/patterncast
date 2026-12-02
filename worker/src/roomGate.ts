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
}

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
