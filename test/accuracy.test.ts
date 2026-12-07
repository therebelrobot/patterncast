import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CORNER_ERROR_PX, GOOD_ERROR_MM, MIN_PX_PER_MM, accuracyOf, accuracyOfDetectedCorners } from '../client/accuracy'
import type { Point } from '../client/homography'

const MARKER_MM = 50.8

const square = (size: number): Point[] => [
  { x: 0, y: 0 },
  { x: size, y: 0 },
  { x: size, y: size },
  { x: 0, y: size }
]

test('the tolerance is one millimetre of corner error', () => {
  assert.equal(MIN_PX_PER_MM, CORNER_ERROR_PX / GOOD_ERROR_MM)
})

test('a marker read at one pixel per millimetre is too coarse', () => {
  // A 50.8 mm marker spanning ~50.8 px → 1 px/mm → ~1.5 mm of error.
  const accuracy = accuracyOf(square(MARKER_MM), MARKER_MM)
  assert.ok(accuracy)
  assert.equal(accuracy.pxPerMm, 1)
  assert.equal(Number(accuracy.errorMm.toFixed(2)), Number((CORNER_ERROR_PX / 1).toFixed(2)))
  assert.equal(accuracy.verdict, 'coarse')
})

test('a marker read at four pixels per millimetre is good to a fraction of a millimetre', () => {
  const accuracy = accuracyOf(square(MARKER_MM * 4), MARKER_MM)
  assert.ok(accuracy)
  assert.equal(accuracy.pxPerMm, 4)
  assert.ok(accuracy.errorMm < GOOD_ERROR_MM)
  assert.equal(accuracy.verdict, 'good')
})

test('the verdict flips at the tolerance', () => {
  const above = accuracyOf(square(MARKER_MM * MIN_PX_PER_MM * 1.01), MARKER_MM)
  assert.ok(above)
  assert.equal(above.verdict, 'good')
  assert.ok(above.errorMm < GOOD_ERROR_MM)

  const below = accuracyOf(square(MARKER_MM * MIN_PX_PER_MM * 0.99), MARKER_MM)
  assert.ok(below)
  assert.equal(below.verdict, 'coarse')
  assert.ok(below.errorMm > GOOD_ERROR_MM)
})

test('unusable corners give no accuracy reading', () => {
  assert.equal(accuracyOf([], MARKER_MM), null)
  assert.equal(accuracyOf(square(0), MARKER_MM), null)
})

test('a hand-placed corner can claim a different precision than the detector', () => {
  const corners = square(MARKER_MM * 2)
  const detector = accuracyOf(corners, MARKER_MM)
  const hand = accuracyOf(corners, MARKER_MM, 6)
  assert.ok(detector && hand)
  assert.equal(detector.errorMm, CORNER_ERROR_PX / 2)
  assert.equal(hand.errorMm, 3)
  assert.equal(hand.verdict, 'coarse')
  assert.equal(accuracyOf(corners, MARKER_MM, 1)?.verdict, 'good')
})

test('a marker upscaled out of a downscaled detection frame keeps the detector error', () => {
  const upscale = 1920 / 640
  const corners = square(40 * upscale)
  const unscaled = accuracyOf(corners, MARKER_MM)
  const scaled = accuracyOfDetectedCorners(corners, MARKER_MM, upscale)

  assert.ok(unscaled && scaled)
  assert.equal(unscaled.verdict, 'good')
  assert.equal(scaled.verdict, 'coarse')
  assert.equal(scaled.pxPerMm, unscaled.pxPerMm)
  assert.equal(scaled.errorMm, (CORNER_ERROR_PX * upscale) / scaled.pxPerMm)
})

test('an unscaled detection frame reads the same as the plain accuracy call', () => {
  const corners = square(MARKER_MM * 2)
  assert.deepEqual(accuracyOfDetectedCorners(corners, MARKER_MM, 1), accuracyOf(corners, MARKER_MM))
  assert.deepEqual(
    accuracyOfDetectedCorners(corners, MARKER_MM, Number.NaN),
    accuracyOf(corners, MARKER_MM)
  )
})
