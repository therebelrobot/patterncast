import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CORNER_NAMES,
  DEFAULT_CORNERS,
  HANDLE_PRECISION_PX,
  NUDGE_LARGE_PX,
  NUDGE_PX,
  frameCorners,
  isQuadUsable,
  manualAccuracy,
  manualCornerErrorPx,
  nextCorner,
  nudgeCorner,
  rectangleCorners,
  sameCamera,
  sameFrameShape,
  type ManualCalibration,
  type NormalizedQuad
} from '../client/calibration'
import { applyHomography, homographyFromPoints, type Point } from '../client/homography'
import { GOOD_ERROR_MM } from '../client/accuracy'

const manual = (overrides: Partial<ManualCalibration> = {}): ManualCalibration => ({
  method: 'manual',
  widthMm: 300,
  heightMm: 200,
  corners: DEFAULT_CORNERS,
  frame: { width: 1920, height: 1080 },
  cornerErrorPx: 15,
  ...overrides
})

test('the four corners are named clockwise, so a phone can work through them', () => {
  assert.deepEqual([...CORNER_NAMES], ['Top left', 'Top right', 'Bottom right', 'Bottom left'])
  assert.equal(nextCorner(0), 1)
  assert.equal(nextCorner(2), 3)
  assert.equal(nextCorner(3), 0)
})

test('a measured rectangle gives four millimetre corners from its top-left', () => {
  assert.deepEqual(rectangleCorners(300, 200), [
    { x: 0, y: 0 },
    { x: 300, y: 0 },
    { x: 300, y: 200 },
    { x: 0, y: 200 }
  ])
})

test('normalised corners scale to the frame without moving the pattern', () => {
  assert.deepEqual(frameCorners(DEFAULT_CORNERS, 1000, 500), [
    { x: 250, y: 125 },
    { x: 750, y: 125 },
    { x: 750, y: 375 },
    { x: 250, y: 375 }
  ])
  // The same fractions on a larger frame put the corner in the same *place*, not the same pixels.
  assert.deepEqual(frameCorners(DEFAULT_CORNERS, 2000, 1000)[2], { x: 1500, y: 750 })
})

test('nudging a corner moves only that corner and keeps it in the frame', () => {
  const moved = nudgeCorner(DEFAULT_CORNERS, 0, NUDGE_PX, NUDGE_LARGE_PX, 400, 200)
  assert.ok(Math.abs(moved[0].x - (0.25 + NUDGE_PX / 400)) < 1e-12)
  assert.ok(Math.abs(moved[0].y - (0.25 + NUDGE_LARGE_PX / 200)) < 1e-12)
  assert.deepEqual(moved[1], DEFAULT_CORNERS[1])
  assert.deepEqual(moved[2], DEFAULT_CORNERS[2])
  assert.deepEqual(moved[3], DEFAULT_CORNERS[3])

  const clamped = nudgeCorner(DEFAULT_CORNERS, 0, -10000, -10000, 400, 200)
  assert.deepEqual(clamped[0], { x: 0, y: 0 })
  const far = nudgeCorner(DEFAULT_CORNERS, 2, 10000, 10000, 400, 200)
  assert.deepEqual(far[2], { x: 1, y: 1 })
  assert.equal(nudgeCorner(DEFAULT_CORNERS, 9, 1, 1, 400, 200), DEFAULT_CORNERS)
})

test('hand precision is converted from screen pixels into frame pixels', () => {
  assert.equal(manualCornerErrorPx(1920, 390), (HANDLE_PRECISION_PX * 1920) / 390)
  assert.equal(manualCornerErrorPx(1920, 0), (HANDLE_PRECISION_PX * 1920) / 1)
})

test('a hand-placed quad is refused when it cannot define a plane', () => {
  assert.equal(isQuadUsable(frameCorners(DEFAULT_CORNERS, 1000, 500)), true)
  const line: NormalizedQuad = [
    { x: 0.1, y: 0.1 },
    { x: 0.2, y: 0.2 },
    { x: 0.3, y: 0.3 },
    { x: 0.4, y: 0.4 }
  ]
  assert.equal(isQuadUsable(line), false)
})

test('crossed or concave corner orders are refused rather than folding the cast', () => {
  const crossed: NormalizedQuad = [
    { x: 0.2, y: 0.2 },
    { x: 0.8, y: 0.2 },
    { x: 0.2, y: 0.8 },
    { x: 0.8, y: 0.8 }
  ]
  const concave: NormalizedQuad = [
    { x: 0.2, y: 0.2 },
    { x: 0.8, y: 0.2 },
    { x: 0.4, y: 0.4 },
    { x: 0.2, y: 0.8 }
  ]
  assert.equal(isQuadUsable(frameCorners(crossed, 1000, 1000)), false)
  assert.equal(isQuadUsable(frameCorners(concave, 1000, 1000)), false)

  // A convex quad is still accepted in either winding.
  assert.equal(
    isQuadUsable(frameCorners(DEFAULT_CORNERS, 1000, 1000)),
    true
  )
  const counterClockwise = [...DEFAULT_CORNERS].reverse() as unknown as NormalizedQuad
  assert.equal(isQuadUsable(frameCorners(counterClockwise, 1000, 1000)), true)
})

test('the manual solve puts the measured rectangle in one millimetre space', () => {
  const corners: Point[] = [
    { x: 100, y: 80 },
    { x: 500, y: 110 },
    { x: 480, y: 430 },
    { x: 90, y: 390 }
  ]
  const h = homographyFromPoints(rectangleCorners(300, 200), corners)
  assert.ok(h)
  corners.forEach((corner, index) => {
    const mapped = applyHomography(h, rectangleCorners(300, 200)[index] as Point)
    assert.ok(Math.abs(mapped.x - corner.x) < 1e-6)
    assert.ok(Math.abs(mapped.y - corner.y) < 1e-6)
  })
})

test('manual accuracy uses the frame resolution and the hand-placement error', () => {
  // The rectangle spans 600 px for 300 mm → 2 frame px/mm, with ±15 px of placement error.
  // 600 px across 300 mm and 400 px down 200 mm: 2 px/mm on both edges.
  const corners: NormalizedQuad = [
    { x: 0.1, y: 0.2 },
    { x: 0.7, y: 0.2 },
    { x: 0.7, y: 0.6 },
    { x: 0.1, y: 0.6 }
  ]
  const accuracy = manualAccuracy(manual({ corners, frame: { width: 1000, height: 1000 } }))
  assert.ok(accuracy)
  assert.equal(accuracy.pxPerMm, 2)
  assert.equal(accuracy.errorMm, 7.5)
  assert.equal(accuracy.verdict, 'coarse')

  const sharp = manual({
    corners,
    frame: { width: 1000, height: 1000 },
    cornerErrorPx: 1
  })
  const good = manualAccuracy(sharp)
  assert.ok(good)
  assert.ok(good.errorMm < GOOD_ERROR_MM)
  assert.equal(good.verdict, 'good')
})

test('a changed camera frame shape is refused, a same-shape frame is fine', () => {
  assert.equal(sameFrameShape({ width: 1920, height: 1080 }, { width: 1280, height: 720 }), true)
  assert.equal(sameFrameShape({ width: 1920, height: 1080 }, { width: 640, height: 480 }), false)
  assert.equal(sameFrameShape({ width: 0, height: 0 }, { width: 1920, height: 1080 }), false)
})

test('a different camera is refused even at the same frame shape, when IDs are available', () => {
  assert.equal(sameCamera('camera-a', 'camera-a'), true)
  assert.equal(sameCamera('camera-a', 'camera-b'), false)
  // A remote stream, or a browser that hides the ID, falls back to frame shape.
  assert.equal(sameCamera('camera-a', undefined), true)
  assert.equal(sameCamera(undefined, 'camera-b'), true)
})
