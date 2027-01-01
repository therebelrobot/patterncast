import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ADVANCE_DIRECTIONS,
  NO_CLOTH_ADVANCE,
  addAdvance,
  advanceReadout,
  advanceVector,
  hasAdvance,
  patternOutsideView
} from '../client/clothAdvance'
import {
  fiducialSquare,
  overlayHomography,
  overlayHomographyForReference
} from '../client/overlay'
import { rectangleCorners } from '../client/calibration'
import {
  NO_NUDGE,
  applyHomography,
  homographyFromPoints,
  invertHomography,
  type Point
} from '../client/homography'
import { INCH_MM, formatLength } from '../client/units'

const closePoint = (p: Point, x: number, y: number, eps = 1e-6): void => {
  assert.ok(
    Math.abs(p.x - x) < eps && Math.abs(p.y - y) < eps,
    `${JSON.stringify(p)} !≈ (${x}, ${y})`
  )
}

const PERSPECTIVE: readonly Point[] = [
  { x: 40, y: 30 },
  { x: 140, y: 50 },
  { x: 120, y: 150 },
  { x: 60, y: 120 }
]

test('a measured advance maps to a direction along the sheet axes', () => {
  assert.deepEqual(advanceVector(76.2, 'down'), { x: 0, y: 76.2 })
  assert.deepEqual(advanceVector(76.2, 'up'), { x: 0, y: -76.2 })
  assert.deepEqual(advanceVector(76.2, 'right'), { x: 76.2, y: 0 })
  assert.deepEqual(advanceVector(76.2, 'left'), { x: -76.2, y: 0 })
  assert.deepEqual(
    ADVANCE_DIRECTIONS.map((item) => item.id),
    ['down', 'up', 'right', 'left']
  )
})

test('advances accumulate and read back in the chosen unit', () => {
  let advance = addAdvance(NO_CLOTH_ADVANCE, advanceVector(3 * INCH_MM, 'down'))
  advance = addAdvance(advance, advanceVector(INCH_MM, 'right'))
  assert.equal(hasAdvance(advance), true)
  assert.equal(
    advanceReadout(advance, (mm) => formatLength(mm, 'imperial')),
    'Down 3 in · Right 1 in'
  )
  assert.equal(
    advanceReadout(advance, (mm) => formatLength(mm, 'metric')),
    'Down 76.2 mm · Right 25.4 mm'
  )
  assert.equal(hasAdvance(NO_CLOTH_ADVANCE), false)
  assert.equal(
    advanceReadout(NO_CLOTH_ADVANCE, (mm) => formatLength(mm, 'imperial')),
    ''
  )
})

test('zero advance is exactly today’s homography', () => {
  const options = {
    detected: PERSPECTIVE,
    markerMm: 50.8,
    mmPerPx: 0.174625,
    nudge: { scale: 1.02, rotation: 0.01, offsetX: 3, offsetY: -2 }
  }
  const without = overlayHomography(options)
  const withZero = overlayHomography({ ...options, advanceMm: { x: 0, y: 0 } })
  assert.ok(without)
  assert.ok(withZero)
  assert.deepEqual(withZero, without)
  for (const point of [
    { x: 0, y: 0 },
    { x: 80, y: 120 },
    { x: 500, y: 700 }
  ]) {
    closePoint(applyHomography(withZero, point), applyHomography(without, point).x, applyHomography(without, point).y, 1e-9)
  }
})

test('a perspective marker moves the overlay by the advance in the sheet plane', () => {
  const base = overlayHomography({
    detected: PERSPECTIVE,
    markerMm: 50.8,
    mmPerPx: 1,
    nudge: NO_NUDGE
  })
  const advance = { x: 12, y: 3 * INCH_MM }
  const moved = overlayHomography({
    detected: PERSPECTIVE,
    markerMm: 50.8,
    mmPerPx: 1,
    nudge: NO_NUDGE,
    advanceMm: advance
  })
  assert.ok(base)
  assert.ok(moved)

  for (const point of [
    { x: 0, y: 0 },
    { x: 20, y: 10 },
    { x: 50.8, y: 50.8 },
    { x: 100, y: 140 }
  ]) {
    const expected = applyHomography(base, {
      x: point.x + advance.x,
      y: point.y + advance.y
    })
    const actual = applyHomography(moved, point)
    closePoint(actual, expected.x, expected.y)
  }

  // A sheet-plane translation is not a screen-pixel offset: the image delta varies across the
  // tilted marker's plane.
  const delta = (point: Point): number => {
    const before = applyHomography(base, point)
    const after = applyHomography(moved, point)
    return Math.hypot(after.x - before.x, after.y - before.y)
  }
  const atOrigin = delta({ x: 0, y: 0 })
  const atFarCorner = delta({ x: 100, y: 140 })
  assert.ok(
    Math.abs(atOrigin - atFarCorner) > 0.1,
    `expected the image delta to vary: ${atOrigin} vs ${atFarCorner}`
  )
  // Down the sheet increases image y for this marker orientation.
  assert.ok(applyHomography(moved, { x: 0, y: 0 }).y > applyHomography(base, { x: 0, y: 0 }).y)
})

test('the calibration nudge still composes after the advance', () => {
  const nudge = { scale: 1, rotation: 0, offsetX: 5, offsetY: -3 }
  const base = overlayHomography({
    detected: PERSPECTIVE,
    markerMm: 50.8,
    mmPerPx: 1,
    nudge
  })
  const advance = { x: 0, y: 25.4 }
  const moved = overlayHomography({
    detected: PERSPECTIVE,
    markerMm: 50.8,
    mmPerPx: 1,
    nudge,
    advanceMm: advance
  })
  assert.ok(base)
  assert.ok(moved)
  for (const point of [
    { x: 0, y: 0 },
    { x: 30, y: 40 },
    { x: 90, y: 120 }
  ]) {
    const expected = applyHomography(base, { x: point.x + advance.x, y: point.y + advance.y })
    const actual = applyHomography(moved, point)
    closePoint(actual, expected.x, expected.y)
  }
  const unNudged = applyHomography(
    overlayHomography({
      detected: PERSPECTIVE,
      markerMm: 50.8,
      mmPerPx: 1,
      nudge: NO_NUDGE,
      advanceMm: advance
    })!,
    { x: 0, y: 0 }
  )
  closePoint(applyHomography(moved, { x: 0, y: 0 }), unNudged.x + 5, unNudged.y - 3)
})

test('a rotated sheet reference moves by the advance in sheet axes, not image axes', () => {
  const detected: Point[] = [
    { x: 180, y: 80 },
    { x: 420, y: 160 },
    { x: 340, y: 400 },
    { x: 100, y: 320 }
  ]
  const reference = rectangleCorners(300, 200)
  const mmPerPx = 0.174625
  const advance = { x: 25.4, y: -50.8 }
  const base = overlayHomographyForReference({
    detected,
    reference,
    mmPerPx,
    nudge: NO_NUDGE
  })
  const moved = overlayHomographyForReference({
    detected,
    reference,
    mmPerPx,
    nudge: NO_NUDGE,
    advanceMm: advance
  })
  assert.ok(base)
  assert.ok(moved)

  const marker = homographyFromPoints(reference, detected)
  assert.ok(marker)
  const toSheet = invertHomography(marker)
  assert.ok(toSheet)

  for (const point of [
    { x: 0, y: 0 },
    { x: 100, y: 50 },
    { x: 1000, y: 1500 }
  ]) {
    const beforeSheet = applyHomography(toSheet, applyHomography(base, point))
    const afterSheet = applyHomography(toSheet, applyHomography(moved, point))
    closePoint(
      { x: afterSheet.x - beforeSheet.x, y: afterSheet.y - beforeSheet.y },
      advance.x,
      advance.y
    )
  }
})

test('an advance that takes the whole pattern off the frame is reported, not clamped', () => {
  const inside = patternOutsideView({
    transform: [1, 0, 20, 0, 1, 20, 0, 0, 1],
    widthPx: 50,
    heightPx: 50,
    frameWidth: 200,
    frameHeight: 200
  })
  assert.equal(inside, false)

  const partlyVisible = patternOutsideView({
    transform: [1, 0, 180, 0, 1, 20, 0, 0, 1],
    widthPx: 50,
    heightPx: 50,
    frameWidth: 200,
    frameHeight: 200
  })
  assert.equal(partlyVisible, false)

  const offTheRight = patternOutsideView({
    transform: [1, 0, 250, 0, 1, 20, 0, 0, 1],
    widthPx: 50,
    heightPx: 50,
    frameWidth: 200,
    frameHeight: 200
  })
  assert.equal(offTheRight, true)

  const offTheBottom = patternOutsideView({
    transform: [1, 0, 20, 0, 1, 220, 0, 0, 1],
    widthPx: 50,
    heightPx: 50,
    frameWidth: 200,
    frameHeight: 200
  })
  assert.equal(offTheBottom, true)

  const surrounding = patternOutsideView({
    transform: [6, 0, -100, 0, 6, -100, 0, 0, 1],
    widthPx: 50,
    heightPx: 50,
    frameWidth: 200,
    frameHeight: 200
  })
  assert.equal(surrounding, false)
})
