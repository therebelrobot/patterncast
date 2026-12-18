import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_RESIZE_PERCENT,
  MIN_RESIZE_PERCENT,
  NO_PATTERN_TRANSFORM,
  PHYSICAL_NUDGE_MM,
  RESIZE_STEP_PERCENT,
  applyPatternTransform,
  isMirrored,
  isResized,
  isTransformed,
  mirrorPattern,
  patternTransformHomography,
  resizePattern,
  rotatePattern
} from '../client/patternTransform'
import { NO_NUDGE, multiplyHomography } from '../client/homography'
import { overlayHomographyForReference, warpCommands } from '../client/overlay'

/** A landscape page: deliberately not square, so centre turns are visibly exact. */
const PAGE = { width: 200, height: 100 }
const AT = { x: 150, y: 50 }

function closeTo(a: number, b: number, message?: string): void {
  assert.ok(Math.abs(a - b) < 1e-9, message ?? `${a} is not ${b}`)
}

test('no transform leaves the page alone', () => {
  assert.deepEqual(applyPatternTransform(AT, NO_PATTERN_TRANSFORM, PAGE), AT)
  assert.ok(!isTransformed(NO_PATTERN_TRANSFORM))
})

test('a mirror means exactly one axis flipped, not a 180° turn', () => {
  assert.ok(!isMirrored(NO_PATTERN_TRANSFORM))
  const h = mirrorPattern(NO_PATTERN_TRANSFORM, 'horizontal')
  const v = mirrorPattern(NO_PATTERN_TRANSFORM, 'vertical')
  assert.ok(isMirrored(h))
  assert.ok(isMirrored(v))
  assert.ok(!isMirrored(mirrorPattern(h, 'vertical')))
  assert.ok(!isMirrored(rotatePattern(NO_PATTERN_TRANSFORM, 2)))
})

test('a mirror flips about the page centre, not the origin', () => {
  const horizontal = mirrorPattern(NO_PATTERN_TRANSFORM, 'horizontal')
  assert.deepEqual(applyPatternTransform(AT, horizontal, PAGE), { x: 50, y: 50 })

  const vertical = mirrorPattern(NO_PATTERN_TRANSFORM, 'vertical')
  assert.deepEqual(applyPatternTransform({ x: 150, y: 30 }, vertical, PAGE), { x: 150, y: 70 })

  // Mirroring twice is the identity, so the page returns to where it started.
  const twice = mirrorPattern(horizontal, 'horizontal')
  assert.deepEqual(applyPatternTransform(AT, twice, PAGE), AT)
})

test('quarter turns are clockwise, exact, and about the page centre', () => {
  assert.deepEqual(applyPatternTransform(AT, rotatePattern(NO_PATTERN_TRANSFORM, 1), PAGE), {
    x: 100,
    y: 100
  })
  assert.deepEqual(applyPatternTransform(AT, rotatePattern(NO_PATTERN_TRANSFORM, 2), PAGE), {
    x: 50,
    y: 50
  })
  assert.deepEqual(applyPatternTransform(AT, rotatePattern(NO_PATTERN_TRANSFORM, 3), PAGE), {
    x: 100,
    y: 0
  })
  assert.equal(PHYSICAL_NUDGE_MM, 2)
})

test('a flip composed before a turn lands where the two operations say', () => {
  const flipped = mirrorPattern(NO_PATTERN_TRANSFORM, 'horizontal')
  const composed = rotatePattern(flipped, 1)

  // Canonical order: mirror horizontally, then rotate clockwise about the centre.
  assert.deepEqual(applyPatternTransform(AT, composed, PAGE), { x: 100, y: 0 })
  assert.ok(isTransformed(composed))

  // The helper and the homography it builds are the same transform.
  const h = patternTransformHomography(composed, PAGE)
  const expected = applyPatternTransform(AT, composed, PAGE)
  closeTo(expected.x, (h[0] * AT.x + h[1] * AT.y + h[2]) / (h[6] * AT.x + h[7] * AT.y + h[8]))
  closeTo(expected.y, (h[3] * AT.x + h[4] * AT.y + h[5]) / (h[6] * AT.x + h[7] * AT.y + h[8]))
})

test('a resize scales about the pattern origin, not the screen', () => {
  const larger = resizePattern(NO_PATTERN_TRANSFORM, 150)
  assert.deepEqual(applyPatternTransform(AT, larger, PAGE), { x: 225, y: 75 })

  const smaller = resizePattern(NO_PATTERN_TRANSFORM, 50)
  assert.deepEqual(applyPatternTransform(AT, smaller, PAGE), { x: 75, y: 25 })

  // The origin itself never moves, whatever the size.
  closeTo(applyPatternTransform({ x: 0, y: 0 }, larger, PAGE).x, 0)
  closeTo(applyPatternTransform({ x: 0, y: 0 }, larger, PAGE).y, 0)
})

test('resize is guarded, rounded, and independent of the pose', () => {
  assert.equal(resizePattern(NO_PATTERN_TRANSFORM, 10).resizePercent, MIN_RESIZE_PERCENT)
  assert.equal(resizePattern(NO_PATTERN_TRANSFORM, 500).resizePercent, MAX_RESIZE_PERCENT)
  assert.equal(resizePattern(NO_PATTERN_TRANSFORM, 89.6).resizePercent, 90)
  assert.equal(resizePattern(NO_PATTERN_TRANSFORM, Number.NaN).resizePercent, 100)
  assert.equal(RESIZE_STEP_PERCENT, 10)

  const turned = rotatePattern(NO_PATTERN_TRANSFORM, 1)
  const sized = resizePattern(turned, 90)
  assert.equal(sized.quarterTurns, 1)
  assert.equal(sized.resizePercent, 90)
  assert.ok(isResized(sized))
  assert.ok(isTransformed(sized))
  assert.ok(!isResized(turned))
  assert.ok(!isResized(resizePattern(sized, 100)))
})

test('a flip after a resize acts on the resized page centre', () => {
  const composed = mirrorPattern(resizePattern(NO_PATTERN_TRANSFORM, 50), 'horizontal')

  // Scaling about the origin gives (75, 25) on a 100 × 50 page; mirroring about that page's
  // centre lands at x = 2 × 50 − 75 = 25.
  assert.deepEqual(applyPatternTransform(AT, composed, PAGE), { x: 25, y: 25 })
})

test('turn counts normalise and mirror toggles do not stack', () => {
  assert.equal(rotatePattern(NO_PATTERN_TRANSFORM, -1).quarterTurns, 3)
  assert.equal(rotatePattern(rotatePattern(NO_PATTERN_TRANSFORM, 3), 2).quarterTurns, 1)
  assert.equal(
    mirrorPattern(mirrorPattern(NO_PATTERN_TRANSFORM, 'vertical'), 'vertical').flipV,
    false
  )
  assert.equal(mirrorPattern(NO_PATTERN_TRANSFORM, 'horizontal').flipH, true)
})

test('the pose is applied before the solve, not instead of it', () => {
  const pose = rotatePattern(NO_PATTERN_TRANSFORM, 1)
  const detected = [
    { x: 10, y: 20 },
    { x: 410, y: 20 },
    { x: 410, y: 220 },
    { x: 10, y: 220 }
  ]
  const solve = overlayHomographyForReference({
    detected,
    reference: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 }
    ],
    mmPerPx: 1,
    nudge: NO_NUDGE
  })
  assert.ok(solve)
  if (!solve) return

  // The stage composes the solve with the pose; transforming a command first and solving gives
  // the same point. This is what keeps the pose out of the calibration arithmetic.
  const composed = multiplyHomography(solve, patternTransformHomography(pose, PAGE))
  const viaComposition = warpCommands([{ op: 'L', x: AT.x, y: AT.y }], composed)[0]
  const transformed = applyPatternTransform(AT, pose, PAGE)
  const viaTransform = warpCommands([{ op: 'L', x: transformed.x, y: transformed.y }], solve)[0]
  assert.ok(viaComposition && viaComposition.op === 'L')
  assert.ok(viaTransform && viaTransform.op === 'L')
  if (!viaComposition || viaComposition.op !== 'L') return
  if (!viaTransform || viaTransform.op !== 'L') return
  closeTo(viaComposition.x, viaTransform.x)
  closeTo(viaComposition.y, viaTransform.y)
})

test('a resize stays out of the solve and out of the accuracy figure', () => {
  const pose = resizePattern(mirrorPattern(NO_PATTERN_TRANSFORM, 'horizontal'), 90)
  const detected = [
    { x: 10, y: 20 },
    { x: 410, y: 20 },
    { x: 410, y: 220 },
    { x: 10, y: 220 }
  ]
  const solve = overlayHomographyForReference({
    detected,
    reference: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 }
    ],
    mmPerPx: 1,
    nudge: NO_NUDGE
  })
  assert.ok(solve)
  if (!solve) return

  // The solve is built only from the detected marker and the nudge; the deliberate size is
  // composed on afterwards, the same way every other pose change is.
  const composed = multiplyHomography(solve, patternTransformHomography(pose, PAGE))
  const transformed = applyPatternTransform(AT, pose, PAGE)
  const viaComposition = warpCommands([{ op: 'L', x: AT.x, y: AT.y }], composed)[0]
  const viaTransform = warpCommands([{ op: 'L', x: transformed.x, y: transformed.y }], solve)[0]
  assert.ok(viaComposition && viaComposition.op === 'L')
  assert.ok(viaTransform && viaTransform.op === 'L')
  if (!viaComposition || viaComposition.op !== 'L') return
  if (!viaTransform || viaTransform.op !== 'L') return
  closeTo(viaComposition.x, viaTransform.x)
  closeTo(viaComposition.y, viaTransform.y)
})
