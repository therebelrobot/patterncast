import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  DEFAULT_OVERLAP_MM,
  SINGLE_PAGE,
  assemblePages,
  type Layout,
  type PageAlign,
  type PageOrder
} from '../assemble'
import { countPages, outlinePages, type PdfLayer } from '../pdf'
import { outlineSvg, type SvgOutline } from '../svg'
import { renderOutline } from '../renderOutline'
import type { Pattern } from '../pattern'
import { formatLength, parseLength, type UnitSystem } from '../units'

/**
 * Open a pattern PDF, say how its pages tile, and assemble them into one drawing.
 *
 * Most patterns are printed as a grid of pages with an overlap down each seam, so one page is one
 * fragment. This screen is where the fragments become a pattern ([#50](https://github.com/therebelrobot/patterncast/issues/50)):
 * the range, the grid, the order and the overlap are all correctable, and the assembled bounds are
 * shown before anything is cast.
 *
 * Nothing is uploaded: the bytes are read here and the assembled outline is handed up to the cast.
 */

interface OpenedFile {
  readonly name: string
  readonly bytes: ArrayBuffer
  readonly pageCount: number
  readonly kind: 'pdf' | 'svg'
  /** Kept for an SVG so a DPI change can re-size it without picking the file again. */
  readonly svgText?: string
  /** True when the SVG has no physical units and can be sized by DPI. */
  readonly svgUnitless?: boolean
  /** The DPI the current outline was sized at. */
  readonly svgDpi?: number
}

/** SVG is read here, not by pdf.js, so the file type has to come from the name or MIME. */
function isSvg(name: string, type: string): boolean {
  return /\.svg$/i.test(name) || type === 'image/svg+xml'
}

/** The last file opened, so a trip to Calibrate and back does not make the person pick it again. */
let lastOpened: OpenedFile | null = null

/** The session's layer list and toggles, kept across tab switches beside the opened file. */
let lastLayerView: {
  readonly layers: readonly PdfLayer[]
  readonly state: Record<string, boolean>
} | null = null

export function IngestScreen({
  pattern,
  unit,
  onPattern
}: {
  readonly pattern: Pattern | null
  /** The unit the person reads lengths in; the overlap is typed in it. */
  readonly unit: UnitSystem
  readonly onPattern: (pattern: Pattern) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [file, setFile] = useState<OpenedFile | null>(lastOpened)
  const [range, setRange] = useState(() => ({ from: 1, to: lastOpened?.pageCount ?? 1 }))
  const [columns, setColumns] = useState(1)
  const [rows, setRows] = useState(1)
  const [order, setOrder] = useState<PageOrder>('row')
  const [align, setAlign] = useState<PageAlign>('top')
  const [overlap, setOverlap] = useState(() => overlapFor(unit))
  const [svgDpi, setSvgDpi] = useState(() => String(lastOpened?.svgDpi ?? 96))
  const [layers, setLayers] = useState<readonly PdfLayer[] | null>(() => lastLayerView?.layers ?? null)
  const [layerState, setLayerState] = useState<Record<string, boolean> | null>(
    () => lastLayerView?.state ?? null
  )
  const lastRunRef = useRef<{ target: OpenedFile; range: { from: number; to: number }; layout: Layout } | null>(
    null
  )
  const [busy, setBusy] = useState<'reading' | 'assembling' | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  // A grid that matches the range, unless the person has said otherwise.
  useEffect(() => {
    if (!file) return
    const count = range.to - range.from + 1
    const grid = gridFor(count)
    setColumns(grid.columns)
    setRows(grid.rows)
  }, [file, range.from, range.to])

  useEffect(() => {
    if (!pattern) return
    const canvas = canvasRef.current
    if (!canvas) return
    renderOutline(canvas, pattern.outline.paths, pattern.outline.widthPx, pattern.outline.heightPx, {
      background: '#ffffff',
      stroke: '#111827',
      devicePixelRatio: window.devicePixelRatio || 1
    })
  }, [pattern])

  async function read(picked: File): Promise<void> {
    setBusy('reading')
    setError(null)
    setSvgDpi('96')
    setLayers(null)
    setLayerState(null)
    lastLayerView = null
    lastRunRef.current = null
    try {
      const bytes = await picked.arrayBuffer()
      if (isSvg(picked.name, picked.type)) {
        const text = new TextDecoder().decode(bytes)
        const outline = outlineSvg(text)
        const opened: OpenedFile = {
          name: picked.name,
          bytes,
          pageCount: 1,
          kind: 'svg',
          svgText: text,
          svgUnitless: outline.unitless,
          svgDpi: outline.usedDpi
        }
        lastOpened = opened
        setFile(opened)
        setRange({ from: 1, to: 1 })
        setSvgDpi(String(outline.usedDpi))
        emitSvg(opened, outline)
        return
      }

      const pageCount = await countPages(copy(bytes))
      const opened: OpenedFile = { name: picked.name, bytes, pageCount, kind: 'pdf' }
      lastOpened = opened
      setFile(opened)
      setRange({ from: 1, to: pageCount })
      setOverlap(overlapFor(unit))
      setOrder('row')
      setAlign('top')

      // One page is already a pattern: assembling it is a formality nobody should have to press.
      if (pageCount === 1) {
        const grid = gridFor(1)
        await run(opened, { from: 1, to: 1 }, {
          columns: grid.columns,
          rows: grid.rows,
          order: 'row',
          overlapMm: DEFAULT_OVERLAP_MM,
          align: 'top'
        })
      }
    } catch (cause) {
      setError(
        `Could not read ${picked.name}: ${cause instanceof Error ? cause.message : String(cause)}`
      )
    } finally {
      setBusy(null)
    }
  }

  function emitSvg(opened: OpenedFile, outline: SvgOutline): void {
    onPattern({
      name: opened.name,
      pageCount: 1,
      range: { from: 1, to: 1 },
      layout: SINGLE_PAGE,
      outline
    })
  }

  function changeDpi(value: string): void {
    setSvgDpi(value)
    const dpi = Number(value)
    if (!file?.svgText || !(dpi > 0)) return
    try {
      emitSvg(file, outlineSvg(file.svgText, { dpi }))
      lastOpened = { ...file, svgDpi: dpi }
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function run(
    target: OpenedFile,
    nextRange: { from: number; to: number },
    next: Layout,
    visibility: Record<string, boolean> | null = layerState
  ): Promise<void> {
    const total = nextRange.to - nextRange.from + 1
    lastRunRef.current = { target, range: nextRange, layout: next }
    setBusy('assembling')
    setError(null)
    setProgress({ done: 0, total })
    try {
      const pages = await outlinePages(copy(target.bytes), nextRange, {
        onProgress: (done, count) => setProgress({ done, total: count }),
        layerVisibility: visibility ?? undefined,
        onLayers: (found) => {
          const state = Object.fromEntries(found.map((layer) => [layer.id, layer.visible]))
          lastLayerView = { layers: found, state }
          setLayers(found)
          setLayerState(state)
        }
      })
      const outline = assemblePages(pages, next)
      onPattern({
        name: target.name,
        pageCount: target.pageCount,
        range: nextRange,
        layout: next,
        outline
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  function applyLayers(next: Record<string, boolean>): void {
    setLayerState(next)
    setLayers((current) => {
      if (!current) return current
      const updated = current.map((layer) => ({
        ...layer,
        visible: next[layer.id] ?? layer.visible
      }))
      lastLayerView = { layers: updated, state: next }
      return updated
    })
    const last =
      lastRunRef.current ??
      (file && pattern ? { target: file, range: pattern.range, layout: pattern.layout } : null)
    if (!last) return
    void run(last.target, last.range, last.layout, next)
  }

  function toggleLayer(id: string): void {
    const current =
      layerState ??
      Object.fromEntries((layers ?? []).map((layer) => [layer.id, layer.visible]))
    applyLayers({ ...current, [id]: !(current[id] ?? true) })
  }

  function setAllLayers(visible: boolean): void {
    applyLayers(
      Object.fromEntries((layers ?? []).map((layer) => [layer.id, visible]))
    )
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!file) return

    const overlapMm = parseLength(overlap, unit)
    if (overlapMm === null || overlapMm < 0) {
      setError(`The overlap needs a length, like ${unit === 'metric' ? '10 mm' : '3/8 in'}.`)
      return
    }

    const count = range.to - range.from + 1
    if (count > columns * rows) {
      setError(`${count} pages do not fit ${columns} × ${rows}. Give them more rows or columns.`)
      return
    }

    void run(file, range, { columns, rows, order, overlapMm, align })
  }

  const pagesInRange = range.to - range.from + 1

  return (
    <section className="ingest">
      <label className="drop">
        <span>Open a pattern PDF or SVG</span>
        <input
          type="file"
          accept=".pdf,.svg,application/pdf,image/svg+xml"
          onChange={(event) => {
            const picked = event.target.files?.[0]
            event.target.value = ''
            if (picked) void read(picked)
          }}
        />
      </label>

      {busy === 'reading' && <p className="note">Reading the pattern…</p>}

      {file?.kind === 'svg' && file.svgUnitless && (
        <form className="tile-form" onSubmit={(event) => event.preventDefault()}>
          <fieldset>
            <legend>Picture size</legend>
            <div className="fields">
              <label>
                DPI
                <input
                  type="number"
                  min={1}
                  max={1200}
                  value={svgDpi}
                  onChange={(event) => changeDpi(event.target.value)}
                />
              </label>
              <p className="hint">
                This SVG has no physical units. Set the DPI it was drawn at to give the cast a true size.
              </p>
            </div>
          </fieldset>
        </form>
      )}

      {file?.kind === 'pdf' && layers && layers.length > 0 && (
        <form className="tile-form layer-form" onSubmit={(event) => event.preventDefault()}>
          <fieldset>
            <legend>Layers</legend>
            <div className="layer-list">
              {layers.map((layer) => (
                <label key={layer.id} className="layer-row">
                  <input
                    type="checkbox"
                    checked={layer.visible}
                    disabled={busy !== null}
                    onChange={() => toggleLayer(layer.id)}
                  />
                  <span>{layer.name}</span>
                </label>
              ))}
            </div>
            <div className="layer-actions">
              <button type="button" disabled={busy !== null} onClick={() => setAllLayers(true)}>
                All on
              </button>
              <button type="button" disabled={busy !== null} onClick={() => setAllLayers(false)}>
                All off
              </button>
            </div>
            <p className="hint" role="status">
              {layers.filter((layer) => layer.visible).length} of {layers.length} layer
              {layers.length === 1 ? '' : 's'} on. Starts from the document&apos;s own visibility.
            </p>
          </fieldset>
        </form>
      )}

      {file && file.pageCount > 1 && (
        <form className="tile-form" onSubmit={submit}>
          <fieldset>
            <legend>Pages</legend>
            <div className="fields">
              <label>
                From
                <input
                  type="number"
                  min={1}
                  max={file.pageCount}
                  value={range.from}
                  onChange={(event) =>
                    setRange((current) => ({
                      from: clamp(Number(event.target.value), 1, file.pageCount),
                      to: Math.max(clamp(Number(event.target.value), 1, file.pageCount), current.to)
                    }))
                  }
                />
              </label>
              <label>
                To
                <input
                  type="number"
                  min={1}
                  max={file.pageCount}
                  value={range.to}
                  onChange={(event) =>
                    setRange((current) => ({
                      from: Math.min(current.from, clamp(Number(event.target.value), 1, file.pageCount)),
                      to: clamp(Number(event.target.value), 1, file.pageCount)
                    }))
                  }
                />
              </label>
              <p className="hint">
                {file.pageCount} page{file.pageCount === 1 ? '' : 's'} in the file.
              </p>
            </div>
          </fieldset>

          <fieldset>
            <legend>Arrangement</legend>
            <div className="fields">
              <label>
                Columns
                <input
                  type="number"
                  min={1}
                  max={pagesInRange}
                  value={columns}
                  onChange={(event) => {
                    const next = clamp(Number(event.target.value), 1, pagesInRange)
                    setColumns(next)
                    setRows(Math.ceil(pagesInRange / next))
                  }}
                />
              </label>
              <label>
                Rows
                <input
                  type="number"
                  min={1}
                  max={pagesInRange}
                  value={rows}
                  onChange={(event) => {
                    const next = clamp(Number(event.target.value), 1, pagesInRange)
                    setRows(next)
                    setColumns(Math.ceil(pagesInRange / next))
                  }}
                />
              </label>
              <label>
                Fill
                <select value={order} onChange={(event) => setOrder(event.target.value as PageOrder)}>
                  <option value="row">Across, then down</option>
                  <option value="column">Down, then across</option>
                </select>
              </label>
              <label>
                Align
                <select value={align} onChange={(event) => setAlign(event.target.value as PageAlign)}>
                  <option value="top">Top</option>
                  <option value="centre">Centre</option>
                </select>
              </label>
              <label>
                Overlap
                <span className="with-unit">
                  <input
                    value={overlap}
                    inputMode="text"
                    autoComplete="off"
                    onChange={(event) => setOverlap(event.target.value)}
                  />
                  <span>{unit === 'metric' ? 'mm' : 'in'}</span>
                </span>
              </label>
            </div>
          </fieldset>

          <button type="submit" className="primary" disabled={busy !== null}>
            Assemble {pagesInRange} page{pagesInRange === 1 ? '' : 's'}
          </button>
        </form>
      )}

      {progress && (
        <p className="note" role="status">
          Assembling {progress.done} of {progress.total} pages…
        </p>
      )}

      {error && <p className="note error">{error}</p>}

      {pattern && (
        <>
          <p className="note">
            Casting <strong>{pattern.name}</strong> ·{' '}
            {pattern.range.from === pattern.range.to
              ? 'one page'
              : `pages ${pattern.range.from}–${pattern.range.to} in ${pattern.layout.columns} × ${pattern.layout.rows}`}{' '}
            ·{' '}
            <span className="nowrap">
              {formatLength(pattern.outline.widthMm, unit)} ×{' '}
              {formatLength(pattern.outline.heightMm, unit)}
            </span>{' '}
            · {pattern.outline.paths.length} line
            {pattern.outline.paths.length === 1 ? '' : 's'}. Go to <strong>Cast</strong> to put it on
            the cloth.
          </p>
          <div className="sheet">
            <canvas ref={canvasRef} />
          </div>
        </>
      )}
    </section>
  )
}

/** The squarest grid for `count` pages: 4 pages become 2 × 2, 6 become 3 × 2. */
function gridFor(count: number): { columns: number; rows: number } {  const columns = Math.max(1, Math.ceil(Math.sqrt(count)))
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) }
}

/** The overlap a fresh form starts with, in the unit the person reads. Both are about 10 mm. */
function overlapFor(unit: UnitSystem): string {
  return unit === 'metric' ? '10' : '3/8'
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

/**
 * pdf.js takes ownership of the buffer it is handed — it is transferred to the worker and detached —
 * so the file is copied for every pass. The alternative is holding the document open across edits,
 * which is more lifecycle than a form is worth.
 */
function copy(bytes: ArrayBuffer): ArrayBuffer {
  return bytes.slice(0)
}
