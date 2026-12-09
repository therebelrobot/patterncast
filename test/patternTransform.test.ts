import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NO_PATTERN_TRANSFORM,
  PHYSICAL_NUDGE_MM,
  applyPatternTransform,
  isTransformed,
  mirrorPattern,
  patternTransformHomography,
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
