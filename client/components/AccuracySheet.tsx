import { useRef } from 'react'
import { accuracyLine } from '../accuracy'
import type { Accuracy } from '../accuracy'
import type { Calibration } from '../calibration'
import { formatLength, type UnitSystem } from '../units'
import { useModalFocus } from './useModalFocus'

/**
 * The plain-language accuracy detail (#141).
 *
 * The chip over the picture is the always-visible truth; this sheet is where the same reading is
 * explained without turning the cast into a settings page. Nothing here calculates: it reads the
 * solve's own accuracy and says what it means.
 */
export function AccuracySheet({
  accuracy,
  unit,
  calibration,
  cameraMismatch,
  resizePercent,
  onClose,
  returnFocusTo
}: {
  readonly accuracy: Accuracy | null
  readonly unit: UnitSystem
  readonly calibration: Calibration
  readonly cameraMismatch: boolean
  readonly resizePercent: number
  readonly onClose: () => void
  readonly returnFocusTo: HTMLElement | null
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useModalFocus(dialogRef, onClose, returnFocusTo, true)

  const manual = calibration.method === 'manual'
  const reference = manual ? 'the first corner' : 'the marker'
  const shortReference = manual ? 'first corner' : 'marker'
  const line = accuracy ? accuracyLine(accuracy, unit, reference) : null
  const measurement = accuracy ? formatLength(accuracy.errorMm, unit) : null
  const coarse = accuracy?.verdict === 'coarse'
  const resized = resizePercent !== 100
  const title = `Accuracy at ${reference}`

  return (
    <div className="cast-sheet-backdrop no-print" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="cast-sheet accuracy-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="accuracy-sheet-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="cast-sheet-handle" aria-hidden="true" />
        <div className="cast-sheet-head">
          <h2 id="accuracy-sheet-title" className="accuracy-sheet-title">
            {title}
          </h2>
          <button type="button" className="cast-sheet-done" onClick={onClose}>
            Close
          </button>
        </div>

        {cameraMismatch ? (
          <p className="accuracy-sheet-mismatch" role="status">
            The camera changed since calibration. Place the rectangle again on the Calibrate tab.
          </p>
        ) : accuracy && measurement && line ? (
          <>
            <p className="accuracy-sheet-reading">±{measurement}</p>
            <p className="accuracy-sheet-sub">
              {manual ? 'measured at the first corner' : 'measured at the calibration marker'}
            </p>
            {coarse && <p className="accuracy-sheet-coarse">Too coarse to cut against.</p>}
          </>
        ) : (
          <>
            <p className="accuracy-sheet-reading accuracy-sheet-pending">No reading yet</p>
            <p className="accuracy-sheet-sub">Point the camera at the calibration sheet.</p>
          </>
        )}

        <div className="accuracy-sheet-rows">
          <div className="accuracy-sheet-row">
            <strong>{manual ? 'At the first corner' : 'At the marker'}</strong>
            <p>
              {accuracy && measurement
                ? coarse
                  ? `±${measurement} is too coarse to cut against at ${reference}.`
                  : `±${measurement} is the measured solve error at ${reference}.`
                : `The reading is measured at ${reference}.`}
            </p>
          </div>
          <div className="accuracy-sheet-row">
            <strong>Away from the {shortReference}</strong>
            <p>Error grows with distance from {reference}.</p>
          </div>
          <div className="accuracy-sheet-row">
            <strong>Flat cloth only</strong>
            <p>
              The overlay assumes a <strong>flat surface</strong> — error grows away from{' '}
              {reference}, and a draped or curved cloth breaks it outright.{' '}
              {manual
                ? 'It also assumes the rectangle was measured true.'
                : 'It also assumes the sheet printed true size (the Calibrate tab compensates).'}
            </p>
          </div>
        </div>

        {resized && (
          <p className="not-one-to-one">
            The pattern is deliberately at {resizePercent}%, so this cast is not 1:1. The reading
            above is about the solve, not the resize.
          </p>
        )}

        <p className="accuracy-sheet-warning">
          Where the overlay is off, measure. Lines are a guide to cut against, not a guarantee.
        </p>

        <button type="button" className="accuracy-sheet-got" onClick={onClose}>
          Got it
        </button>
        <div className="cast-sheet-home" aria-hidden="true" />
      </div>
    </div>
  )
}
