import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closeFrame } from '../src/close'

/**
 * The close handshake, as a pure function.
 *
 * A browser tab closing arrives as 1006, and echoing that code back throws — so the rule is worth
 * pinning down where it can be checked without a socket or a dropped connection.
 */

test('a normal close is echoed with its reason', () => {
  assert.deepEqual(closeFrame(1000, 'bye'), { code: 1000, reason: 'bye' })
})

test('the codes that mean "it ended without a frame" are never echoed', () => {
  assert.deepEqual(closeFrame(1005, ''), {})
  assert.deepEqual(closeFrame(1006, ''), {})
  assert.deepEqual(closeFrame(1015, ''), {})
})

test('a code outside the sendable range is dropped, not guessed at', () => {
  assert.deepEqual(closeFrame(0, ''), {})
  assert.deepEqual(closeFrame(999, ''), {})
  assert.deepEqual(closeFrame(5000, ''), {})
  assert.deepEqual(closeFrame(1000.5, ''), {})
})

test('an empty reason is left out rather than sent as an empty string', () => {
  assert.deepEqual(closeFrame(1001, ''), { code: 1001 })
})

test('a long reason is cut to 123 bytes without splitting a character', () => {
  const frame = closeFrame(1000, 'é'.repeat(200))
  assert.equal(new TextEncoder().encode(frame.reason ?? '').length, 122)
  assert.ok(!(frame.reason ?? '').includes('\uFFFD'))
})

test('an emoji does not get sliced in half', () => {
  const frame = closeFrame(1000, '\u{1F9F5}'.repeat(40))
  assert.equal(frame.reason, '\u{1F9F5}'.repeat(30))
  assert.equal(new TextEncoder().encode(frame.reason ?? '').length, 120)
})
