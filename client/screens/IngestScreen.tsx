import { useEffect, useRef, useState } from 'react'
import { outlineFirstPage } from '../pdf'
import { renderOutline } from '../renderOutline'
import type { Pattern } from '../pattern'

/**
 * Open a pattern PDF and show its first page as line-only. This is the first v1 step: the drawing
 * that every later stage overlays. Nothing is uploaded — the bytes are read here, and the parsed
 * outline is handed up so the cast step can use it.
 */
export function IngestScreen({
  pattern,
  onPattern
}: {
  readonly pattern: Pattern | null
  readonly onPattern: (pattern: Pattern) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ name: string; message: string } | null>(null)

  useEffect(() => {
    if (!pattern) return
    const canvas = canvasRef.current
    if (!canvas) return
    renderOutline(canvas, pattern.page.paths, pattern.page.widthPx, pattern.page.heightPx, {
      background: '#ffffff',
      stroke: '#111827',
      devicePixelRatio: window.devicePixelRatio || 1
    })
  }, [pattern])

  async function read(file: File): Promise<void> {
    setBusy(file.name)
    setError(null)
    try {
      const data = await file.arrayBuffer()
      const { pageCount, page } = await outlineFirstPage(data)
      onPattern({ name: file.name, pageCount, page })
      setBusy(null)
    } catch (cause) {
      setBusy(null)
      setError({
        name: file.name,
        message: cause instanceof Error ? cause.message : String(cause)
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

      {busy && <p className="note">Reading {busy}…</p>}

      {error && (
        <p className="note error">
          Could not read {error.name}: {error.message}
        </p>
      )}

      {pattern && (
        <>
          <p className="note">
            {pattern.name} · {pattern.pageCount} page{pattern.pageCount === 1 ? '' : 's'} ·{' '}
            {pattern.page.paths.length} line{pattern.page.paths.length === 1 ? '' : 's'} on page 1.
            Go to <strong>Cast</strong> to put it on the cloth.
          </p>
          <div className="sheet">
            <canvas ref={canvasRef} />
          </div>
        </>
      )}
    </section>
  )
}
