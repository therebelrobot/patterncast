import { useEffect, useState } from 'react'
import { CalibrationSheet } from '../components/CalibrationSheet'
import {
  DEFAULT_PAPER,
  PAPER_IDS,
  PAPER_SIZES,
  clampCorrection,
  rulerLengthMm,
  type PaperId
} from '../sheet'
import { buildCalibrationPdf } from '../sheetPdf'
import { printScale } from '../scale'
import { ManualCalibration } from './ManualCalibration'
import { PRINTED_CALIBRATION, type Calibration } from '../calibration'
import {
  UNIT_LABELS,
  UNIT_SYSTEMS,
  formatLength,
  parseLength,
  type UnitSystem
} from '../units'

/**
 * Print a calibration sheet at true size — and check that it really is.
 *
 * The page box lives in a swapped stylesheet (`/print-a4.css`, `/print-letter.css`) because
 * `@page` cannot be selected by a class. Everything else on screen is hidden when printing.
 *
 * **Letter paper and imperial by default** (`client/sheet.ts`, `client/units.ts`): a sheet laid
 * out for one paper and printed on the other is scaled by the driver, and every measurement on
 * it is then wrong. A4 and metric stay selectable.
 *
 * **Download PDF** is the true-size path that works everywhere: a browser's own print pipeline is
 * not 1:1 on iOS, because WebKit's print path ignores `@page` and shrinks the page. A PDF's page
 * box is honoured by AirPrint and desktop alike.
 *
 * **Compensate** closes the loop: the person measures the printed ruler, and the sheet is redrawn
 * counter-scaled so the *next* print is true size on their printer — not merely reported.
 */
export function CalibrationScreen({
  unit,
  onUnitChange,
  calibration,
  onCalibration
}: {
  readonly unit: UnitSystem
  readonly onUnitChange: (unit: UnitSystem) => void
  /** The calibration the cast will use; the printed sheet remains the default. */
  readonly calibration: Calibration
  readonly onCalibration: (next: Calibration) => void
}) {
  const [paper, setPaper] = useState<PaperId>(DEFAULT_PAPER)
  const [measured, setMeasured] = useState('')
  const [correction, setCorrection] = useState(1)
  const [mode, setMode] = useState<'printed' | 'manual'>(calibration.method)

  useEffect(() => {
    const id = 'patterncast-page-size'
    let link = document.getElementById(id) as HTMLLinkElement | null
    if (!link) {
      link = document.createElement('link')
      link.id = id
      link.rel = 'stylesheet'
      document.head.appendChild(link)
    }
    link.href = paper === 'a4' ? '/print-a4.css' : '/print-letter.css'
  }, [paper])

  const nominalMm = rulerLengthMm(unit)
  const rulerLabel = formatLength(nominalMm, unit)
  const measuredMm = parseLength(measured, unit)
  const printer = measuredMm === null ? null : printScale({ nominalMm, measuredMm })
  // The printer's own scale, with the current correction divided back out.
  const printerPercent = printer ? (printer.factor / correction) * 100 : null
  // What the sheet has to be drawn at so the next print lands at 1:1.
  const suggested = printer ? clampCorrection(correction / printer.factor) : null

  function compensate(): void {
    if (suggested === null) return
    setCorrection(suggested)
    setMeasured('')
  }

  function downloadPdf(): void {
    const bytes = buildCalibrationPdf(paper, unit, correction)
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `patterncast-calibration-${paper}.pdf`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="calibration">
      <div className="controls no-print">
        <div className="paper-toggle" role="group" aria-label="Calibration method">
          <button
            type="button"
            aria-pressed={mode === 'printed'}
            onClick={() => {
              setMode('printed')
              onCalibration(PRINTED_CALIBRATION)
            }}
          >
            Printed sheet
          </button>
          <button type="button" aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>
            No printer
          </button>
        </div>
        <div className="paper-toggle" role="group" aria-label="Ruler units">
          {UNIT_SYSTEMS.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={unit === id}
              onClick={() => {
                // The sheet's ruler changes with the unit (6 in against 100 mm), so a measurement
                // typed against the old ruler says nothing about the new one. Drop it rather than
                // let the new parser read the same digits against a different nominal length.
                if (id !== unit) setMeasured('')
                onUnitChange(id)
              }}
            >
              {UNIT_LABELS[id]}
            </button>
          ))}
        </div>
      </div>

      {calibration.method === 'manual' && (
        <p className="scale-result" role="status">
          Manual calibration is active: {formatLength(calibration.widthMm, unit)} ×{' '}
          {formatLength(calibration.heightMm, unit)} from four placed corners. It lasts for this
          session only. Choose <strong>Printed sheet</strong> to clear it.
        </p>
      )}

      {mode === 'manual' && (
        <ManualCalibration
          unit={unit}
          value={calibration.method === 'manual' ? calibration : null}
          onUse={(next) => {
            onCalibration(next)
          }}
        />
      )}

      {mode === 'printed' && (
      <>
      <div className="controls no-print">
        <div className="paper-toggle" role="group" aria-label="Paper size">
          {PAPER_IDS.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={paper === id}
              onClick={() => setPaper(id)}
            >
              {PAPER_SIZES[id].name}
            </button>
          ))}
        </div>
        <button type="button" className="primary" onClick={() => window.print()}>
          Print
        </button>
        <button type="button" className="primary" onClick={downloadPdf}>
          Download PDF
        </button>
      </div>

      <p className="note no-print">
        <strong>Download PDF</strong> prints true size on any device — including iOS, where the
        browser's own print dialog ignores the page size and shrinks the sheet. If you print from
        the browser instead, set 100% (no “fit to page”) and choose{' '}
        <strong>{PAPER_SIZES[paper].name}</strong> paper.
      </p>

      <div className="verify no-print">
        <label htmlFor="measured-ruler">
          Printed it and measured? The ruler should read <strong>{rulerLabel}</strong>. Type what it
          actually read — {unit === 'imperial' ? 'fractions are fine, e.g. 5 5/8' : 'decimals are fine'}.
        </label>
        <div className="measured">
          <input
            id="measured-ruler"
            type="text"
            // Deliberately the standard keyboard, not `inputMode="decimal"`: iOS's number pad has
            // no space or slash, so a fractional inch like "5 5/8" could not be typed at all.
            inputMode="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={unit === 'imperial' ? '5 5/8' : '99.5'}
            value={measured}
            onChange={(event) => setMeasured(event.target.value)}
          />
          <span aria-hidden="true">{unit === 'imperial' ? 'in' : 'mm'}</span>
          <button
            type="button"
            className="primary"
            onClick={compensate}
            disabled={suggested === null}
          >
            Compensate
          </button>
        </div>

        {printer && printerPercent !== null && suggested !== null && (
          <p className="scale-result" role="status">
            Your printer prints at <strong>{printerPercent.toFixed(1)}%</strong> of true size. The
            next sheet is drawn ×{suggested.toFixed(3)} so it prints true size.
          </p>
        )}

        {correction !== 1 && (
          <p className="scale-result">
            Compensating ×{correction.toFixed(3)}. Print again and re-measure — when the ruler reads{' '}
            {rulerLabel}, you are done.{' '}
            <button type="button" className="link" onClick={() => setCorrection(1)}>
              Reset
            </button>
          </p>
        )}
      </div>

      <div className="sheet-scroll">
        <CalibrationSheet paper={paper} unit={unit} correction={correction} />
      </div>
      </>
      )}
    </section>
  )
}
