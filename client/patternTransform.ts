/**
 * Exact transforms of the pattern in its own coordinate space, composed before the homography.
 *
 * Calibration stays about correcting the solve. Mirroring and quarter-turning are deliberate edits
 * to how the pattern is laid on the cloth, so they live here and are applied to the page pixels
 * before `overlay.ts` maps them to the camera image. Everything is integer arithmetic for quarter
 * turns, so a 90° turn is exact rather than a near miss from `Math.cos(Math.PI / 2)`.
 *
 * The canonical order, fixed and tested: mirror horizontally, then mirror vertically, then rotate
 * clockwise by the quarter-turn count. Each flip and turn is about the *pattern's* centre, never
 * the screen's, so the same transform lands the same way whatever the camera is doing.
 */

import {
  applyHomography,
  multiplyHomography,
  type Homography,
  type Point
} from './homography'

/** A deliberate change to the pattern's pose. Not a calibration nudge. */
export interface PatternTransform {
  /** Clockwise quarter turns, normalised to 0..3. */
  readonly quarterTurns: number
  readonly flipH: boolean
  readonly flipV: boolean
}

export interface PatternSize {
  readonly width: number
  readonly height: number
}

export const NO_PATTERN_TRANSFORM: PatternTransform = {
  quarterTurns: 0,
  flipH: false,
  flipV: false
}

/** A short, fixed step for nudging the pattern with the arrow keys. */
export const PHYSICAL_NUDGE_MM = 2

/** [cos, sin] for each exact quarter turn — no floating-point drift at 90° intervals. */
const TURNS: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1]
]

function normalise(quarterTurns: number): number {
  return ((quarterTurns % 4) + 4) % 4
}

/** Rotate the pattern by whole quarter turns, clockwise for positive values. */
export function rotatePattern(
  transform: PatternTransform,
  quarterTurns: number
): PatternTransform {
  return { ...transform, quarterTurns: normalise(transform.quarterTurns + quarterTurns) }
}

/** Toggle a mirror about the pattern's own horizontal or vertical centre line. */
export function mirrorPattern(
  transform: PatternTransform,
  axis: 'horizontal' | 'vertical'
): PatternTransform {
  return axis === 'horizontal'
    ? { ...transform, flipH: !transform.flipH }
    : { ...transform, flipV: !transform.flipV }
}

/** Whether the pattern has been moved away from its untransformed pose. */
export function isTransformed(transform: PatternTransform): boolean {
  return transform.quarterTurns !== 0 || transform.flipH || transform.flipV
}

/**
 * The page-pixel transform for a pattern pose, as a homography. Compose it on the right of the
 * overlay homography so the pose is applied before the solve's map to the camera image.
 */
export function patternTransformHomography(
  transform: PatternTransform,
  size: PatternSize
): Homography {
  const cx = size.width / 2
  const cy = size.height / 2
  const [cos, sin] = TURNS[normalise(transform.quarterTurns)] ?? TURNS[0]!
  const toCentre: Homography = [1, 0, -cx, 0, 1, -cy, 0, 0, 1]
  const mirror: Homography = [
    transform.flipH ? -1 : 1,
    0,
    0,
    0,
    transform.flipV ? -1 : 1,
    0,
    0,
    0,
    1
  ]
  const rotate: Homography = [cos, -sin, 0, sin, cos, 0, 0, 0, 1]
  const fromCentre: Homography = [1, 0, cx, 0, 1, cy, 0, 0, 1]
  return multiplyHomography(
    multiplyHomography(multiplyHomography(fromCentre, rotate), mirror),
    toCentre
  )
}

/** The page point a pattern point lands on under this pose. */
export function applyPatternTransform(
  point: Point,
  transform: PatternTransform,
  size: PatternSize
): Point {
  return applyHomography(patternTransformHomography(transform, size), point)
}
