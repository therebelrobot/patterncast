import {
  applyHomography,
  homographyFromPoints,
  multiplyHomography,
  nudgeHomography,
  type Homography,
  type Nudge,
  type Point
} from './homography'
import type { ExtractedPath, PathCommand } from './outline'
import { clothTranslationHomography, type ClothAdvance } from './clothAdvance'

/**
 * The overlay: where the pattern lands on the cloth.
 *
 * The camera sees the calibration sheet's ArUco marker; the marker is a known square, so its four
 * detected corners give a homography from **millimetres at the marker** to **image pixels**. The
 * pattern is a page of millimetres, so the same homography draws it at true scale, anchored at the
 * marker's top-left corner; the nudge moves it from there. A flat surface is assumed throughout —
 * a draped cloth breaks it, which the UI has to say (#4).
 *
 * Pure: the arithmetic of the transform and the warp. The canvas lives in `CameraScreen`, the
 * detection in `detect.ts`, the homography itself in `homography.ts`.
 */

/** The four corners of the marker square, in millimetres from its top-left, clockwise. */
export function fiducialSquare(sizeMm: number): [Point, Point, Point, Point] {
  return [
    { x: 0, y: 0 },
    { x: sizeMm, y: 0 },
    { x: sizeMm, y: sizeMm },
    { x: 0, y: sizeMm }
  ]
}

/** A plain scale, as a homography — for turning page pixels into millimetres. */
function scaleHomography(k: number): Homography {
  return [k, 0, 0, 0, k, 0, 0, 0, 1]
}

/**
 * The full transform from **pattern page pixels** to **image pixels**, or null if the marker's
 * corners are degenerate.
 *
 * `detected` are the marker's corners in image pixels, clockwise from its top-left (the order
 * `detect.ts` returns); `markerMm` is the marker's real edge length; `mmPerPx` turns the pattern's
 * extraction pixels into millimetres; `nudge` is the manual correction applied in image space.
 */
export function overlayHomography(options: {
  readonly detected: readonly Point[]
  readonly markerMm: number
  readonly mmPerPx: number
  readonly nudge: Nudge
  readonly advanceMm?: ClothAdvance
}): Homography | null {
  return overlayHomographyForReference({
    detected: options.detected,
    reference: fiducialSquare(options.markerMm),
    mmPerPx: options.mmPerPx,
    nudge: options.nudge,
    advanceMm: options.advanceMm
  })
}

/**
 * The same transform from an arbitrary four-corner reference in millimetres.
 *
 * The printerless path ([#49]) supplies the measured rectangle's corners instead of the
 * marker's square; everything after the solve is identical.
 */
export function overlayHomographyForReference(options: {
  readonly detected: readonly Point[]
  readonly reference: readonly Point[]
  readonly mmPerPx: number
  readonly nudge: Nudge
  /** A session-only translation in sheet space before the marker solve and the nudge (#160). */
  readonly advanceMm?: ClothAdvance
}): Homography | null {
  const millimetres = homographyFromPoints(options.reference, options.detected)
  if (!millimetres) return null
  const sheetToImage = options.advanceMm
    ? multiplyHomography(millimetres, clothTranslationHomography(options.advanceMm))
    : millimetres
  const pageToImage = multiplyHomography(sheetToImage, scaleHomography(options.mmPerPx))
  return multiplyHomography(nudgeHomography(options.nudge), pageToImage)
}

/**
 * Warp a path's commands through a homography.
 *
 * Straight segments stay straight, so their endpoints are enough. A Bézier's control points are
 * mapped directly: the projective image of a Bézier is not exactly a Bézier, but the deviation is
 * far below a pencil line, and this is a cutting guide.
 */
export function warpCommands(commands: readonly PathCommand[], h: Homography): PathCommand[] {
  const at = (x: number, y: number): Point => applyHomography(h, { x, y })
  const warped: PathCommand[] = []
  for (const command of commands) {
    switch (command.op) {
      case 'M': {
        const p = at(command.x, command.y)
        warped.push({ op: 'M', x: p.x, y: p.y })
        break
      }
      case 'L': {
        const p = at(command.x, command.y)
        warped.push({ op: 'L', x: p.x, y: p.y })
        break
      }
      case 'C': {
        const c1 = at(command.x1, command.y1)
        const c2 = at(command.x2, command.y2)
        const p = at(command.x, command.y)
        warped.push({ op: 'C', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: p.x, y: p.y })
        break
      }
      case 'Q': {
        const c = at(command.x1, command.y1)
        const p = at(command.x, command.y)
        warped.push({ op: 'Q', x1: c.x, y1: c.y, x: p.x, y: p.y })
        break
      }
      case 'Z':
        warped.push({ op: 'Z' })
        break
    }
  }
  return warped
}

/** Every path, warped through the same homography. */
export function warpPaths(paths: readonly ExtractedPath[], h: Homography): ExtractedPath[] {
  return paths.map((path) => ({ paint: path.paint, commands: warpCommands(path.commands, h) }))
}

/**
 * The apparent resolution of the reference quad, in image pixels per millimetre.
 *
 * A marker is square, so its width is enough for both edges. A printerless rectangle has its own
 * height, passed here when the edges differ; averaging the two resolutions keeps the figure
 * honest whichever way the rectangle is shaped.
 */
export function pixelsPerMillimetre(
  detected: readonly Point[],
  markerMm: number,
  heightMm: number = markerMm
): number | null {
  const a = detected[0]
  const b = detected[1]
  const left = detected[3]
  if (!a || !b || !left || markerMm <= 0 || heightMm <= 0) return null
  const topEdge = Math.hypot(b.x - a.x, b.y - a.y) / markerMm
  const leftEdge = Math.hypot(a.x - left.x, a.y - left.y) / heightMm
  return (topEdge + leftEdge) / 2
}
