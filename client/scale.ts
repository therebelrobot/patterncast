/**
 * Print-scale correction.
 *
 * A calibration sheet is only worth anything if the print is true size, and printers quietly
 * scale pages — iOS especially. The sheet carries a ruler for exactly that check: the person
 * measures it against a real ruler, and these two numbers give the printer's scale, so the overlay
 * can be told what the page's "known" sizes (the fiducial, the registration marks) really are.
 */

export interface PrintMeasurement {
  /** The length the ruler is meant to be, in millimetres. */
  readonly nominalMm: number
  /** What the person actually measured on paper, in millimetres. */
  readonly measuredMm: number
}

export interface PrintScale {
  /** measured / nominal: 1 is true size, 0.9375 is 6.25% short. */
  readonly factor: number
  /** The factor as a percentage, for display. */
  readonly percent: number
}

/** The printer's scale from a ruler the person measured, or null if the numbers are unusable. */
export function printScale(measurement: PrintMeasurement): PrintScale | null {
  if (!(measurement.nominalMm > 0) || !(measurement.measuredMm > 0)) return null
  const factor = measurement.measuredMm / measurement.nominalMm
  return { factor, percent: factor * 100 }
}

/** The true size of something printed at `nominalMm`, given the printer's scale. */
export function trueSizeMm(nominalMm: number, scale: PrintScale): number {
  return nominalMm * scale.factor
}

/** How far off true size a scale is, as a percentage (0 means true size). */
export function scaleErrorPercent(scale: PrintScale): number {
  return (scale.factor - 1) * 100
}
