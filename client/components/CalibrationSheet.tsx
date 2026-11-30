import {
  FIDUCIAL_ID,
  FIDUCIAL_SIZE_MM,
  FIDUCIAL_VIEWBOX,
  PAPER_SIZES,
  REGISTRATION_INSET_MM,
  REGISTRATION_SIZE_MM,
  SHEET_MARGIN_SIDE_MM,
  SHEET_MARGIN_TOP_MM,
  fiducialCells,
  rulerLengthMm,
  rulerTicks,
  type PaperId
} from '../sheet'
import { formatLength, type UnitSystem } from '../units'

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
 * The physical page box comes from the swapped `print-*.css`, which owns `@page`.
 */
export function CalibrationSheet({
  paper,
  unit
}: {
  readonly paper: PaperId
  readonly unit: UnitSystem
}) {
  const size = PAPER_SIZES[paper]
  const ticks = rulerTicks(unit)
  const rulerLength = formatLength(rulerLengthMm(unit), unit)
  const inset = `${REGISTRATION_INSET_MM}mm`
  const registration = `${REGISTRATION_SIZE_MM}mm`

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

      <h2 className="sheet-title">Calibration sheet</h2>
      <p className="sheet-lead">
        Print at <strong>100%</strong> — never “fit to page”. Then measure the ruler below with a
        real ruler: it must read exactly {rulerLength}.
      </p>

      <div className="ruler" style={{ width: `${rulerLengthMm(unit)}mm` }}>
        {ticks.map((tick) => (
          <span
            key={tick.index}
            className={`tick ${tick.tier}`}
            style={{ left: `${tick.xMm}mm` }}
          >
            {tick.label !== null && <em>{tick.label}</em>}
          </span>
        ))}
      </div>
      <p className="sheet-caption">{rulerLength} — verify with a physical ruler</p>
      <p className="sheet-hint">
        Not exactly {rulerLength}? The printer is scaling the page. Set the paper size to{' '}
        {size.name} and the scale to 100%.
      </p>

      <div className="fiducial">
        <svg
          viewBox={`0 0 ${FIDUCIAL_VIEWBOX} ${FIDUCIAL_VIEWBOX}`}
          width={`${FIDUCIAL_SIZE_MM}mm`}
          height={`${FIDUCIAL_SIZE_MM}mm`}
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
        <p className="sheet-caption">ArUco marker · {formatLength(FIDUCIAL_SIZE_MM, unit)}</p>
      </div>

      <p className="sheet-foot">patterncast · {size.name}</p>
    </div>
  )
}
