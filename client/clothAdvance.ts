import { applyHomography, type Homography, type Point } from './homography'

/**
 * Cloth advance: moving the overlay with the fabric by a measured distance (#160).
 *
 * This is the first step from the cloth-advance exploration (#42): a session-only translation in
 * the sheet's plane, in sheet space before the marker solve and before the calibration nudge. The
 * sheet's axes are x right and y down, matching the reference corners. Nothing here is stored.
 */

export type ClothAdvance = Point

export const NO_CLOTH_ADVANCE: ClothAdvance = { x: 0, y: 0 }

export type AdvanceDirection = 'down' | 'up' | 'right' | 'left'

export const ADVANCE_DIRECTIONS: ReadonlyArray<{
  readonly id: AdvanceDirection
  readonly label: string
}> = [
  { id: 'down', label: 'Down the sheet' },
  { id: 'up', label: 'Up the sheet' },
  { id: 'right', label: 'Right across the sheet' },
  { id: 'left', label: 'Left across the sheet' }
]

/** Turn a measured distance and chosen pull direction into a sheet-plane translation. */
export function advanceVector(distanceMm: number, direction: AdvanceDirection): ClothAdvance {
  switch (direction) {
    case 'down':
      return { x: 0, y: distanceMm }
    case 'up':
      return { x: 0, y: -distanceMm }
    case 'right':
      return { x: distanceMm, y: 0 }
    case 'left':
      return { x: -distanceMm, y: 0 }
  }
}

/** Add a measured advance to the session's accumulated cloth-frame origin. */
export function addAdvance(current: ClothAdvance, delta: ClothAdvance): ClothAdvance {
  return { x: current.x + delta.x, y: current.y + delta.y }
}

export function hasAdvance(advance: ClothAdvance): boolean {
  return advance.x !== 0 || advance.y !== 0
}

/** The sheet-plane translation T_sheet(c) as a homography. */
export function clothTranslationHomography(advanceMm: ClothAdvance): Homography {
  return [1, 0, advanceMm.x, 0, 1, advanceMm.y, 0, 0, 1]
}

/** A readable accumulated offset made from the current unit's own formatter. */
export function advanceReadout(
  advance: ClothAdvance,
  format: (mm: number) => string
): string {
  const parts: string[] = []
  if (advance.y !== 0) parts.push(`${advance.y > 0 ? 'Down' : 'Up'} ${format(Math.abs(advance.y))}`)
  if (advance.x !== 0) {
    parts.push(`${advance.x > 0 ? 'Right' : 'Left'} ${format(Math.abs(advance.x))}`)
  }
  return parts.join(' · ')
}

/**
 * Whether the advanced pattern has left the camera frame entirely.
 *
 * This never clamps or wraps the advance; it only reports when the pattern's projected bounding
 * box no longer overlaps the frame, so the UI can say so and offer a reset.
 */
export function patternOutsideView(options: {
  readonly transform: Homography
  readonly widthPx: number
  readonly heightPx: number
  readonly frameWidth: number
  readonly frameHeight: number
}): boolean {
  if (
    options.widthPx <= 0 ||
    options.heightPx <= 0 ||
    options.frameWidth <= 0 ||
    options.frameHeight <= 0
  ) {
    return false
  }
  const corners = [
    { x: 0, y: 0 },
    { x: options.widthPx, y: 0 },
    { x: options.widthPx, y: options.heightPx },
    { x: 0, y: options.heightPx }
  ].map((point) => applyHomography(options.transform, point))
  if (corners.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    return true
  }
  const xs = corners.map((point) => point.x)
  const ys = corners.map((point) => point.y)
  return (
    Math.max(...xs) < 0 ||
    Math.min(...xs) > options.frameWidth ||
    Math.max(...ys) < 0 ||
    Math.min(...ys) > options.frameHeight
  )
}
