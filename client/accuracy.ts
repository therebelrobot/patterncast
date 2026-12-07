import type { Point } from './homography'
import { formatLength, type UnitSystem } from './units'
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

/**
 * The accuracy implied by four placed corners, or null when they cannot give one.
 *
 * `markerMm` is the known edge the corners belong to: the marker's square in the printed path,
 * or the measured rectangle's width in the printerless one. `cornerErrorPx` defaults to the
 * detector's precision; a hand-placed corner passes its own, larger figure ([#49]).
 */
export function accuracyOf(
  corners: readonly Point[],
  markerMm: number,
  cornerErrorPx: number = CORNER_ERROR_PX,
  heightMm: number = markerMm
): Accuracy | null {
  const pxPerMm = pixelsPerMillimetre(corners, markerMm, heightMm)
  if (pxPerMm === null || !Number.isFinite(pxPerMm) || pxPerMm <= 0) return null
  const errorMm = cornerErrorPx / pxPerMm
  return {
    pxPerMm,
    errorMm,
    verdict: errorMm <= GOOD_ERROR_MM ? 'good' : 'coarse'
  }
}

export function accuracyOfDetectedCorners(
  corners: readonly Point[],
  markerMm: number,
  upscale: number
): Accuracy | null {
  const factor = Number.isFinite(upscale) && upscale > 1 ? upscale : 1
  return accuracyOf(corners, markerMm, CORNER_ERROR_PX * factor)
}

export interface AccuracyLine {
  readonly lead: string
  readonly measurement: string
  readonly tail: string
}

export function accuracyLine(
  accuracy: Accuracy,
  unit: UnitSystem,
  reference: 'the marker' | 'the first corner'
): AccuracyLine {
  const measurement = formatLength(accuracy.errorMm, unit)
  return accuracy.verdict === 'coarse'
    ? { lead: 'Too coarse to cut against — ±', measurement, tail: ` at ${reference}.` }
    : { lead: 'Good to about ±', measurement, tail: ` at ${reference}.` }
}
