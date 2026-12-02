import { useState } from 'react'
import { IngestScreen } from './screens/IngestScreen'
import { CalibrationScreen } from './screens/CalibrationScreen'
import { CameraScreen } from './screens/CameraScreen'
import type { Pattern } from './pattern'

type Tab = 'pattern' | 'calibrate' | 'cast'

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'pattern', label: 'Pattern' },
  { id: 'calibrate', label: 'Calibrate' },
  { id: 'cast', label: 'Cast' }
]

export function App() {
  const [tab, setTab] = useState<Tab>('pattern')
  // Held here so the pattern survives a trip through the calibration and cast steps.
  const [pattern, setPattern] = useState<Pattern | null>(null)

  return (
    <main className="shell">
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

      {tab === 'pattern' && <IngestScreen pattern={pattern} onPattern={setPattern} />}
      {tab === 'calibrate' && <CalibrationScreen />}
      {tab === 'cast' && <CameraScreen pattern={pattern} />}

      <footer className="footer no-print">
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
