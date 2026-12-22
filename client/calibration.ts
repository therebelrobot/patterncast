import { accuracyOf, type Accuracy } from './accuracy'
import { homographyFromPoints, type Point } from './homography'

/**
 * Calibration state — the printed marker and the printerless rectangle.
 *
 * The printed path is the default: a marker on a true-size sheet gives four corners whose real
 * geometry is known. The manual path asks for the same four corners, but a person places them on
 * a rectangle they have measured — a cutting mat's grid, or a square taped down and measured.
 * From that point on both paths are identical: four image corners, four millimetre corners, one
 * homography, one accuracy figure.
 *
 * Everything here is pure and session-scoped. Corners are stored as fractions of the camera
 * frame, not pixels, so a different display size cannot move them; no calibration is persisted.
 */

export type CalibrationMethod = 'printed' | 'manual'

/** Four corners, clockwise from the top-left, as fractions of the camera frame. */
export type NormalizedQuad = readonly [Point, Point, Point, Point]

export interface ManualCalibration {
  readonly method: 'manual'
  readonly widthMm: number
  readonly heightMm: number
  readonly corners: NormalizedQuad
  /** The camera frame the corners were placed in, to catch a camera change before casting. */
  readonly frame: { readonly width: number; readonly height: number }
  /** The camera that was used, when the browser exposes one — corners belong to that lens. */
  readonly deviceId?: string
  /** Hand-placement error at the time of placement, in camera-frame pixels. */
  readonly cornerErrorPx: number
}

export type Calibration = { readonly method: 'printed' } | ManualCalibration

export const PRINTED_CALIBRATION: Calibration = { method: 'printed' }

export const CORNER_NAMES: readonly [string, string, string, string] = [
  'Top left',
  'Top right',
  'Bottom right',
  'Bottom left'
]

/** A finger on a phone screen places a handle about this precisely, in screen pixels. */
export const HANDLE_PRECISION_PX = 3
/** One press of an arrow key, in screen pixels. Shift makes it a coarse correction. */
export const NUDGE_PX = 2
export const NUDGE_LARGE_PX = 10

/** The first corners offered before a person has placed any: a centred rectangle. */
export const DEFAULT_CORNERS: NormalizedQuad = [
  { x: 0.25, y: 0.25 },
  { x: 0.75, y: 0.25 },
  { x: 0.75, y: 0.75 },
  { x: 0.25, y: 0.75 }
]

/** The real rectangle, in millimetres from its top-left, clockwise. */
export function rectangleCorners(widthMm: number, heightMm: number): [Point, Point, Point, Point] {
  return [
    { x: 0, y: 0 },
    { x: widthMm, y: 0 },
    { x: widthMm, y: heightMm },
    { x: 0, y: heightMm }
  ]
}

/** Turn the stored fractions into pixels in a frame of this size. */
export function frameCorners(
  corners: NormalizedQuad,
  width: number,
  height: number
): [Point, Point, Point, Point] {
  return [
    { x: corners[0].x * width, y: corners[0].y * height },
    { x: corners[1].x * width, y: corners[1].y * height },
    { x: corners[2].x * width, y: corners[2].y * height },
    { x: corners[3].x * width, y: corners[3].y * height }
  ]
}

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

/** Move one corner by a number of *screen* pixels, keeping it inside the frame. */
export function nudgeCorner(
  corners: NormalizedQuad,
  index: number,
  dxScreenPx: number,
  dyScreenPx: number,
  displayWidth: number,
  displayHeight: number
): NormalizedQuad {
  const corner = corners[index]
  if (!corner) return corners
  const moved = {
    x: clamp(corner.x + dxScreenPx / Math.max(1, displayWidth)),
    y: clamp(corner.y + dyScreenPx / Math.max(1, displayHeight))
  }
  return corners.map((point, i) => (i === index ? moved : point)) as unknown as NormalizedQuad
}

/** The next corner in the clockwise order, wrapping at the end. */
export function nextCorner(index: number): number {
  return (index + 1) % 4
}

/** Convert the screen-space precision of a handle into camera-frame pixels. */
export function manualCornerErrorPx(frameWidth: number, displayWidth: number): number {
  return (HANDLE_PRECISION_PX * frameWidth) / Math.max(1, displayWidth)
}

/** Cross product of two edges of a quad; its sign is the turn at `b`. */
function turn(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

/**
 * Four placed corners that cannot define a plane are not a calibration. A homography also exists
 * for a concave or self-intersecting ordering, but its line at infinity crosses the rectangle and
 * sends part of the cast to infinity, so the corners must also form a convex quad in order.
 */
export function isQuadUsable(corners: readonly Point[]): boolean {
  if (corners.length !== 4) return false
  if (homographyFromPoints(rectangleCorners(1, 1), corners) === null) return false
  const turns = corners.map((_, index) => {
    const a = corners[index]
    const b = corners[(index + 1) % 4]
    const c = corners[(index + 2) % 4]
    if (!a || !b || !c) return 0
    const value = turn(a, b, c)
    return value > 0 ? 1 : value < 0 ? -1 : 0
  })
  const first = turns[0]
  return first !== undefined && first !== 0 && turns.every((value) => value === first)
}

/**
 * The accuracy a manual calibration can claim, in the same terms as the printed one.
 *
 * The corners are exact fractions, so the resolution comes from the frame they were placed in;
 * the error comes from how precisely a hand can place a handle on the phone's screen.
 */
export function manualAccuracy(
  calibration: ManualCalibration,
  width: number = calibration.frame.width,
  height: number = calibration.frame.height
): Accuracy | null {
  const corners = frameCorners(calibration.corners, width, height)
  return accuracyOf(
    corners,
    calibration.widthMm,
    calibration.cornerErrorPx,
    calibration.heightMm
  )
}

/**
 * A calibration belongs to the camera it was made on. A changed frame shape would warp the
 * pattern by a different amount, so refuse it rather than draw a quietly wrong overlay.
 */
export function sameFrameShape(
  a: { readonly width: number; readonly height: number },
  b: { readonly width: number; readonly height: number }
): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false
  return Math.abs(a.width / a.height - b.width / b.height) < 0.02
}

/**
 * The same camera, when both sides can name it. A device ID may be absent — a remote stream has
 * none, and some browsers hide it — in which case frame shape is the only check available.
 */
export function sameCamera(a: string | undefined, b: string | undefined): boolean {
  return !a || !b || a === b
}
