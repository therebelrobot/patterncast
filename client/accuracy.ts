import type { Point } from './homography'
import { pixelsPerMillimetre } from './overlay'

/**
 * The accuracy budget for the cast overlay (#4).
 *
 * The overlay is a homography solved from one printed marker, so its error is not a single number.
 * What can be said honestly, per frame:
 *
 * - **Resolution** — measured. The marker reads at some pixels per millimetre; our detector locates
 *   a marker corner to about `CORNER_ERROR_PX` pixels, so the overlay is good to roughly that many
 *   pixels over *at the marker* — a fraction of a millimetre when the phone is held close.
 * - **Distance** — both the corner error and the lens's own distortion grow away from the marker, so
 *   accuracy is best there and worse across the sheet.
 * - **Flatness** — the maths assumes the cloth is a plane. A draped or curved cloth breaks the
 *   homography outright; the failure is not gradual.
 * - **The print** — everything scales with the sheet. A marker printed at the wrong size (an
 *   uncompensated printer) mis-scales the whole overlay.
 *
 * So the overlay is a **cutting guide, not a printed pattern**. Where millimetres matter, measure.
 */

/** How precisely the detector locates a marker corner, in image pixels. */
export const CORNER_ERROR_PX = 1.5
/** The error at the marker, in millimetres, that is good enough to cut against. */
export const GOOD_ERROR_MM = 1
/** The resolution that achieves it — the tolerance below which the overlay is too coarse. */
export const MIN_PX_PER_MM = CORNER_ERROR_PX / GOOD_ERROR_MM

export type AccuracyVerdict = 'good' | 'coarse'

export interface Accuracy {
  /** Measured resolution at the marker, in image pixels per millimetre. */
  readonly pxPerMm: number
  /** Implied localisation error at the marker, in millimetres (±). */
  readonly errorMm: number
  readonly verdict: AccuracyVerdict
}

/** The accuracy implied by a detected marker, or null when the corners cannot give one. */
export function accuracyOf(corners: readonly Point[], markerMm: number): Accuracy | null {
  const pxPerMm = pixelsPerMillimetre(corners, markerMm)
  if (pxPerMm === null || !Number.isFinite(pxPerMm) || pxPerMm <= 0) return null
  const errorMm = CORNER_ERROR_PX / pxPerMm
  return {
    pxPerMm,
    errorMm,
    verdict: pxPerMm >= MIN_PX_PER_MM ? 'good' : 'coarse'
  }
}
