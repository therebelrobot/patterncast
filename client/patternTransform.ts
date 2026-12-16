/**
 * Exact transforms of the pattern in its own coordinate space, composed before the homography.
 *
 * Calibration stays about correcting the solve. Mirroring and quarter-turning are deliberate edits
 * to how the pattern is laid on the cloth, so they live here and are applied to the page pixels
 * before `overlay.ts` maps them to the camera image. Everything is integer arithmetic for quarter
 * turns, so a 90° turn is exact rather than a near miss from `Math.cos(Math.PI / 2)`.
 *
 * The canonical order, fixed and tested: resize about the pattern's origin, mirror horizontally,
 * then mirror vertically, then rotate clockwise by the quarter-turn count. Each flip and turn is
 * about the *pattern's* centre, never the screen's, so the same transform lands the same way
 * whatever the camera is doing.
 *
 * A deliberate resize is kept out of the calibration nudge: the nudge still means "correct the
 * solve", while this means "make the pattern smaller on purpose". The accuracy figure therefore
 * stays about the solve and never includes the resize.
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
  /** Deliberate size, as a percentage of the original. 100 is true size. */
  readonly resizePercent: number
}

export interface PatternSize {
  readonly width: number
  readonly height: number
}

export const NO_PATTERN_TRANSFORM: PatternTransform = {
  quarterTurns: 0,
  flipH: false,
  flipV: false,
  resizePercent: 100
}

/** A deliberate resize stays inside these bounds; a bigger change is a different pattern. */
export const MIN_RESIZE_PERCENT = 50
export const MAX_RESIZE_PERCENT = 200

/** One press of the resize stepper. */
export const RESIZE_STEP_PERCENT = 10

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

/** Set the deliberate size, guarded to the useful range. A bad entry returns to true size. */
export function resizePattern(transform: PatternTransform, percent: number): PatternTransform {
  const safe = Number.isFinite(percent) ? Math.round(percent) : 100
  return {
    ...transform,
    resizePercent: Math.min(MAX_RESIZE_PERCENT, Math.max(MIN_RESIZE_PERCENT, safe))
  }
}

/** Whether the pattern is no longer at its true size. */
export function isResized(transform: PatternTransform): boolean {
  return transform.resizePercent !== 100
}

/** Whether the pattern has been moved away from its untransformed pose. */
export function isTransformed(transform: PatternTransform): boolean {
  return transform.quarterTurns !== 0 || transform.flipH || transform.flipV || isResized(transform)
}

export function isMirrored(transform: PatternTransform): boolean {
  return transform.flipH !== transform.flipV
}

/**
 * The page-pixel transform for a pattern pose, as a homography. Compose it on the right of the
 * overlay homography so the pose is applied before the solve's map to the camera image.
 */
export function patternTransformHomography(
  transform: PatternTransform,
  size: PatternSize
): Homography {
  const scale = isResized(transform) ? transform.resizePercent / 100 : 1
  // The resize is about the pattern's own origin. Flips and turns then act on the resized page,
  // so their centre follows it instead of staying at the original page's centre.
  const cx = (size.width * scale) / 2
  const cy = (size.height * scale) / 2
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
  const pose = multiplyHomography(
    multiplyHomography(multiplyHomography(fromCentre, rotate), mirror),
    toCentre
  )
  if (!isResized(transform)) return pose
  const resize: Homography = [scale, 0, 0, 0, scale, 0, 0, 0, 1]
  return multiplyHomography(pose, resize)
}

/** The page point a pattern point lands on under this pose. */
export function applyPatternTransform(
  point: Point,
  transform: PatternTransform,
  size: PatternSize
): Point {
  return applyHomography(patternTransformHomography(transform, size), point)
}
