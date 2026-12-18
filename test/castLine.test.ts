import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  alignGrainHomography,
  flipAboutLineHomography,
  lineAngleRadians,
  lineLengthMm,
  lineLengthPx,
  moveByLineHomography,
  nextLineId,
  pointFromLengthAngle,
  type CastLine
} from '../client/castLine'
import {
  applyHomography,
  invertHomography,
  multiplyHomography,
  type Point
} from '../client/homography'
import { overlayHomographyForReference } from '../client/overlay'
import { NO_PATTERN_TRANSFORM, patternTransformHomography, rotatePattern } from '../client/patternTransform'

const PAGE = { width: 200, height: 100 }

function closeTo(a: number, b: number, message?: string): void {
  assert.ok(Math.abs(a - b) < 1e-9, message ?? `${a} is not ${b}`)
}

function samePoint(a: Point, b: Point, message?: string): void {
  closeTo(a.x, b.x, message ? `${message} (x)` : undefined)
  closeTo(a.y, b.y, message ? `${message} (y)` : undefined)
}

test('a line reads its true length and angle', () => {
  const line: CastLine = { id: 1, a: { x: 0, y: 0 }, b: { x: 3, y: 4 } }
  assert.equal(lineLengthPx(line), 5)
  assert.equal(lineLengthMm(line, 2), 10)
  closeTo(lineAngleRadians(line), Math.atan2(4, 3))
})

test('align grain makes the line horizontal and centred on the page', () => {
  const line: CastLine = { id: 1, a: { x: 20, y: 80 }, b: { x: 120, y: 20 } }
  const h = alignGrainHomography(line, PAGE)
  const a = applyHomography(h, line.a)
  const b = applyHomography(h, line.b)
  closeTo(a.y, b.y)
  samePoint({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, { x: 100, y: 50 })
  closeTo(Math.hypot(b.x - a.x, b.y - a.y), lineLengthPx(line))
})

test('a horizontal line needs no rotation to align', () => {
  const line: CastLine = { id: 1, a: { x: 40, y: 30 }, b: { x: 160, y: 30 } }
  const h = alignGrainHomography(line, PAGE)
  samePoint(applyHomography(h, line.a), { x: 40, y: 50 })
  samePoint(applyHomography(h, line.b), { x: 160, y: 50 })
})

test('flip about a line fixes points on it and mirrors the off-line points', () => {
  const line: CastLine = { id: 1, a: { x: 0, y: 50 }, b: { x: 100, y: 50 } }
  const h = flipAboutLineHomography(line)
  samePoint(applyHomography(h, { x: 30, y: 50 }), { x: 30, y: 50 })
  samePoint(applyHomography(h, { x: 30, y: 40 }), { x: 30, y: 60 })
})

test('flip about an oblique line preserves distance and is its own inverse', () => {
  const line: CastLine = { id: 1, a: { x: 10, y: 10 }, b: { x: 90, y: 70 } }
  const h = flipAboutLineHomography(line)
  const point = { x: 25, y: 80 }
  const flipped = applyHomography(h, point)
  closeTo(
    Math.hypot(flipped.x - line.a.x, flipped.y - line.a.y),
    Math.hypot(point.x - line.a.x, point.y - line.a.y)
  )
  samePoint(applyHomography(h, flipped), point)
})

test('a zero-length line cannot be flipped', () => {
  const h = flipAboutLineHomography({ id: 1, a: { x: 5, y: 5 }, b: { x: 5, y: 5 } })
  samePoint(applyHomography(h, { x: 12, y: 34 }), { x: 12, y: 34 })
})

test('move by length shifts the pattern along the drawn line by its length', () => {
  const line: CastLine = { id: 1, a: { x: 10, y: 10 }, b: { x: 40, y: 30 } }
  const h = moveByLineHomography(line)
  samePoint(applyHomography(h, { x: 5, y: 5 }), { x: 35, y: 25 })
  closeTo(lineLengthPx(line), Math.hypot(40 - 10, 30 - 10))
})

test('numeric entry agrees with a line drawn at the same length and angle', () => {
  const origin = { x: 40, y: 60 }
  const mmPerPx = 0.25
  const end = pointFromLengthAngle(origin, 50, -Math.PI / 6, mmPerPx)
  const line: CastLine = { id: 1, a: origin, b: end }
  closeTo(lineLengthMm(line, mmPerPx), 50)
  closeTo(lineAngleRadians(line), -Math.PI / 6)
})

test('numeric entry with no scale stays put', () => {
  samePoint(pointFromLengthAngle({ x: 7, y: 9 }, 100, 0.4, 0), { x: 7, y: 9 })
})

test('stepping between lines wraps round the session list', () => {
  const lines: CastLine[] = [
    { id: 3, a: { x: 0, y: 0 }, b: { x: 1, y: 0 } },
    { id: 7, a: { x: 0, y: 0 }, b: { x: 2, y: 0 } }
  ]
  assert.equal(nextLineId([], null, 1), null)
  assert.equal(nextLineId(lines, null, 1), 3)
  assert.equal(nextLineId(lines, null, -1), 7)
  assert.equal(nextLineId(lines, 3, 1), 7)
  assert.equal(nextLineId(lines, 7, 1), 3)
  assert.equal(nextLineId(lines, 3, -1), 7)
})

test('line edits live in page space before the pose and the solve', () => {
  const pose = rotatePattern(NO_PATTERN_TRANSFORM, 1)
  const line: CastLine = { id: 1, a: { x: 20, y: 70 }, b: { x: 140, y: 30 } }
  const solve = overlayHomographyForReference({
    detected: [
      { x: 10, y: 20 },
      { x: 410, y: 20 },
      { x: 410, y: 220 },
      { x: 10, y: 220 }
    ],
    reference: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 }
    ],
    mmPerPx: 1,
    nudge: { scale: 1, rotation: 0, offsetX: 0, offsetY: 0 }
  })
  assert.ok(solve)
  if (!solve) return

  const pageToImage = multiplyHomography(
    solve,
    multiplyHomography(
      patternTransformHomography(pose, PAGE),
      flipAboutLineHomography(line)
    )
  )
  const backToPage = invertHomography(pageToImage)
  assert.ok(backToPage)
  if (!backToPage) return

  const intrinsic = { x: 40, y: 30 }
  samePoint(applyHomography(backToPage, applyHomography(pageToImage, intrinsic)), intrinsic)
  const onLine = { x: 80, y: 50 }
  samePoint(
    applyHomography(pageToImage, onLine),
    applyHomography(
      multiplyHomography(solve, patternTransformHomography(pose, PAGE)),
      onLine
    )
  )
})
