import { useState } from 'react'
import { IngestScreen } from './screens/IngestScreen'
import { CalibrationScreen } from './screens/CalibrationScreen'

type Tab = 'pattern' | 'calibrate'

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'pattern', label: 'Pattern' },
  { id: 'calibrate', label: 'Calibrate' }
]

export function App() {
  const [tab, setTab] = useState<Tab>('pattern')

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

      {tab === 'pattern' ? <IngestScreen /> : <CalibrationScreen />}
    </main>
  )
}
