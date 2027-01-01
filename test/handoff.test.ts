import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_HANDOFF_BYTES,
  decodePatternHandoff,
  encodeHandoffAck,
  encodeHandoffReject,
  encodePatternHandoff,
  readHandoffReply
} from '../client/handoff'
import type { Pattern } from '../client/pattern'

function samplePattern(): Pattern {
  return {
    name: 'blouse-front.pdf',
    pageCount: 4,
    range: { from: 1, to: 4 },
    layout: { columns: 2, rows: 2, order: 'row', overlapMm: 9.525, align: 'top' },
    outline: {
      widthPx: 800,
      heightPx: 600,
      widthMm: 200,
      heightMm: 150,
      paths: [
        {
          paint: 'stroke',
          commands: [
            { op: 'M', x: 10, y: 20 },
            { op: 'L', x: 110, y: 20 },
            { op: 'C', x1: 120, y1: 20, x2: 120, y2: 40, x: 110, y: 60 },
            { op: 'Q', x1: 60, y1: 80, x: 10, y: 60 },
            { op: 'Z' }
          ]
        }
      ]
    }
  }
}

test('a pattern handoff round-trips with millimetre geometry and no unit preference', () => {
  const pattern = samplePattern()
  const text = encodePatternHandoff(pattern)
  const parsed = JSON.parse(text) as Record<string, unknown>
  assert.equal('unit' in parsed, false)
  assert.equal(JSON.stringify(parsed).includes('imperial'), false)

  const decoded = decodePatternHandoff(text)
  assert.equal(decoded.ok, true)
  if (!decoded.ok) return
  assert.deepEqual(decoded.pattern, pattern)
})

test('malformed or oversized handoffs are refused and explain why', () => {
  const cases: unknown[] = [
    null,
    42,
    'not json',
    JSON.stringify({ type: 'ack' }),
    JSON.stringify({ type: 'pattern' }),
    JSON.stringify({ type: 'pattern', pattern: { name: 'x', pageCount: 1 } }),
    JSON.stringify({
      type: 'pattern',
      pattern: {
        ...(samplePattern() as unknown as Record<string, unknown>),
        outline: {
          widthPx: 800,
          heightPx: 600,
          widthMm: 200,
          heightMm: 150,
          mmPerPx: 0.25,
          paths: [{ paint: 'stroke', commands: [{ op: 'M', x: Number.NaN, y: 0 }] }]
        }
      }
    }),
    'x'.repeat(MAX_HANDOFF_BYTES + 1)
  ]
  for (const value of cases) {
    const decoded = decodePatternHandoff(value)
    assert.equal(decoded.ok, false)
    if (!decoded.ok) assert.ok(decoded.reason.length > 0)
  }
})

test('a handoff whose scale disagrees with its dimensions is refused', () => {
  const message = JSON.parse(encodePatternHandoff(samplePattern())) as {
    type: string
    pattern: { outline: { mmPerPx: number } }
  }
  message.pattern.outline.mmPerPx = 1
  const decoded = decodePatternHandoff(JSON.stringify(message))
  assert.equal(decoded.ok, false)
})

test('the desktop reads the handheld ack and reject replies', () => {
  assert.deepEqual(readHandoffReply(encodeHandoffAck()), { type: 'ack' })
  assert.deepEqual(readHandoffReply(encodeHandoffReject('too large')), {
    type: 'reject',
    reason: 'too large'
  })
  assert.equal(readHandoffReply('not json'), null)
  assert.equal(readHandoffReply(JSON.stringify({ type: 'pattern' })), null)
})
