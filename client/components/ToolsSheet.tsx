import { useRef, useState, type ReactNode } from 'react'
import { useModalFocus } from './useModalFocus'

type ToolsTab = 'adjust' | 'lines' | 'guides' | 'display'

const TABS: ReadonlyArray<{ readonly id: ToolsTab; readonly label: string }> = [
  { id: 'adjust', label: 'Adjust' },
  { id: 'lines', label: 'Lines' },
  { id: 'guides', label: 'Guides' },
  { id: 'display', label: 'Display' }
]

/**
 * The cast Tools bottom sheet (#142).
 *
 * All cast controls live in one sheet over the dimmed stage, grouped by what they change. The
 * sheet is presentational: every control's state stays in `CastStage`, so closing it keeps the
 * session and changes the scene immediately, exactly as the inline stack did.
 */
export function ToolsSheet({
  adjust,
  lines,
  guides,
  display,
  onClose
}: {
  readonly adjust: ReactNode
  readonly lines: ReactNode
  readonly guides: ReactNode
  readonly display: ReactNode
  readonly onClose: () => void
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<ToolsTab>('adjust')

  useModalFocus(dialogRef, onClose)

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const index = TABS.findIndex((item) => item.id === tab)
    let next = index
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = TABS.length - 1
    else return
    event.preventDefault()
    const target = TABS[next]
    if (!target) return
    setTab(target.id)
    dialogRef.current
      ?.querySelector<HTMLButtonElement>(`#cast-tools-tab-${target.id}`)
      ?.focus()
  }

  const panelId = `cast-tools-panel-${tab}`
  const tabId = `cast-tools-tab-${tab}`

  return (
    <div className="cast-tools-backdrop no-print" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="cast-tools-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cast-tools-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="cast-tools-handle" aria-hidden="true" />
        <div className="cast-tools-head">
          <h2 id="cast-tools-title">Tools</h2>
          <button type="button" className="cast-tools-done" onClick={onClose}>
            Done
          </button>
        </div>

        <div
          className="cast-tools-tabs"
          role="tablist"
          aria-label="Tool groups"
          onKeyDown={onTabKeyDown}
        >
          {TABS.map((item) => (
            <button
              key={item.id}
              id={`cast-tools-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              aria-controls={`cast-tools-panel-${item.id}`}
              tabIndex={tab === item.id ? 0 : -1}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div
          id={panelId}
          className="cast-tools-panel"
          role="tabpanel"
          aria-labelledby={tabId}
        >
          {tab === 'adjust' && adjust}
          {tab === 'lines' && lines}
          {tab === 'guides' && guides}
          {tab === 'display' && display}
        </div>
      </div>
    </div>
  )
}
