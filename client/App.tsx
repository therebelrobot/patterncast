import { V1_STEPS } from '../shared/protocol'

/**
 * The scaffold shell. It exists to prove the build and to state the plan on screen; it casts
 * nothing. The real screens arrive with the ingest, calibration and cast work.
 */
export function App() {
  return (
    <main className="shell">
      <header>
        <h1>patterncast</h1>
        <p>Open a pattern, cast it onto cloth at 1:1.</p>
      </header>

      <ol className="steps">
        {V1_STEPS.map((step) => (
          <li key={step.id}>
            <strong>{step.title}</strong>
            <span>{step.detail}</span>
          </li>
        ))}
      </ol>

      <p className="note">Scaffold only. Nothing here casts anything yet.</p>
    </main>
  )
}
