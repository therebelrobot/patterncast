import {
  FIDUCIAL_ID,
  FIDUCIAL_SIZE_MM,
  FIDUCIAL_VIEWBOX,
  REGISTRATION_INSET_MM,
  REGISTRATION_SIZE_MM,
  SHEET_MARGIN_SIDE_MM,
  SHEET_MARGIN_TOP_MM,
  fiducialCells,
  rulerLengthMm,
  rulerTicks,
  sheetCopy,
  type PaperId
} from '../sheet'
import type { UnitSystem } from '../units'

const CELLS = fiducialCells(FIDUCIAL_ID)

const CORNERS = [
  { key: 'tl', left: true, top: true },
  { key: 'tr', left: false, top: true },
  { key: 'bl', left: true, top: false },
  { key: 'br', left: false, top: false }
] as const

/**
 * The calibration sheet: a page a person prints at 100% and a camera reads.
 *
 * It carries the ArUco fiducial (known size, so the camera gets scale), registration crosses at
 * known corners, and a ruler strip — the human check that the print really is true size. The
 * ruler is imperial by default, because that is the ruler most people will hold it up against.
 *
 * `correction` counter-scales the true-size lengths so a printer that prints short still lands at
 * 1:1 on the next print (see `client/sheet.ts`); the block is centred, so it grows symmetrically.
 * The words come from `sheetCopy`, the same source the PDF uses, so the two can never disagree.
 *
 * The physical page box comes from the swapped `print-*.css`, which owns `@page`.
 */
export function CalibrationSheet({
  paper,
  unit,
  correction = 1
}: {
  readonly paper: PaperId
  readonly unit: UnitSystem
  readonly correction?: number
}) {
  const copy = sheetCopy(paper, unit, correction)
  const ticks = rulerTicks(unit, correction)
  const rulerWidthMm = rulerLengthMm(unit, correction)
  const fiducialMm = FIDUCIAL_SIZE_MM * correction
  const registrationMm = REGISTRATION_SIZE_MM * correction
  const inset = `${REGISTRATION_INSET_MM}mm`
  const registration = `${registrationMm}mm`

  return (
    <div
      className="sheet-page"
      style={{
        padding: `${SHEET_MARGIN_TOP_MM}mm ${SHEET_MARGIN_SIDE_MM}mm`
      }}
    >
      {CORNERS.map((corner) => (
        <svg
          key={corner.key}
          className="reg"
          style={{
            left: corner.left ? inset : undefined,
            right: corner.left ? undefined : inset,
            top: corner.top ? inset : undefined,
            bottom: corner.top ? undefined : inset
          }}
          width={registration}
          height={registration}
          viewBox="0 0 4 4"
          aria-hidden="true"
        >
          <path d="M2 0 V4 M0 2 H4" stroke="#000" strokeWidth="0.3" fill="none" />
        </svg>
      ))}

      <h2 className="sheet-title">{copy.title}</h2>

      {copy.compensating !== null && <p className="sheet-compensating">{copy.compensating}</p>}

      <p className="sheet-lead">{copy.lead}</p>

      <div className="ruler" style={{ width: `${rulerWidthMm}mm` }}>
        {ticks.map((tick) => (
          <span key={tick.index} className={`tick ${tick.tier}`} style={{ left: `${tick.xMm}mm` }}>
            {tick.label !== null && <em>{tick.label}</em>}
          </span>
        ))}
      </div>
      <p className="sheet-caption">{copy.rulerCaption}</p>
      <p className="sheet-hint">{copy.hint}</p>

      <div className="fiducial">
        <svg
          viewBox={`0 0 ${FIDUCIAL_VIEWBOX} ${FIDUCIAL_VIEWBOX}`}
          width={`${fiducialMm}mm`}
          height={`${fiducialMm}mm`}
          shapeRendering="crispEdges"
          role="img"
          aria-label={`ArUco marker ${FIDUCIAL_ID}, ${FIDUCIAL_SIZE_MM} millimetres`}
        >
          <rect width={FIDUCIAL_VIEWBOX} height={FIDUCIAL_VIEWBOX} fill="#000" />
          {CELLS.map((cell) => (
            <rect
              key={`${cell.x}-${cell.y}`}
              x={cell.x}
              y={cell.y}
              width="1"
              height="1"
              fill="#fff"
            />
          ))}
        </svg>
        <p className="sheet-caption">{copy.fiducialCaption}</p>
      </div>

      <p className="sheet-foot">{copy.footer}</p>
    </div>
  )
}
