import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  fiducialSquare,
  overlayHomography,
  overlayHomographyForReference,
  pixelsPerMillimetre,
  warpCommands,
  warpPaths
} from '../client/overlay'
import { rectangleCorners } from '../client/calibration'
import { NO_NUDGE, applyHomography, type Point } from '../client/homography'
import type { PathCommand } from '../client/outline'

const MARKER_MM = 50.8

const square = (size: number): Point[] => [
  { x: 0, y: 0 },
  { x: size, y: 0 },
  { x: size, y: size },
  { x: 0, y: size }
]

const closePoint = (p: Point, x: number, y: number, eps = 1e-6): void => {
  assert.ok(Math.abs(p.x - x) < eps && Math.abs(p.y - y) < eps, `${JSON.stringify(p)} !≈ (${x}, ${y})`)
}

test('the marker square is the four corners of a square, clockwise from the top-left', () => {
  const corners = fiducialSquare(MARKER_MM)
  assert.deepEqual(corners[0], { x: 0, y: 0 })
  closePoint(corners[1], MARKER_MM, 0)
  closePoint(corners[2], MARKER_MM, MARKER_MM)
  closePoint(corners[3], 0, MARKER_MM)
})

test('a marker seen at its true size is the identity, page pixel for page pixel', () => {
  const h = overlayHomography({
    detected: square(MARKER_MM),
    markerMm: MARKER_MM,
    mmPerPx: 1,
    nudge: NO_NUDGE
  })
  assert.ok(h)
  closePoint(applyHomography(h, { x: 10, y: 20 }), 10, 20)
})

test('a marker seen twice as large doubles the pattern', () => {
  const h = overlayHomography({
    detected: square(MARKER_MM * 2),
    markerMm: MARKER_MM,
    mmPerPx: 1,
    nudge: NO_NUDGE
  })
  assert.ok(h)
  closePoint(applyHomography(h, { x: 10, y: 20 }), 20, 40)
})

test('mmPerPx turns extraction pixels into millimetres', () => {
  // 2 px per mm on the page, marker at true size: the pattern is halved in page-pixel terms.
  const h = overlayHomography({
    detected: square(MARKER_MM),
    markerMm: MARKER_MM,
    mmPerPx: 0.5,
    nudge: NO_NUDGE
  })
  assert.ok(h)
  closePoint(applyHomography(h, { x: 20, y: 40 }), 10, 20)
})

test('the nudge moves the pattern in image space', () => {
  const h = overlayHomography({
    detected: square(MARKER_MM),
    markerMm: MARKER_MM,
    mmPerPx: 1,
    nudge: { scale: 1, rotation: 0, offsetX: 5, offsetY: -3 }
  })
  assert.ok(h)
  closePoint(applyHomography(h, { x: 10, y: 20 }), 15, 17)
})

test('a perspective marker maps every corner exactly', () => {
  const detected: Point[] = [
    { x: 40, y: 30 },
    { x: 140, y: 50 },
    { x: 120, y: 150 },
    { x: 60, y: 120 }
  ]
  const h = overlayHomography({ detected, markerMm: MARKER_MM, mmPerPx: 1, nudge: NO_NUDGE })
  assert.ok(h)
  fiducialSquare(MARKER_MM).forEach((corner, i) => {
    const d = detected[i]
    if (d) closePoint(applyHomography(h, corner), d.x, d.y, 1e-6)
  })
})

test('degenerate detections give no overlay rather than a wild one', () => {
  const collinear: Point[] = [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
    { x: 2, y: 2 },
    { x: 3, y: 3 }
  ]
  assert.equal(
    overlayHomography({ detected: collinear, markerMm: MARKER_MM, mmPerPx: 1, nudge: NO_NUDGE }),
    null
  )
})

test('warping keeps a path intact under the identity', () => {
  const commands: PathCommand[] = [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 10, y: 0 },
    { op: 'C', x1: 12, y1: 4, x2: 8, y2: 6, x: 10, y: 10 },
    { op: 'Q', x1: 5, y1: 12, x: 0, y: 10 },
    { op: 'Z' }
  ]
  const identity = overlayHomography({
    detected: square(MARKER_MM),
    markerMm: MARKER_MM,
    mmPerPx: 1,
    nudge: NO_NUDGE
  })
  assert.ok(identity)
  assert.deepEqual(warpCommands(commands, identity), commands)
})

test('warping shifts every point, curves included', () => {
  const translate = [1, 0, 5, 0, 1, -2, 0, 0, 1] as const
  const warped = warpCommands([{ op: 'L', x: 3, y: 4 }], translate)
  assert.deepEqual(warped, [{ op: 'L', x: 8, y: 2 }])
})

test('warpPaths preserves paint and path count', () => {
  const h = overlayHomography({
    detected: square(MARKER_MM * 2),
    markerMm: MARKER_MM,
    mmPerPx: 1,
    nudge: NO_NUDGE
  })
  assert.ok(h)
  const warped = warpPaths(
    [
      { paint: 'stroke', commands: [{ op: 'L', x: 1, y: 1 }] },
      { paint: 'fill', commands: [{ op: 'M', x: 2, y: 2 }] }
    ],
    h
  )
  assert.equal(warped.length, 2)
  assert.equal(warped[0]?.paint, 'stroke')
  assert.equal(warped[1]?.paint, 'fill')
})

test('the marker resolution is pixels per millimetre', () => {
  assert.equal(pixelsPerMillimetre(square(MARKER_MM), MARKER_MM), 1)
  assert.equal(pixelsPerMillimetre(square(MARKER_MM * 4), MARKER_MM), 4)
  assert.equal(pixelsPerMillimetre([], MARKER_MM), null)
})

test('a non-square rectangle reads each edge at its own physical size', () => {
  const rectangle: Point[] = [
    { x: 0, y: 0 },
    { x: 600, y: 0 },
    { x: 600, y: 400 },
    { x: 0, y: 400 }
  ]
  assert.equal(pixelsPerMillimetre(rectangle, 300, 200), 2)
  // With no height given, both edges are read against the width: (2 + 4/3) / 2.
  assert.ok(Math.abs((pixelsPerMillimetre(rectangle, 300) as number) - 5 / 3) < 1e-12)
  assert.equal(pixelsPerMillimetre(rectangle, 300, 0), null)
})

test('a measured rectangle casts at true scale from its own four corners', () => {
  const detected: Point[] = [
    { x: 100, y: 80 },
    { x: 500, y: 110 },
    { x: 480, y: 430 },
    { x: 90, y: 390 }
  ]
  const h = overlayHomographyForReference({
    detected,
    reference: rectangleCorners(300, 200),
    mmPerPx: 1,
    nudge: NO_NUDGE
  })
  assert.ok(h)
  rectangleCorners(300, 200).forEach((corner, i) => {
    const d = detected[i]
    if (d) closePoint(applyHomography(h, corner), d.x, d.y, 1e-6)
  })
  // A point on the top edge stays on that edge. A homography is projective, so its place along
  // the edge is not a linear fraction of the millimetre distance — colinearity is the assertion.
  const along = applyHomography(h, { x: 100, y: 0 })
  const a = detected[0] as Point
  const b = detected[1] as Point
  const cross = (b.x - a.x) * (along.y - a.y) - (b.y - a.y) * (along.x - a.x)
  assert.ok(Math.abs(cross) < 1e-6, `the point left the top edge: ${JSON.stringify(along)}`)
  assert.ok(along.x > a.x && along.x < b.x)
})

test('the printerless path composes the nudge the same way as the marker', () => {
  const detected = square(400)
  const h = overlayHomographyForReference({
    detected,
    reference: rectangleCorners(200, 200),
    mmPerPx: 1,
    nudge: { scale: 1, rotation: 0, offsetX: 5, offsetY: -3 }
  })
  assert.ok(h)
  // The 200 mm reference fills 400 px, so (10, 20) → (20, 40) before the nudge's (+5, −3).
  closePoint(applyHomography(h, { x: 10, y: 20 }), 25, 37)
})

test('a degenerate rectangle gives no overlay rather than a wild one', () => {
  const line: Point[] = [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
    { x: 2, y: 2 },
    { x: 3, y: 3 }
  ]
  assert.equal(
    overlayHomographyForReference({
      detected: line,
      reference: rectangleCorners(200, 200),
      mmPerPx: 1,
      nudge: NO_NUDGE
    }),
    null
  )
})
