import { useCallback, useEffect, useRef, useState } from 'react'
import { IngestScreen } from './screens/IngestScreen'
import { InstallButton } from './components/InstallButton'
import { CalibrationScreen } from './screens/CalibrationScreen'
import { CameraScreen } from './screens/CameraScreen'
import { DesktopScreen } from './screens/DesktopScreen'
import { forgetOpened } from './screens/IngestScreen'
import { stop as stopSession } from './session'
import { SOCIAL_LINKS } from './social'
import { DEFAULT_UNITS, type UnitSystem } from './units'
import { parsePairLink } from '../shared/ticket'
import type { PairingTicket } from '../shared/protocol'
import type { Pattern } from './pattern'
import { PRINTED_CALIBRATION, type Calibration } from './calibration'

type Step = 'pattern' | 'calibrate' | 'cast'

const STEPS: ReadonlyArray<{ id: Step; label: string }> = [
  { id: 'pattern', label: 'Pattern' },
  { id: 'calibrate', label: 'Calibrate' },
  { id: 'cast', label: 'Cast' }
]

function isDesktopRoute(): boolean {
  return /^#\/desktop(?:\/|\?|$)/.test(window.location.hash)
}

export function App() {
  // A pairing link arrives as `#/pair?code=…&fp=…`; it joins straight away inside Cast.
  const [pending, setPending] = useState<PairingTicket | null>(() =>
    parsePairLink(window.location.href)
  )
  // `#/desktop` is a separate entry for the third shared desktop, not a fourth phone step.
  const [desktopRoute, setDesktopRoute] = useState(() => isDesktopRoute())
  const wasDesktop = useRef(isDesktopRoute())
  const [step, setStep] = useState<Step>(pending ? 'cast' : 'pattern')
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
  // A live cast fills the viewport by default; the back/exit control steps back to the shell.
  const [castFocused, setCastFocused] = useState(false)
  // Pairing and the connection-lost recovery also fill the viewport, without the app shell.
  const [pairingFocused, setPairingFocused] = useState(false)

  useEffect(() => {
    if (step !== 'cast') {
      setImmersive(false)
      setCastFocused(false)
      setPairingFocused(false)
    }
  }, [step])

  const handleImmersive = useCallback((next: boolean) => {
    setImmersive(next)
    if (!next) setCastFocused(false)
  }, [])

  const handleCastLive = useCallback((live: boolean) => {
    setCastFocused(live)
  }, [])

  const handlePairingFocus = useCallback((focused: boolean) => {
    setPairingFocused(focused)
  }, [])

  const exitCast = useCallback(() => {
    if (immersive) {
      setImmersive(false)
      setCastFocused(false)
      return
    }
    if (castFocused) {
      setCastFocused(false)
      return
    }
    setStep('calibrate')
  }, [immersive, castFocused])

  const consumeTicket = (): void => {
    setPending(null)
    // The link has been used: a refresh should not try to pair again.
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }

  // A link pasted into an already-open tab changes only the fragment, so nothing remounts. Read it
  // again on a hash change, which is also what the back button produces.
  useEffect(() => {
    const onHashChange = (): void => {
      const nextDesktop = isDesktopRoute()
      if (wasDesktop.current && !nextDesktop) {
        // Leaving the desktop entry drops its room and prepared pattern.
        stopSession()
        forgetOpened()
        setPattern(null)
      }
      wasDesktop.current = nextDesktop
      setDesktopRoute(nextDesktop)
      if (nextDesktop) return
      const next = parsePairLink(window.location.href)
      if (!next) return
      setPending(next)
      setStep('cast')
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const patternReady = pattern !== null
  const calibrateReady =
    calibration.method === 'manual' || (patternReady && step === 'cast')
  const completed: Record<Step, boolean> = {
    pattern: patternReady,
    calibrate: calibrateReady,
    cast: false
  }

  if (desktopRoute) {
    return (
      <main className="shell">
        <header className="no-print">
          <h1>patterncast</h1>
          <p>Prepare a pattern on this desktop and send it to the handheld at the cloth.</p>
        </header>
        <DesktopScreen />
      </main>
    )
  }

  return (
    <main
      className={`shell${immersive ? ' immersive' : ''}${(castFocused || pairingFocused) && !immersive ? ' cast-focused' : ''}`}
    >
      <header className="no-print">
        <h1>patterncast</h1>
        <p>Open a pattern, cast it onto cloth at 1:1.</p>
      </header>

      <nav className="tabs no-print" aria-label="Steps">
        {STEPS.map((item, index) => {
          const active = step === item.id
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              aria-current={active ? 'step' : undefined}
              data-state={active ? 'active' : completed[item.id] ? 'done' : 'upcoming'}
              onClick={() => setStep(item.id)}
            >
              <span className="step-mark" aria-hidden="true">
                {completed[item.id] && !active ? '✓' : index + 1}
              </span>
              <span className="step-label">{item.label}</span>
            </button>
          )
        })}
      </nav>

      {step === 'pattern' && (
        <IngestScreen
          pattern={pattern}
          unit={unit}
          onPattern={setPattern}
          onContinue={() => setStep('calibrate')}
        />
      )}
      {step === 'calibrate' && (
        <CalibrationScreen
          unit={unit}
          onUnitChange={setUnit}
          calibration={calibration}
          onCalibration={setCalibration}
          onContinue={() => setStep('cast')}
        />
      )}
      {step === 'cast' && (
        <CameraScreen
          pattern={pattern}
          unit={unit}
          calibration={calibration}
          ticket={pending}
          onTicketUsed={consumeTicket}
          onPattern={setPattern}
          onOpenPattern={() => setStep('pattern')}
          immersive={immersive}
          onImmersive={handleImmersive}
          focused={castFocused}
          onExit={exitCast}
          onCastLiveChange={handleCastLive}
          onPairingChange={handlePairingFocus}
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
