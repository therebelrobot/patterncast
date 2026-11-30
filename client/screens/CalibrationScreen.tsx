import { useEffect, useState } from 'react'
import { CalibrationSheet } from '../components/CalibrationSheet'
import { PAPER_IDS, PAPER_SIZES, type PaperId } from '../sheet'
import { DEFAULT_UNITS, UNIT_LABELS, UNIT_SYSTEMS, type UnitSystem } from '../units'

/**
 * Print a calibration sheet at true size.
 *
 * The page box lives in a swapped stylesheet (`/print-a4.css`, `/print-letter.css`) because
 * `@page` cannot be selected by a class. Everything else on screen is hidden when printing.
 *
 * The ruler is **imperial by default** (see `client/units.ts`) — the person checking the print
 * is holding the ruler they own, and that is usually marked in inches.
 */
export function CalibrationScreen() {
  const [paper, setPaper] = useState<PaperId>('a4')
  const [unit, setUnit] = useState<UnitSystem>(DEFAULT_UNITS)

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

  return (
    <section className="calibration">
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
        <div className="paper-toggle" role="group" aria-label="Ruler units">
          {UNIT_SYSTEMS.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={unit === id}
              onClick={() => setUnit(id)}
            >
              {UNIT_LABELS[id]}
            </button>
          ))}
        </div>
        <button type="button" className="primary" onClick={() => window.print()}>
          Print
        </button>
      </div>

      <p className="note no-print">
        Print at 100% (no “fit to page”), then measure the ruler with a real ruler before you
        trust the overlay.
      </p>

      <div className="sheet-scroll">
        <CalibrationSheet paper={paper} unit={unit} />
      </div>
    </section>
  )
}
