import { useEffect, useRef } from 'react'
import type { SessionState } from '../session'

/**
 * The camera source sheet ([#138]).
 *
 * Pairing is a source inside Cast, not a fourth destination: this sheet opens over the cast view
 * and offers this device's camera or one of the two two-device roles. It is presentational only —
 * `session.ts` owns the room, camera and connection, so closing the sheet changes nothing.
 */
export function SourceSheet({
  session,
  sourceIsLocal,
  onClose,
  onUseLocal,
  onRig,
  onHandheld
}: {
  readonly session: SessionState
  /** True when Cast is showing this device's own camera (including after a pairing ended). */
  readonly sourceIsLocal: boolean
  readonly onClose: () => void
  readonly onUseLocal: () => void
  readonly onRig: () => void
  readonly onHandheld: () => void
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    const focusable = (): HTMLElement[] => {
      if (!dialog) return []
      return Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      )
    }
    focusable()[0]?.focus()

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (previous && previous.isConnected) previous.focus()
    }
  }, [])

  const pairedRole = session.role

  return (
    <div className="source-backdrop no-print" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="source-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="source-sheet-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="source-sheet-head">
          <h2 id="source-sheet-title">Cast from</h2>
          <button type="button" className="secondary source-done" onClick={onClose}>
            Done
          </button>
        </div>

        {sourceIsLocal ? (
          <div className="source-card source-card-active">
            <span className="source-check" aria-hidden="true">
              ✓
            </span>
            <span className="source-card-text">
              <strong>This device’s camera</strong>
              <span>Rear camera at the cloth</span>
            </span>
            <span className="source-badge">ACTIVE</span>
          </div>
        ) : (
          <>
            <div className="source-card source-card-active">
              <span className="source-check" aria-hidden="true">
                ✓
              </span>
              <span className="source-card-text">
                <strong>
                  {pairedRole === 'rig'
                    ? 'This device has the camera'
                    : 'This device is in my hand'}
                </strong>
                <span>{pairedRole === 'rig' ? 'Rig' : 'Handheld'} · Two devices</span>
              </span>
              <span className="source-badge">ACTIVE</span>
            </div>
            <button type="button" className="secondary source-local" onClick={onUseLocal}>
              Use this device alone
            </button>
          </>
        )}

        <p className="source-divider">OR USE TWO DEVICES</p>

        <div className="source-card source-roles">
          <strong>Pair a second device</strong>
          <p>One device stays over the cloth. The other keeps the tools.</p>
          <button
            type="button"
            className="source-role"
            aria-pressed={pairedRole === 'rig'}
            onClick={onRig}
          >
            <span>This device has the camera</span>
            <span className="source-role-kind">Rig ›</span>
          </button>
          <button
            type="button"
            className="source-role"
            aria-pressed={pairedRole === 'handheld'}
            onClick={onHandheld}
          >
            <span>This device is in my hand</span>
            <span className="source-role-kind">Handheld ›</span>
          </button>
        </div>

        {sourceIsLocal && (
          <button type="button" className="link source-keep" onClick={onClose}>
            Keep casting on this device
          </button>
        )}
      </div>
    </div>
  )
}
