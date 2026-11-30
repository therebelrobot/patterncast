import { test } from 'node:test'
import assert from 'node:assert/strict'
import { V1_STEPS } from '../shared/protocol'

test('the v1 steps are ordered and unique', () => {
  const ids = V1_STEPS.map((step) => step.id)
  assert.deepEqual(ids, ['ingest', 'calibrate', 'cast', 'pair', 'stream'])
  assert.equal(new Set(ids).size, ids.length)
})

test('every step says what it is for', () => {
  for (const step of V1_STEPS) {
    assert.ok(step.title.length > 0)
    assert.ok(step.detail.length > 0)
  }
})
