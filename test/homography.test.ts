import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  IDENTITY_HOMOGRAPHY,
  NO_NUDGE,
  applyHomography,
  homographyFromPoints,
  invertHomography,
  multiplyHomography,
  nudgeHomography,
  type Point
} from '../client/homography'

const close = (actual: number, expected: number, eps = 1e-6): void => {
  assert.ok(Math.abs(actual - expected) < eps, `${actual} is not within ${eps} of ${expected}`)
}
const closePoint = (p: Point, x: number, y: number, eps = 1e-6): void => {
  close(p.x, x, eps)
  close(p.y, y, eps)
}

const SQUARE: readonly Point[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 }
]

test('identical points give the identity', () => {
  const h = homographyFromPoints(SQUARE, SQUARE)
  assert.ok(h)
  for (const p of [...SQUARE, { x: 0.25, y: 0.75 }]) {
    closePoint(applyHomography(h, p), p.x, p.y)
  }
})

test('a translation maps as expected', () => {
  const dst = SQUARE.map((p) => ({ x: p.x + 10, y: p.y - 4 }))
  const h = homographyFromPoints(SQUARE, dst)
  assert.ok(h)
  closePoint(applyHomography(h, { x: 0.5, y: 0.5 }), 10.5, -3.5)
})

test('a scale maps as expected', () => {
  const dst = SQUARE.map((p) => ({ x: p.x * 3, y: p.y * 3 }))
  const h = homographyFromPoints(SQUARE, dst)
  assert.ok(h)
  closePoint(applyHomography(h, { x: 2, y: 2 }), 6, 6)
})

test('a true perspective maps every corner and moves the centre off the affine one', () => {
  // Unit square to a trapezoid. The projective image of (0.5, 0.5) is (2, 2); the affine
  // centre of the four corners would be (2, 1.5) — the difference is the perspective.
  const dst: readonly Point[] = [
    { x: 0, y: 0 },
    { x: 4, y: 0 },
    { x: 3, y: 3 },
    { x: 1, y: 3 }
  ]
  const h = homographyFromPoints(SQUARE, dst)
  assert.ok(h)
  SQUARE.forEach((p, i) => {
    const d = dst[i]
    if (d) closePoint(applyHomography(h, p), d.x, d.y)
  })
  closePoint(applyHomography(h, { x: 0.5, y: 0.5 }), 2, 2)
})

test('inverting a homography round-trips a point', () => {
  const dst: readonly Point[] = [
    { x: 12, y: 5 },
    { x: 40, y: 9 },
    { x: 33, y: 30 },
    { x: 15, y: 27 }
  ]
  const h = homographyFromPoints(SQUARE, dst)
  assert.ok(h)
  const inverse = invertHomography(h)
  assert.ok(inverse)

  const p = { x: 0.3, y: 0.6 }
  const back = applyHomography(inverse, applyHomography(h, p))
  closePoint(back, p.x, p.y)
})

test('multiplying by the identity changes nothing', () => {
  const dst = SQUARE.map((p) => ({ x: p.x * 5 + 2, y: p.y * 5 + 1 }))
  const h = homographyFromPoints(SQUARE, dst)
  assert.ok(h)
  const composed = multiplyHomography(h, IDENTITY_HOMOGRAPHY)
  for (const p of SQUARE) {
    const direct = applyHomography(h, p)
    closePoint(applyHomography(composed, p), direct.x, direct.y)
  }
})

test('degenerate correspondences are refused, not guessed', () => {
  const collinear: readonly Point[] = [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
    { x: 2, y: 2 },
    { x: 3, y: 3 }
  ]
  assert.equal(homographyFromPoints(collinear, SQUARE), null)
  assert.equal(homographyFromPoints([{ x: 0, y: 0 }], SQUARE), null)
})

test('a nudge scales, rotates and offsets about the origin', () => {
  // Rotate (1, 0) a quarter turn (clockwise, screen y-down), scale ×2, then offset by (5, −1).
  const n = nudgeHomography({ scale: 2, rotation: Math.PI / 2, offsetX: 5, offsetY: -1 })
  closePoint(applyHomography(n, { x: 1, y: 0 }), 5, 1)
})

test('no nudge is the identity', () => {
  closePoint(applyHomography(nudgeHomography(NO_NUDGE), { x: 3, y: 7 }), 3, 7)
})
