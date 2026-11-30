import { IngestScreen } from './screens/IngestScreen'

export function App() {
  return (
    <main className="shell">
      <header>
        <h1>patterncast</h1>
        <p>Open a pattern, cast it onto cloth at 1:1.</p>
      </header>

      <IngestScreen />
    </main>
  )
}
