import { useCallback, useEffect, useRef, useState } from 'react'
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

function ReadyCard({
  tone,
  title,
  detail,
  className = ''
}: {
  readonly tone: 'ready' | 'neutral' | 'attention'
  readonly title: string
  readonly detail: string
  readonly className?: string
}) {
  return (
    <div
      className={`calibration-ready ${tone}${className ? ` ${className}` : ''}`}
      role="status"
    >
      <span className="calibration-ready-check" aria-hidden="true">
        {tone === 'attention' ? '!' : tone === 'neutral' ? '·' : '✓'}
      </span>
      <span className="calibration-ready-text">
        <strong>{title}</strong>
        <span>{detail}</span>
      </span>
    </div>
  )
}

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
  onCalibration,
  onContinue
}: {
  readonly unit: UnitSystem
  readonly onUnitChange: (unit: UnitSystem) => void
  /** The calibration the cast will use; the printed sheet remains the default. */
  readonly calibration: Calibration
  readonly onCalibration: (next: Calibration) => void
  readonly onContinue: () => void
}) {
  const [paper, setPaper] = useState<PaperId>(DEFAULT_PAPER)
  const [measured, setMeasured] = useState('')
  const [correction, setCorrection] = useState(1)
  const [mode, setMode] = useState<'printed' | 'manual'>(calibration.method)
  const [manualUsable, setManualUsable] = useState(false)
  const manualAccept = useRef<() => void>(() => undefined)
  const registerManualAccept = useCallback((accept: () => void) => {
    manualAccept.current = accept
  }, [])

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
  const paperName = PAPER_SIZES[paper].name
  const compensated = correction !== 1
  const verified = printer !== null && Math.abs(printer.factor - 1) < 0.002
  const offScale = printer !== null && !verified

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

  const unitToggle = (
    <div className="calibration-param">
      <span className="calibration-param-label">Ruler units</span>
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
  )

  const manualActive = calibration.method === 'manual'
  const printedReadiness = verified ? (
    <ReadyCard
      tone="ready"
      title="Calibration ready"
      detail={
        compensated
          ? `Verified at true size · compensated ×${correction.toFixed(3)} · ${rulerLabel} ruler · ${paperName}.`
          : `Verified at true size · ${rulerLabel} ruler · ${paperName}.`
      }
    />
  ) : offScale && printerPercent !== null ? (
    <ReadyCard
      tone="attention"
      title="Printer not at true size"
      detail={`Printer prints at ${printerPercent.toFixed(1)}% — compensate to make the next sheet true size.`}
    />
  ) : compensated ? (
    <ReadyCard
      tone="ready"
      title="Calibration ready"
      detail={`Compensated ×${correction.toFixed(3)}. Print again and re-measure — the ruler should read ${rulerLabel}.`}
    />
  ) : (
    <ReadyCard
      tone="neutral"
      title="Printed sheet ready"
      detail={`Not yet checked with a ruler · ${rulerLabel} ruler · ${paperName}.`}
    />
  )

  return (
    <section className="calibration">
      <div className="no-print">
        <h2 className="calibration-title">
          {mode === 'manual' ? 'No printer? Use what’s on the table.' : 'Make 1:1 true.'}
        </h2>
        <p className="calibration-lede">
          {mode === 'manual'
            ? 'Measure a rectangle on the surface you’ll cut on — a cutting mat grid, or tape.'
            : 'Give the camera one known length.'}
        </p>

        <div className="paper-toggle calibration-method" role="group" aria-label="Calibration method">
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
      </div>

      {mode === 'manual' && (
        <>
          <div className="calibration-params calibration-params-single no-print">{unitToggle}</div>
          <ManualCalibration
            unit={unit}
            value={manualActive ? calibration : null}
            onUse={(next) => {
              onCalibration(next)
            }}
            onUsableChange={setManualUsable}
            onRegisterAccept={registerManualAccept}
          />
        </>
      )}

      {mode === 'printed' && (
        <>
          <div className="calibration-params no-print">
            <div className="calibration-param">
              <span className="calibration-param-label">Paper</span>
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
            </div>
            {unitToggle}
          </div>

          <section className="calibration-card no-print">
            <p className="calibration-step">Step 1 · Print</p>
            <div className="calibration-card-head">
              <div>
                <h3>Download the sheet</h3>
                <p>
                  Print at 100% — never “fit to page”. {paperName} paper, {rulerLabel} ruler.
                </p>
              </div>
              <svg className="mini-sheet" viewBox="0 0 40 52" aria-hidden="true" fill="none">
                <rect x="1" y="1" width="38" height="50" rx="2" stroke="currentColor" strokeWidth="1.5" />
                <path d="M8 11h24M8 16h16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <rect x="16" y="28" width="8" height="8" fill="currentColor" />
                <path d="M10 43h20" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </div>
            <div className="calibration-actions">
              <button type="button" className="primary" onClick={downloadPdf}>
                Download PDF
              </button>
              <button type="button" className="secondary" onClick={() => window.print()}>
                Print
              </button>
            </div>
          </section>

          <section className="calibration-card verify no-print">
            <p className="calibration-step">Step 2 · Check</p>
            <h3>Measure the ruler</h3>
            <p>
              It should read <strong>{rulerLabel}</strong>. Enter what it actually reads —{' '}
              {unit === 'imperial' ? 'fractions are fine, e.g. 5 5/8' : 'decimals are fine'}.
            </p>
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
                aria-label="Measured ruler length"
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
              {verified && <span className="calibration-true">✓ True size</span>}
            </div>

            {printer && printerPercent !== null && suggested !== null && (
              <p className="scale-result" role="status">
                {verified && compensated ? (
                  <>This compensated sheet reads true size at ×{correction.toFixed(3)}.</>
                ) : (
                  <>
                    Your printer prints at <strong>{printerPercent.toFixed(1)}%</strong> of true
                    size. The next sheet is drawn ×{suggested.toFixed(3)} so it prints true size.
                  </>
                )}
              </p>
            )}

            {correction !== 1 && (
              <p className="scale-result">
                {verified ? (
                  <>Compensated ×{correction.toFixed(3)} — verified at true size. </>
                ) : (
                  <>
                    Compensating ×{correction.toFixed(3)}. Print again and re-measure — when the
                    ruler reads {rulerLabel}, you are done.{' '}
                  </>
                )}
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setCorrection(1)
                    setMeasured('')
                  }}
                >
                  Reset
                </button>
              </p>
            )}
          </section>
        </>
      )}

      <div className="calibration-bottom no-print">
        <div className="calibration-bottom-inner">
          {mode === 'manual' ? (
            manualActive ? (
              <>
                <ReadyCard
                  tone="ready"
                  className="scale-result"
                  title="Manual calibration is active"
                  detail={`${formatLength(calibration.widthMm, unit)} × ${formatLength(
                    calibration.heightMm,
                    unit
                  )} from four placed corners. It lasts for this session only. Choose Printed sheet to clear it.`}
                />
                <button type="button" className="primary calibration-continue" onClick={onContinue}>
                  Continue to cast →
                </button>
              </>
            ) : (
              <button
                type="button"
                className="primary manual-use"
                disabled={!manualUsable}
                onClick={() => manualAccept.current()}
              >
                Use this calibration
              </button>
            )
          ) : (
            <>
              {printedReadiness}
              <button type="button" className="primary calibration-continue" onClick={onContinue}>
                Continue to cast →
              </button>
            </>
          )}
        </div>
      </div>

      {mode === 'printed' && (
        <div className="sheet-scroll">
          <CalibrationSheet paper={paper} unit={unit} correction={correction} />
        </div>
      )}
    </section>
  )
}
