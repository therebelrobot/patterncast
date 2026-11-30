import { arucoMarkerMatrix } from 'aruco-marker'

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

/** The printed ruler: 100 mm long, a tick every millimetre, a labelled mark every centimetre. */
export const RULER_LENGTH_MM = 100
export const RULER_MINOR_MM = 1
export const RULER_MAJOR_EVERY = 10

export interface RulerTick {
  readonly index: number
  readonly xMm: number
  readonly major: boolean
  /** Centimetres, or null on a minor tick. */
  readonly label: string | null
}

/** Tick positions along the ruler, from 0 to `lengthMm` inclusive. */
export function rulerTicks(
  lengthMm: number = RULER_LENGTH_MM,
  minorMm: number = RULER_MINOR_MM,
  majorEvery: number = RULER_MAJOR_EVERY
): RulerTick[] {
  const count = Math.round(lengthMm / minorMm)
  const ticks: RulerTick[] = []
  for (let index = 0; index <= count; index += 1) {
    const xMm = index * minorMm
    const major = index % majorEvery === 0
    ticks.push({
      index,
      xMm,
      major,
      label: major ? String(Number((xMm / 10).toFixed(2))) : null
    })
  }
  return ticks
}

/** The ArUco marker, printed at a known size so the camera gets a scale reference. */
export const FIDUCIAL_SIZE_MM = 40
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
