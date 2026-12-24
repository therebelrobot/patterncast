import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STUN_ONLY,
  fetchIceServers,
  iceServersFrom,
  readEnvelope,
  transportLabel,
  transportOf
} from '../client/rtc'

/**
 * The parts of the peer connection that can be checked without one.
 *
 * A `RTCPeerConnection` needs a browser, so the connection itself is exercised by hand (and in the
 * two-tab run recorded in the PR). The envelope, the ICE-server response and the "is this direct or
 * relayed?" answer are all pure and belong here.
 */

type Stat = Record<string, unknown>
function report(stats: Array<[string, Stat]>): Array<[string, Stat]> {
  return stats
}

test('an offer and an answer round-trip their SDP', () => {
  assert.deepEqual(readEnvelope({ kind: 'offer', sdp: 'v=0' }), { kind: 'offer', sdp: 'v=0' })
  assert.deepEqual(readEnvelope({ kind: 'answer', sdp: 'v=0' }), { kind: 'answer', sdp: 'v=0' })
})

test('a candidate keeps its fields, and the end-of-candidates null is allowed', () => {
  const candidate = { candidate: 'candidate:1 1 udp 1 192.0.2.1 5000 typ host', sdpMid: '0' }
  assert.deepEqual(readEnvelope({ kind: 'candidate', candidate }), { kind: 'candidate', candidate })
  assert.deepEqual(readEnvelope({ kind: 'candidate', candidate: null }), {
    kind: 'candidate',
    candidate: null
  })
})

test('anything that is not an envelope is dropped, not half-read', () => {
  assert.equal(readEnvelope(null), null)
  assert.equal(readEnvelope('offer'), null)
  assert.equal(readEnvelope({ kind: 'offer' }), null)
  assert.equal(readEnvelope({ kind: 'answer', sdp: 42 }), null)
  assert.equal(readEnvelope({ kind: 'candidate', candidate: 'nope' }), null)
  assert.equal(readEnvelope({ kind: 'shutdown' }), null)
})

test('TURN is requested with the pairing code, and not at all without one', async () => {
  let called: string | null = null
  const fetchImpl = (async (input: RequestInfo | URL) => {
    called = String(input)
    return Response.json({ iceServers: [] })
  }) as typeof fetch

  // No code means no request: there is no room to mint for, and STUN is enough.
  assert.deepEqual(await fetchIceServers('https://signal.example', '', fetchImpl), [...STUN_ONLY])
  assert.equal(called, null)

  await fetchIceServers('https://signal.example/', 'ABC123', fetchImpl)
  assert.equal(called, 'https://signal.example/turn?code=ABC123')

  const denied = (async () => new Response('nope', { status: 403 })) as unknown as typeof fetch
  assert.deepEqual(
    await fetchIceServers('https://signal.example', 'ABC123', denied),
    [...STUN_ONLY]
  )
})

test('the Worker response becomes ICE servers, credentials included', () => {
  const parsed = iceServersFrom({
    iceServers: [
      { urls: ['stun:stun.cloudflare.com:3478'] },
      { urls: 'turn:turn.cloudflare.com:3478', username: 'u', credential: 'c' }
    ]
  })
  assert.deepEqual(parsed, [
    { urls: ['stun:stun.cloudflare.com:3478'] },
    { urls: 'turn:turn.cloudflare.com:3478', username: 'u', credential: 'c' }
  ])
})

test('a malformed ICE server is skipped, not passed to the browser', () => {
  const parsed = iceServersFrom({
    iceServers: [
      { urls: 42 },
      { urls: [] },
      { username: 'u', credential: 'c' },
      null,
      { urls: ['turn:x:3478'] }
    ]
  })
  assert.deepEqual(parsed, [{ urls: ['turn:x:3478'] }])
  assert.deepEqual(iceServersFrom(null), [])
  assert.deepEqual(iceServersFrom({}), [])

  // And a fallback exists that needs no server at all.
  assert.equal(STUN_ONLY.length, 1)
})

test('blank ICE urls are refused, but valid entries in the same list survive', () => {
  assert.deepEqual(iceServersFrom({ iceServers: [{ urls: '' }, { urls: '   ' }] }), [])
  assert.deepEqual(iceServersFrom({ iceServers: [{ urls: ['turn:x:3478', '', '  '] }] }), [
    { urls: ['turn:x:3478'] }
  ])
  assert.deepEqual(
    iceServersFrom({
      iceServers: [{ urls: ['', 'turn:x:3478'], username: 'u', credential: 'c' }]
    }),
    [{ urls: ['turn:x:3478'], username: 'u', credential: 'c' }]
  )
  // A usable string is handed on unchanged.
  assert.deepEqual(iceServersFrom({ iceServers: [{ urls: 'stun:s:3478' }] }), [
    { urls: 'stun:s:3478' }
  ])
})

test('a turn reply with no usable server still leaves STUN for the fallback', async () => {
  for (const body of [{ iceServers: [] }, { iceServers: [{ urls: '' }] }]) {
    const fetchImpl = (async () => Response.json(body)) as typeof fetch
    assert.deepEqual(await fetchIceServers('https://signal.example', 'ABC', fetchImpl), [
      ...STUN_ONLY
    ])
  }
})

test('a direct path is reported as direct', () => {
  const stats = report([
    ['pair', { type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'l', remoteCandidateId: 'r' }],
    ['l', { type: 'local-candidate', candidateType: 'host' }],
    ['r', { type: 'remote-candidate', candidateType: 'srflx' }]
  ])
  assert.equal(transportOf(stats), 'direct')
  assert.equal(transportLabel('direct'), 'Direct connection')
})

test('one relayed end makes the whole path relayed', () => {
  const stats = report([
    ['pair', { type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'l', remoteCandidateId: 'r' }],
    ['l', { type: 'local-candidate', candidateType: 'host' }],
    ['r', { type: 'remote-candidate', candidateType: 'relay' }]
  ])
  assert.equal(transportOf(stats), 'relay')
  assert.equal(transportLabel('relay'), 'Relayed through TURN')
})

test('a non-nominated pair is only used when nothing better succeeded', () => {
  const stats = report([
    ['a', { type: 'candidate-pair', state: 'failed', localCandidateId: 'l', remoteCandidateId: 'r' }],
    ['b', { type: 'candidate-pair', state: 'succeeded', nominated: false, localCandidateId: 'l', remoteCandidateId: 'r' }],
    ['l', { type: 'local-candidate', candidateType: 'host' }],
    ['r', { type: 'remote-candidate', candidateType: 'host' }]
  ])
  assert.equal(transportOf(stats), 'direct')
})

test('the transport stat names the selected pair, not the first succeeded one', () => {
  const stats = report([
    ['pair-relay', { type: 'candidate-pair', state: 'succeeded', nominated: false, localCandidateId: 'l1', remoteCandidateId: 'r1' }],
    ['pair-direct', { type: 'candidate-pair', state: 'succeeded', nominated: false, localCandidateId: 'l2', remoteCandidateId: 'r2' }],
    ['l1', { type: 'local-candidate', candidateType: 'relay' }],
    ['r1', { type: 'remote-candidate', candidateType: 'relay' }],
    ['l2', { type: 'local-candidate', candidateType: 'host' }],
    ['r2', { type: 'remote-candidate', candidateType: 'host' }],
    ['t', { type: 'transport', selectedCandidatePairId: 'pair-direct' }]
  ])
  assert.equal(transportOf(stats), 'direct')
})

test('a selected pair with a relayed end is still relayed', () => {
  const stats = report([
    ['pair-direct', { type: 'candidate-pair', state: 'succeeded', nominated: false, localCandidateId: 'l1', remoteCandidateId: 'r1' }],
    ['pair-relay', { type: 'candidate-pair', state: 'succeeded', nominated: false, localCandidateId: 'l2', remoteCandidateId: 'r2' }],
    ['l1', { type: 'local-candidate', candidateType: 'host' }],
    ['r1', { type: 'remote-candidate', candidateType: 'host' }],
    ['l2', { type: 'local-candidate', candidateType: 'host' }],
    ['r2', { type: 'remote-candidate', candidateType: 'relay' }],
    ['t', { type: 'transport', selectedCandidatePairId: 'pair-relay' }]
  ])
  assert.equal(transportOf(stats), 'relay')
})

test('a stale selected-pair id falls back to the succeeded pair', () => {
  const stats = report([
    ['pair', { type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'l', remoteCandidateId: 'r' }],
    ['l', { type: 'local-candidate', candidateType: 'host' }],
    ['r', { type: 'remote-candidate', candidateType: 'host' }],
    ['t', { type: 'transport', selectedCandidatePairId: 'pair-gone' }]
  ])
  assert.equal(transportOf(stats), 'direct')
})

test('with no pair yet, the path is unknown rather than guessed', () => {
  assert.equal(transportOf([]), 'unknown')
  assert.equal(transportOf(report([['t', { type: 'transport' }]])), 'unknown')
  assert.equal(transportLabel('unknown'), 'Checking the path…')

  // A pair whose candidates are missing is not evidence either.
  assert.equal(
    transportOf(report([['p', { type: 'candidate-pair', state: 'succeeded', nominated: true }]])),
    'unknown'
  )
})
