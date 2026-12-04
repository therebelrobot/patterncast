import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TICKET_TTL_MS } from '../../shared/ticket'
import { MAX_PEERS, MAX_TURN_MINTS_PER_ROOM, admit, reserveTurn } from '../src/roomGate'
import type { RoomRecord } from '../src/roomGate'

/**
 * The room's admission rules, against a clock rather than a waiting room.
 *
 * The Worker's own test exercises the live path; a ten-minute expiry is not something to sit
 * through in CI, so the rule itself lives here where it can be given any `now`.
 */

const OPENED = 1_000_000

function opened(extra: Partial<RoomRecord> = {}): RoomRecord {
  return { openedAt: OPENED, ...extra }
}

test('an empty room opens its window on the first join', () => {
  assert.deepEqual(admit(undefined, 0, OPENED), { ok: true, opensWindow: true })
})

test('the second peer is admitted, and spends the pairing', () => {
  assert.deepEqual(admit(opened(), 1, OPENED + 1), { ok: true, opensWindow: false })
})

test('a room that has paired admits nobody else, even when empty', () => {
  const paired = opened({ pairedAt: OPENED + 50 })
  assert.deepEqual(admit(paired, 0, OPENED + 100), {
    ok: false,
    status: 409,
    reason: 'room already paired'
  })
  assert.deepEqual(admit(paired, 1, OPENED + 100), {
    ok: false,
    status: 409,
    reason: 'room already paired'
  })
})

test('the window closes ten minutes after the first join, whoever is still connected', () => {
  const justOpen = opened()
  assert.equal(admit(justOpen, 0, OPENED + TICKET_TTL_MS - 1).ok, true)
  assert.deepEqual(admit(justOpen, 0, OPENED + TICKET_TTL_MS), {
    ok: false,
    status: 410,
    reason: 'pairing window closed'
  })
})

test('a device clock cannot extend the window, because the decision takes the Worker clock', () => {
  // A peer arriving with a wildly wrong clock is not consulted here at all.
  const justOpen = opened()
  assert.equal(admit(justOpen, 0, OPENED + TICKET_TTL_MS * 10).ok, false)
})

test('a TURN credential needs a live room with a peer in it', () => {
  assert.deepEqual(reserveTurn(undefined, 1, OPENED), {
    ok: false,
    status: 403,
    reason: 'not a live room'
  })
  assert.deepEqual(reserveTurn(opened(), 0, OPENED + 1), {
    ok: false,
    status: 403,
    reason: 'no peer in the room'
  })
  assert.deepEqual(reserveTurn(opened(), 1, OPENED + TICKET_TTL_MS), {
    ok: false,
    status: 410,
    reason: 'pairing window closed'
  })
})

test('a room may mint a few credentials, then the cap refuses', () => {
  let record: RoomRecord | undefined = opened()
  for (let mint = 0; mint < MAX_TURN_MINTS_PER_ROOM; mint += 1) {
    const permitted = reserveTurn(record, 1, OPENED + 1)
    assert.equal(permitted.ok, true)
    if (permitted.ok) record = permitted.record
  }
  assert.equal(record?.turnMints, MAX_TURN_MINTS_PER_ROOM)
  assert.deepEqual(reserveTurn(record, 1, OPENED + 1), {
    ok: false,
    status: 429,
    reason: 'turn credential cap reached'
  })
})

test('a room with two sockets is full even before it is marked paired', () => {
  assert.deepEqual(admit(opened(), MAX_PEERS, OPENED + 1), {
    ok: false,
    status: 409,
    reason: 'room is full'
  })
})

test('expiry is checked before the pairing mark, so a closed room says so', () => {
  const both = opened({ pairedAt: OPENED + 50 })
  const late = admit(both, 0, OPENED + TICKET_TTL_MS)
  assert.equal(late.ok, false)
  assert.equal(late.ok ? 0 : late.status, 410)
})
