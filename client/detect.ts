import jsAruco from 'js-aruco2'
import type { Point } from './homography'

/**
 * Fiducial detection — find the calibration sheet's ArUco marker in a camera frame.
 *
 * Wraps `js-aruco2` (MIT, zero runtime dependencies) so nothing else in the app depends on that
 * library's shape. The marker is the classic 5×5 dictionary — the same one `aruco-marker` prints
 * on the sheet (`FIDUCIAL_ID`) — so generation and detection agree by construction.
 * `test/detect.test.ts` draws the marker and asserts it comes back as the same id, so a drift
 * between the two libraries fails loudly rather than silently losing the fiducial.
 *
 * Everything here is over plain pixels: no canvas, no DOM. The camera lives in `camera.ts` and the
 * overlay in `overlay.ts`.
 */

/** ImageData-shaped input. The detector reads RGBA bytes and nothing else. */
export interface Frame {
  readonly data: Uint8ClampedArray
  readonly width: number
  readonly height: number
}

/** Four corners, clockwise from the top-left, in image pixels. */
export type Quad = readonly [Point, Point, Point, Point]

export interface Fiducial {
  readonly id: number
  readonly corners: Quad
}

/** The dictionary `aruco-marker` prints with, and `js-aruco2` detects with. */
const DICTIONARY = 'ARUCO'

type DetectorInstance = InstanceType<typeof jsAruco.AR.Detector>

/**
 * One detector per frame size.
 *
 * The detector keeps its scratch buffers between calls and never shrinks them, so reusing one
 * instance across a size change would read stale pixels. A camera's frame size is fixed, so this
 * allocates once and stays put.
 */
let cached: { width: number; height: number; detector: DetectorInstance } | null = null

function detectorFor(width: number, height: number): DetectorInstance {
  if (!cached || cached.width !== width || cached.height !== height) {
    cached = { width, height, detector: new jsAruco.AR.Detector({ dictionaryName: DICTIONARY }) }
  }
  return cached.detector
}

function asQuad(corners: readonly Point[]): Quad | null {
  const [a, b, c, d] = corners
  if (!a || !b || !c || !d) return null
  return [
    { x: a.x, y: a.y },
    { x: b.x, y: b.y },
    { x: c.x, y: c.y },
    { x: d.x, y: d.y }
  ]
}

/** Every ArUco marker in the frame, as plain points. */
export function detectMarkers(frame: Frame): Fiducial[] {
  const raw = detectorFor(frame.width, frame.height).detect({
    data: frame.data,
    width: frame.width,
    height: frame.height
  })

  const found: Fiducial[] = []
  for (const marker of raw) {
    const corners = asQuad(marker.corners)
    if (corners) found.push({ id: marker.id, corners })
  }
  return found
}

/** The calibration marker, if the frame contains it. */
export function detectFiducial(frame: Frame, id: number): Fiducial | null {
  return detectMarkers(frame).find((marker) => marker.id === id) ?? null
}
