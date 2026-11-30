import { test } from 'node:test'
import assert from 'node:assert/strict'
import { printScale, scaleErrorPercent, trueSizeMm } from '../client/scale'
import { FIDUCIAL_SIZE_MM, rulerLengthMm } from '../client/sheet'

test('a true-size print is a factor of 1', () => {
  const scale = printScale({ nominalMm: 152.4, measuredMm: 152.4 })
  assert.ok(scale)
  assert.equal(scale.factor, 1)
  assert.equal(scale.percent, 100)
  assert.equal(scaleErrorPercent(scale), 0)
})

test('the iOS case: a 6 in ruler measured 3/8 in short is 0.9375', () => {
  // 6 in = 152.4 mm; 5.625 in = 142.875 mm.
  const scale = printScale({ nominalMm: rulerLengthMm('imperial'), measuredMm: 142.875 })
  assert.ok(scale)
  assert.ok(Math.abs(scale.factor - 0.9375) < 1e-9)
  assert.ok(Math.abs(scale.percent - 93.75) < 1e-9)
  assert.equal(Number(scaleErrorPercent(scale).toFixed(2)), -6.25)
})

test('the true printed size of the fiducial follows the printer scale', () => {
  const scale = printScale({ nominalMm: 152.4, measuredMm: 142.875 })
  assert.ok(scale)
  // The 2 in marker prints at 1.875 in when the page is scaled to 93.75%.
  assert.equal(Number(trueSizeMm(FIDUCIAL_SIZE_MM, scale).toFixed(3)), 47.625)
})

test('unusable numbers give no scale rather than a division by zero', () => {
  assert.equal(printScale({ nominalMm: 0, measuredMm: 100 }), null)
  assert.equal(printScale({ nominalMm: 152.4, measuredMm: 0 }), null)
  assert.equal(printScale({ nominalMm: -1, measuredMm: 10 }), null)
})
