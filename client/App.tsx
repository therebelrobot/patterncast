import { useEffect, useState } from 'react'
import { IngestScreen } from './screens/IngestScreen'
import { InstallButton } from './components/InstallButton'
import { CalibrationScreen } from './screens/CalibrationScreen'
import { CameraScreen } from './screens/CameraScreen'
import { PairScreen } from './screens/PairScreen'
import { SOCIAL_LINKS } from './social'
import { DEFAULT_UNITS, type UnitSystem } from './units'
import { parsePairLink } from '../shared/ticket'
import type { PairingTicket } from '../shared/protocol'
import type { Pattern } from './pattern'
import { PRINTED_CALIBRATION, type Calibration } from './calibration'

type Tab = 'pattern' | 'calibrate' | 'cast' | 'pair'

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'pattern', label: 'Pattern' },
  { id: 'calibrate', label: 'Calibrate' },
  { id: 'cast', label: 'Cast' },
  { id: 'pair', label: 'Pair' }
]

export function App() {
  // A pairing link arrives as `#/pair?code=…&fp=…`; the app opens straight onto the Pair step.
  const [pending, setPending] = useState<PairingTicket | null>(() =>
    parsePairLink(window.location.href)
  )
  const [tab, setTab] = useState<Tab>(pending ? 'pair' : 'pattern')
  // Held here so the pattern survives a trip through the calibration and cast steps.
  const [pattern, setPattern] = useState<Pattern | null>(null)
  // The unit system is a property of the person, not of one tab: a ruler choice on Calibrate has
  // to hold when they look at the cast's accuracy line. The picker stays on Calibrate; the cast
  // only reads it.
  const [unit, setUnit] = useState<UnitSystem>(DEFAULT_UNITS)
  // Session-only: the printerless calibration is four corners in memory, never written anywhere.
  const [calibration, setCalibration] = useState<Calibration>(PRINTED_CALIBRATION)
  // The cast can take the whole screen: the header, tabs and footer step out of the picture. It
  // belongs to the Cast step, so leaving that step leaves the mode ([#57]).
  const [immersive, setImmersive] = useState(false)

  useEffect(() => {
    if (tab !== 'cast') setImmersive(false)
  }, [tab])

  const consumeTicket = (): void => {
    setPending(null)
    // The link has been used: a refresh should not try to pair again.
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }

  // A link pasted into an already-open tab changes only the fragment, so nothing remounts. Read it
  // again on a hash change, which is also what the back button produces.
  useEffect(() => {
    const onHashChange = (): void => {
      const next = parsePairLink(window.location.href)
      if (!next) return
      setPending(next)
      setTab('pair')
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return (
    <main className={immersive ? 'shell immersive' : 'shell'}>
      <header className="no-print">
        <h1>patterncast</h1>
        <p>Open a pattern, cast it onto cloth at 1:1.</p>
      </header>

      <nav className="tabs no-print" aria-label="Steps">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {tab === 'pattern' && (
        <IngestScreen pattern={pattern} unit={unit} onPattern={setPattern} />
      )}
      {tab === 'calibrate' && (
        <CalibrationScreen
          unit={unit}
          onUnitChange={setUnit}
          calibration={calibration}
          onCalibration={setCalibration}
        />
      )}
      {tab === 'cast' && (
        <CameraScreen
          pattern={pattern}
          unit={unit}
          calibration={calibration}
          onPair={() => setTab('pair')}
          immersive={immersive}
          onImmersive={setImmersive}
        />
      )}
      {tab === 'pair' && (
        <PairScreen
          ticket={pending}
          onTicketUsed={consumeTicket}
          onOpenCast={() => setTab('cast')}
        />
      )}

      <footer className="footer no-print">
        <InstallButton />
        <nav className="social" aria-label="patterncast elsewhere">
          {SOCIAL_LINKS.map((link) => (
            <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">
              {link.label}
            </a>
          ))}
        </nav>
        <p>
          Free to use — no account, nothing stored.{' '}
          <a
            href="https://buymeacoffee.com/patterncastnet"
            target="_blank"
            rel="noopener noreferrer"
          >
            Support the project
          </a>
          .
        </p>
      </footer>
    </main>
  )
}
