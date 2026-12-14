/**
 * Pan and zoom for the handheld's view of the rig.
 *
 * The rig's camera stays where it is; this is a window onto its picture, so the person can move
 * around the cloth without moving the camera and destroying the overlay's lock. It is a pure
 * 2D transform — the stage is one element scaled and translated as a whole, so the video and the
 * overlay drawn over it can never drift apart.
 *
 * Coordinates are CSS pixels of the container. `scale` 1 shows the whole frame; below that there
 * is nothing to see, so it is clamped.
 */

export interface View {
  readonly scale: number
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Point {
  readonly x: number
  readonly y: number
}

export const NO_VIEW: View = { scale: 1, x: 0, y: 0 }

/**
 * One step of the zoom buttons, and of a tap on the picture (#61).
 *
 * 4× on a 720p frame is past the useful detail; more would be empty magnification. This is the
 * documented ceiling: `clampView` and `zoomAt` enforce it for buttons, taps, pinch and keyboard
 * alike, so no gesture can take the cast past it.
 */
export const ZOOM_STEP = 1.5
export const MIN_SCALE = 1
export const MAX_SCALE = 4

/** Keeps the picture covering the container: no gap at an edge, and no empty space at 1×. */
export function clampView(view: View, size: Size): View {
  const scale = clamp(view.scale, MIN_SCALE, MAX_SCALE)
  const width = Math.max(0, size.width)
  const height = Math.max(0, size.height)
  return {
    scale,
    x: clamp(view.x, width - width * scale, 0),
    y: clamp(view.y, height - height * scale, 0)
  }
}

/** Zooms to `scale`, keeping the content under `focus` where it is on screen. */
export function zoomAt(view: View, scale: number, focus: Point, size: Size): View {
  const next = clamp(scale, MIN_SCALE, MAX_SCALE)
  const ratio = next / view.scale
  return clampView(
    {
      scale: next,
      x: focus.x - (focus.x - view.x) * ratio,
      y: focus.y - (focus.y - view.y) * ratio
    },
    size
  )
}

/** One step toward the tapped or focused point, bounded by the same ceiling as every other zoom. */
export function zoomInAt(view: View, focus: Point, size: Size): View {
  return zoomAt(view, view.scale * ZOOM_STEP, focus, size)
}

/** Drags the picture by a distance in container pixels. */
export function panBy(view: View, dx: number, dy: number, size: Size): View {
  return clampView({ scale: view.scale, x: view.x + dx, y: view.y + dy }, size)
}

/** The CSS transform for the stage, from the same numbers the maths used. */
export function viewTransform(view: View): string {
  return `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
}

/** Whether the picture is moved away from its resting position. */
export function isMoved(view: View): boolean {
  return view.scale !== 1 || view.x !== 0 || view.y !== 0
}

function clamp(value: number, low: number, high: number): number {
  // A non-finite value (a degenerate pinch, a missing rect) lands back at rest rather than NaN.
  if (!Number.isFinite(value)) return low > 0 ? low : 0
  return Math.min(high, Math.max(low, value))
}
