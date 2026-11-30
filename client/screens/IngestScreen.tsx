import { useEffect, useRef, useState } from 'react'
import { outlineFirstPage, type PageOutline } from '../pdf'
import { renderOutline } from '../renderOutline'

type State =
  | { kind: 'idle' }
  | { kind: 'busy'; name: string }
  | { kind: 'ready'; name: string; pageCount: number; page: PageOutline }
  | { kind: 'error'; name: string; message: string }

/**
 * Open a pattern PDF and show its first page as line-only. This is the first v1 step: the
 * drawing that every later stage overlays. Nothing is uploaded — the bytes are read here.
 */
export function IngestScreen() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<State>({ kind: 'idle' })

  useEffect(() => {
    if (state.kind !== 'ready') return
    const canvas = canvasRef.current
    if (!canvas) return
    renderOutline(canvas, state.page.paths, state.page.widthPx, state.page.heightPx, {
      background: '#ffffff',
      stroke: '#111827',
      devicePixelRatio: window.devicePixelRatio || 1
    })
  }, [state])

  async function read(file: File): Promise<void> {
    setState({ kind: 'busy', name: file.name })
    try {
      const data = await file.arrayBuffer()
      const { pageCount, page } = await outlineFirstPage(data)
      setState({ kind: 'ready', name: file.name, pageCount, page })
    } catch (error) {
      setState({
        kind: 'error',
        name: file.name,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return (
    <section className="ingest">
      <label className="drop">
        <span>Open a pattern PDF</span>
        <input
          type="file"
          accept="application/pdf"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void read(file)
          }}
        />
      </label>

      {state.kind === 'busy' && <p className="note">Reading {state.name}…</p>}

      {state.kind === 'error' && (
        <p className="note error">
          Could not read {state.name}: {state.message}
        </p>
      )}

      {state.kind === 'ready' && (
        <>
          <p className="note">
            {state.name} · {state.pageCount} page{state.pageCount === 1 ? '' : 's'} ·{' '}
            {state.page.paths.length} line{state.page.paths.length === 1 ? '' : 's'} on page 1
          </p>
          <div className="sheet">
            <canvas ref={canvasRef} />
          </div>
        </>
      )}
    </section>
  )
}
