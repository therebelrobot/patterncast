import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Role } from '../../shared/protocol'
import { TICKET_TTL_MS } from '../../shared/ticket'
import { MAX_PEERS, MAX_TURN_MINTS_PER_ROOM, WAIT_FOR_PAIR, admit, reserveTurn } from '../src/roomGate'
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

const PAIR: readonly Role[] = ['rig', 'handheld']
const ALL: readonly Role[] = ['rig', 'handheld', 'desktop']

test('an empty room opens its window on the rig first join', () => {
  assert.deepEqual(admit(undefined, [], 'rig', OPENED), { ok: true, opensWindow: true })
})

test('a handheld or desktop cannot open a room before the rig', () => {
  for (const role of ['handheld', 'desktop'] as const) {
    assert.deepEqual(admit(undefined, [], role, OPENED), {
      ok: false,
      status: 409,
      reason: 'wait for the rig to open the room'
    })
  }
})

test('the handheld joins the rig and spends the pairing', () => {
  assert.deepEqual(admit(opened(), ['rig'], 'handheld', OPENED + 1), {
    ok: true,
    opensWindow: false
  })
})

test('a handheld cannot join before the rig is connected', () => {
  assert.deepEqual(admit(opened(), [], 'handheld', OPENED + 1), {
    ok: false,
    status: 409,
    reason: 'wait for the rig to open the room'
  })
})

test('a desktop joins a paired room once, and does not change the record', () => {
  const paired = opened({ pairedAt: OPENED + 50 })
  assert.deepEqual(admit(paired, PAIR, 'desktop', OPENED + 100), {
    ok: true,
    opensWindow: false
  })
})

test('a desktop joining before the pair exists is refused', () => {
  assert.deepEqual(admit(opened(), ['rig'], 'desktop', OPENED + 50), {
    ok: false,
    status: 409,
    reason: WAIT_FOR_PAIR
  })
  const paired = opened({ pairedAt: OPENED + 50 })
  assert.deepEqual(admit(paired, ['rig'], 'desktop', OPENED + 100), {
    ok: false,
    status: 409,
    reason: WAIT_FOR_PAIR
  })
  assert.deepEqual(admit(paired, ['handheld'], 'desktop', OPENED + 100), {
    ok: false,
    status: 409,
    reason: WAIT_FOR_PAIR
  })
  assert.deepEqual(admit(paired, [], 'desktop', OPENED + 100), {
    ok: false,
    status: 409,
    reason: WAIT_FOR_PAIR
  })
})

test('a fourth peer is refused as a full room', () => {
  const paired = opened({ pairedAt: OPENED + 50 })
  assert.deepEqual(admit(paired, ALL, 'desktop', OPENED + 100), {
    ok: false,
    status: 409,
    reason: 'room is full'
  })
  assert.equal(MAX_PEERS, 3)
})

test('a second socket of a role already connected is refused', () => {
  const paired = opened({ pairedAt: OPENED + 50 })
  assert.deepEqual(admit(paired, PAIR, 'rig', OPENED + 100), {
    ok: false,
    status: 409,
    reason: 'room is full'
  })
  assert.deepEqual(admit(paired, PAIR, 'handheld', OPENED + 100), {
    ok: false,
    status: 409,
    reason: 'room is full'
  })
  assert.deepEqual(admit(paired, ['rig', 'desktop'], 'desktop', OPENED + 100), {
    ok: false,
    status: 409,
    reason: 'room is full'
  })
})

test('a desktop that leaves may rejoin while the pair is still connected', () => {
  const paired = opened({ pairedAt: OPENED + 50 })
  // After the desktop leaves, only the paired rig and handheld remain.
  assert.deepEqual(admit(paired, PAIR, 'desktop', OPENED + 200), {
    ok: true,
    opensWindow: false
  })
})

test('a paired room admits no new rig or handheld, even when empty', () => {
  const paired = opened({ pairedAt: OPENED + 50 })
  for (const role of ['rig', 'handheld'] as const) {
    for (const present of [[], ['rig'], ['handheld']] as readonly Role[][]) {
      if (present.includes(role)) continue
      assert.deepEqual(admit(paired, present, role, OPENED + 100), {
        ok: false,
        status: 409,
        reason: 'room already paired'
      })
    }
  }
})

test('a rig may rejoin only while the room is unpaired and empty', () => {
  assert.deepEqual(admit(opened(), [], 'rig', OPENED + 10), { ok: true, opensWindow: false })
  assert.deepEqual(admit(opened(), ['rig'], 'rig', OPENED + 10), {
    ok: false,
    status: 409,
    reason: 'room is full'
  })
})

test('the window closes ten minutes after the first join, whoever is still connected', () => {
  const justOpen = opened()
  assert.equal(admit(justOpen, [], 'rig', OPENED + TICKET_TTL_MS - 1).ok, true)
  assert.deepEqual(admit(justOpen, [], 'rig', OPENED + TICKET_TTL_MS), {
    ok: false,
    status: 410,
    reason: 'pairing window closed'
  })
  const paired = opened({ pairedAt: OPENED + 50 })
  assert.deepEqual(admit(paired, PAIR, 'desktop', OPENED + TICKET_TTL_MS), {
    ok: false,
    status: 410,
    reason: 'pairing window closed'
  })
})

test('a device clock cannot extend the window, because the decision takes the Worker clock', () => {
  // A peer arriving with a wildly wrong clock is not consulted here at all.
  const justOpen = opened()
  assert.equal(admit(justOpen, [], 'rig', OPENED + TICKET_TTL_MS * 10).ok, false)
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

test('expiry is checked before the pairing mark, so a closed room says so', () => {
  const both = opened({ pairedAt: OPENED + 50 })
  const late = admit(both, [], 'rig', OPENED + TICKET_TTL_MS)
  assert.equal(late.ok, false)
  assert.equal(late.ok ? 0 : late.status, 410)
})
