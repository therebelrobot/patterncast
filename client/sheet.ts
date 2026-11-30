import { arucoMarkerMatrix } from 'aruco-marker'
import { DEFAULT_UNITS, INCH_MM, type UnitSystem } from './units'

/**
 * The calibration sheet's geometry, as pure numbers in millimetres.
 *
 * The sheet has two jobs: give the camera a known-scale, known-pose reference, and let a person
 * confirm the print is true size with a real ruler. Both jobs are arithmetic, so both live here,
 * away from the DOM. The physical page box lives in the swapped print stylesheets
 * (`client/public/print-*.css`) because `@page` cannot be set from a class; `test/sheet.test.ts`
 * asserts the two agree.
 */

export type PaperId = 'a4' | 'letter'

export interface PaperSize {
  readonly id: PaperId
  readonly name: string
  readonly widthMm: number
  readonly heightMm: number
}

export const PAPER_SIZES: Readonly<Record<PaperId, PaperSize>> = {
  a4: { id: 'a4', name: 'A4', widthMm: 210, heightMm: 297 },
  letter: { id: 'letter', name: 'Letter', widthMm: 215.9, heightMm: 279.4 }
}

export const PAPER_IDS: readonly PaperId[] = ['a4', 'letter']

/**
 * The paper the sheet is laid out for, by default.
 *
 * Letter, for the same reason the ruler is imperial: it is what the printer in front of the
 * person is loaded with, and a sheet laid out for one paper and printed on the other is scaled
 * by the driver — a 6 in ruler came out ⅜ in short exactly that way. A4 stays selectable.
 *
 * `test/sheet.test.ts` fails if this changes.
 */
export const DEFAULT_PAPER: PaperId = 'letter'

/**
 * The sheet's inner margins. The component sets them inline from these, so the fit check in
 * `test/sheet.test.ts` and the printed page cannot disagree.
 */
export const SHEET_MARGIN_TOP_MM = 20
export const SHEET_MARGIN_SIDE_MM = 12

/** The printable width of a sheet — what a ruler has to fit inside. */
export function printableWidthMm(paper: PaperSize): number {
  return paper.widthMm - 2 * SHEET_MARGIN_SIDE_MM
}

export type TickTier = 'major' | 'half' | 'quarter' | 'minor'

export interface RulerTick {
  readonly index: number
  readonly xMm: number
  readonly tier: TickTier
  /** The measurement at a labelled tick, in the strip's own unit; null elsewhere. */
  readonly label: string | null
}

export interface RulerScale {
  readonly unit: UnitSystem
  /** Distance between the smallest ticks. */
  readonly stepMm: number
  /** Number of steps; the strip is `count * stepMm` long. */
  readonly count: number
  /** Index divisors that earn a taller tick, tallest first. */
  readonly emphasis: ReadonlyArray<{ readonly every: number; readonly tier: TickTier }>
  /** Index divisor that earns a printed label. */
  readonly labelEvery: number
  readonly labelOf: (index: number) => string
}

/**
 * Two rulers, the same sheet. Imperial is what the default is set to: a person checking the
 * print against the ruler on the wall is almost always holding inches.
 */
export const RULER_SCALES: Readonly<Record<UnitSystem, RulerScale>> = {
  imperial: {
    unit: 'imperial',
    stepMm: INCH_MM / 16,
    count: 6 * 16,
    emphasis: [
      { every: 16, tier: 'major' },
      { every: 8, tier: 'half' },
      { every: 4, tier: 'quarter' }
    ],
    labelEvery: 16,
    labelOf: (index) => String(index / 16)
  },
  metric: {
    unit: 'metric',
    stepMm: 1,
    count: 100,
    emphasis: [
      { every: 10, tier: 'major' },
      { every: 5, tier: 'half' }
    ],
    labelEvery: 10,
    labelOf: (index) => String(index / 10)
  }
}

/** Tick positions along the ruler, from 0 to the strip's end inclusive. */
export function rulerTicks(unit: UnitSystem = DEFAULT_UNITS, correction = 1): RulerTick[] {
  const scale = RULER_SCALES[unit]
  const ticks: RulerTick[] = []
  for (let index = 0; index <= scale.count; index += 1) {
    const tier = scale.emphasis.find((mark) => index % mark.every === 0)?.tier ?? 'minor'
    ticks.push({
      index,
      xMm: index * scale.stepMm * correction,
      tier,
      label: index % scale.labelEvery === 0 ? scale.labelOf(index) : null
    })
  }
  return ticks
}

export function rulerLengthMm(unit: UnitSystem = DEFAULT_UNITS, correction = 1): number {
  const scale = RULER_SCALES[unit]
  return scale.count * scale.stepMm * correction
}

/**
 * How far the sheet may be counter-scaled to compensate for a printer.
 *
 * When a printer prints short, the sheet is drawn long — every true-size length multiplied by
 * `1 / printer scale` — so the next print lands at 1:1. The upper bound keeps the longest ruler
 * (6 in, imperial) inside the narrowest printable width (A4); `test/sheet.test.ts` asserts it, so
 * a correction can never run the ruler off the page. The lower bound stops a mistyped measurement
 * from shrinking the sheet to nothing.
 */
export const MIN_CORRECTION = 0.5
export const MAX_CORRECTION = 1.2

export function clampCorrection(correction: number): number {
  if (!Number.isFinite(correction) || correction <= 0) return 1
  return Math.min(MAX_CORRECTION, Math.max(MIN_CORRECTION, correction))
}

/**
 * The ArUco marker, printed at a known size so the camera gets a scale reference.
 *
 * A fixed physical size, deliberately **not** dependent on the unit setting: if it changed with
 * the units, a sheet printed in one unit and read by an app set to the other would be off by
 * about 1.6%, silently. Two inches, because the default unit is imperial and a round number
 * reads as intentional on the sheet.
 */
export const FIDUCIAL_SIZE_MM = 2 * INCH_MM
/** Marker id in the classic 5×5 ArUco dictionary (0–1023), picked for a balanced pattern. */
export const FIDUCIAL_ID = 22
/** The marker is 5×5 data cells inside a one-cell black border. */
export const FIDUCIAL_CELLS = 5
export const FIDUCIAL_VIEWBOX = FIDUCIAL_CELLS + 2

/** Registration crosses: `size` mm across, `inset` mm in from each page corner. */
export const REGISTRATION_SIZE_MM = 4
export const REGISTRATION_INSET_MM = 10

export interface FiducialCell {
  readonly x: number
  readonly y: number
}

/**
 * The marker's white cells, in a `FIDUCIAL_VIEWBOX` grid, as the marker's own renderer draws
 * them: a black square with a white cell wherever the bit is set. Rendering this ourselves keeps
 * the fiducial crisp in print and out of `dangerouslySetInnerHTML`.
 */
export function fiducialCells(id: number = FIDUCIAL_ID): FiducialCell[] {
  const matrix = arucoMarkerMatrix(id)
  const cells: FiducialCell[] = []
  for (let x = 0; x < FIDUCIAL_CELLS; x += 1) {
    for (let y = 0; y < FIDUCIAL_CELLS; y += 1) {
      if (matrix[x]?.[y] === 1) cells.push({ x: x + 1, y: y + 1 })
    }
  }
  return cells
}
