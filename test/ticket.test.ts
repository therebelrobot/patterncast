import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  TICKET_TTL_MS,
  buildPairLink,
  deriveRoom,
  fingerprintsInSdp,
  formatCode,
  generateCode,
  normaliseCode,
  normaliseFingerprint,
  parsePairLink,
  sameFingerprint,
  sdpMatchesFingerprint,
  shortFingerprint
} from '../shared/ticket'
import type { PairingTicket } from '../shared/protocol'

/** A well-formed SHA-256 fingerprint, as SDP writes it. */
const FINGERPRINT =
  'ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89'.toUpperCase()

test('a code is twelve unambiguous characters', () => {
  for (let i = 0; i < 200; i += 1) {
    const code = generateCode()
    assert.equal(code.length, CODE_LENGTH)
    for (const character of code) assert.ok(CODE_ALPHABET.includes(character), character)
  }
  assert.equal(new Set(Array.from({ length: 500 }, () => generateCode())).size, 500)
})

test('the code alphabet leaves out what a person misreads', () => {
  for (const character of 'ILOU') assert.ok(!CODE_ALPHABET.includes(character))
})

test('a typed code is normalised the way Crockford says', () => {
  assert.equal(normaliseCode('4f7-k2m-9xb-q5r'), '4F7K2M9XBQ5R')
  assert.equal(normaliseCode(' 4F7 K2M 9XB Q5R '), '4F7K2M9XBQ5R')
  assert.equal(normaliseCode('4F7K2M9XBQ5I'), '4F7K2M9XBQ51')
  assert.equal(normaliseCode('4F7K2M9XBQ5L'), '4F7K2M9XBQ51')
  assert.equal(normaliseCode('4F7K2M9XBQ5O'), '4F7K2M9XBQ50')
  assert.equal(normaliseCode('4F7K2M9XBQ5U'), '4F7K2M9XBQ5V')
})

test('a wrong length or a character outside the alphabet is not a code', () => {
  assert.equal(normaliseCode('4F7K2M9XBQ5'), null)
  assert.equal(normaliseCode('4F7K2M9XBQ5RR'), null)
  assert.equal(normaliseCode(''), null)
  assert.equal(normaliseCode('4F7K2M9XBQ5-'), null)
})

test('formatting groups a code for reading aloud and survives a round trip', () => {
  assert.equal(formatCode('4F7K2M9XBQ5R'), '4F7-K2M-9XB-Q5R')
  assert.equal(normaliseCode(formatCode('4F7K2M9XBQ5R')), '4F7K2M9XBQ5R')
  assert.equal(formatCode('nope'), 'nope')
})

test('a room is the deterministic, 24-character derivation of a code', async () => {
  const code = '4F7K2M9XBQ5R'
  const room = await deriveRoom(code)
  assert.equal(room, 'y9hmv7w5hc3x9t7th0ypaxde')
  assert.match(room ?? '', /^[0-9a-z]{24}$/)
  // Repeated derivation and a messy spelling of the same code name the same room.
  assert.equal(await deriveRoom('4F7K2M9XBQ5R'), room)
  assert.equal(await deriveRoom('4f7-k2m-9xb-q5r'), room)
})

test('different codes name different rooms, and a non-code names none', async () => {
  const rooms = new Set(
    await Promise.all(Array.from({ length: 100 }, (_, i) => deriveRoom(formatCode(String(i).padStart(12, '0')))))
  )
  assert.equal(rooms.size, 100)
  assert.equal(await deriveRoom('not-a-code'), null)
})

test('the code is 60 bits', () => {
  assert.equal(CODE_LENGTH * Math.log2(CODE_ALPHABET.length), 60)
  // Ten minutes, measured from the rig's first join by the Worker.
  assert.equal(TICKET_TTL_MS, 10 * 60 * 1000)
})

test('a fingerprint is normalised regardless of case or the algorithm prefix', () => {
  assert.equal(normaliseFingerprint(FINGERPRINT.toLowerCase()), FINGERPRINT)
  assert.equal(normaliseFingerprint(`sha-256 ${FINGERPRINT}`), FINGERPRINT)
  assert.equal(normaliseFingerprint(`SHA-256:${FINGERPRINT}`), FINGERPRINT)
})

test('anything that is not a full sha-256 digest is not a fingerprint', () => {
  assert.equal(normaliseFingerprint(''), null)
  assert.equal(normaliseFingerprint('sha-1 AB:CD'), null)
  assert.equal(normaliseFingerprint(FINGERPRINT.slice(0, 40)), null)
  assert.equal(normaliseFingerprint(`${FINGERPRINT}:AB`), null)
  assert.equal(normaliseFingerprint('sha-256 '), null)
})

test('two fingerprints compare without caring about spelling', () => {
  assert.ok(sameFingerprint(FINGERPRINT, FINGERPRINT.toLowerCase()))
  assert.ok(!sameFingerprint(FINGERPRINT, FINGERPRINT.replace(/^AB/, 'AC')))
  assert.ok(!sameFingerprint(FINGERPRINT, 'nonsense'))
})

test('the short fingerprint is eight characters a person can compare by eye', () => {
  const short = shortFingerprint(FINGERPRINT)
  assert.match(short ?? '', /^[0-9A-Z]{4}-[0-9A-Z]{4}$/)
  assert.equal(short, shortFingerprint(FINGERPRINT.toLowerCase()))
  assert.equal(shortFingerprint('nope'), null)
})

test('an SDP that carries the ticket fingerprint verifies', () => {
  const sdp = [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    `a=fingerprint:sha-256 ${FINGERPRINT}`,
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    `a=fingerprint:sha-256 ${FINGERPRINT}`
  ].join('\r\n')
  assert.deepEqual(fingerprintsInSdp(sdp), [FINGERPRINT, FINGERPRINT])
  assert.ok(sdpMatchesFingerprint(sdp, FINGERPRINT))
})

test('an SDP with no fingerprint, or a different one, does not verify', () => {
  const none = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n'
  assert.deepEqual(fingerprintsInSdp(none), [])
  assert.ok(!sdpMatchesFingerprint(none, FINGERPRINT))

  const other = `v=0\r\na=fingerprint:sha-256 ${FINGERPRINT.replace(/^AB/, 'AC')}\r\n`
  assert.ok(!sdpMatchesFingerprint(other, FINGERPRINT))

  // A second, smuggled key is a refusal, not a coin toss.
  const mixed = `v=0\r\na=fingerprint:sha-256 ${FINGERPRINT}\r\na=fingerprint:sha-256 ${FINGERPRINT.replace(/^AB/, 'AC')}\r\n`
  assert.ok(!sdpMatchesFingerprint(mixed, FINGERPRINT))
})

test('a fingerprint line under any algorithm, or one that cannot be parsed, is still checked', () => {
  const other = FINGERPRINT.replace(/^AB/, 'AC')
  const withLine = (line: string): string => `v=0\r\na=fingerprint:sha-256 ${FINGERPRINT}\r\n${line}\r\n`

  const smuggled = `a=fingerprint:sha-1 ${other}`
  assert.deepEqual(fingerprintsInSdp(withLine(smuggled)), [FINGERPRINT, other])
  assert.ok(!sdpMatchesFingerprint(withLine(smuggled), FINGERPRINT))

  assert.ok(!sdpMatchesFingerprint(withLine('a=fingerprint:sha-256 GARBAGE'), FINGERPRINT))
  assert.ok(!sdpMatchesFingerprint(withLine(`a=fingerprint:sha-256 ${FINGERPRINT} trailing`), FINGERPRINT))

  assert.ok(sdpMatchesFingerprint(withLine(`a=fingerprint:sha-1 ${FINGERPRINT}`), FINGERPRINT))
})

test('a pairing link round-trips the ticket, and only in the fragment', () => {
  const ticket: PairingTicket = { code: '4F7K2M9XBQ5R', fingerprint: FINGERPRINT }
  const link = buildPairLink('https://patterncast.example/app/', ticket)

  assert.ok(!link.split('#')[0]?.includes(ticket.fingerprint), 'the ticket must not reach a server')
  const parsed = parsePairLink(link)
  assert.equal(parsed?.code, ticket.code)
  assert.equal(parsed?.fingerprint, ticket.fingerprint)
})

test('a link to anything else is not a pairing ticket', () => {
  assert.equal(parsePairLink('https://patterncast.example/'), null)
  assert.equal(parsePairLink('https://patterncast.example/#/cast'), null)
  assert.equal(parsePairLink('https://patterncast.example/#/pair?code=short&fp=abc'), null)
  assert.equal(parsePairLink('https://patterncast.example/#/pair?code=4F7K2M9XBQ5R'), null)
  assert.equal(parsePairLink('not a url'), null)
})
