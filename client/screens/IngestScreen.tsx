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
import { INCH_MM, formatLength, formatQuantity, parseLength, type UnitSystem } from '../units'

/**
 * Open a pattern PDF, say how its pages tile, and assemble them into one drawing.
 *
 * Most patterns are printed as a grid of pages with an overlap down each seam, so one page is one
 * fragment. This screen is where the fragments become a pattern ([#50](https://github.com/therebelrobot/patterncast/issues/50)):
 * the range, the grid, the order and the overlap are all correctable, and the assembled bounds are
 * shown before anything is cast.
 *
 * Nothing is uploaded: the bytes are read here and the assembled outline is handed up to the cast.
 * The empty and ready states follow the UX pass ([#139](https://github.com/therebelrobot/patterncast/issues/139)).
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

/** Drops the module-level file and layer state kept across tab switches (used after a desktop send). */
export function forgetOpened(): void {
  lastOpened = null
  lastLayerView = null
}

export function IngestScreen({
  pattern,
  unit,
  onPattern,
  onContinue,
  continueLabel = 'Continue to calibrate →',
  continueHint,
  continueHelper = 'Open either section to adjust and re-preview before calibrating.'
}: {
  readonly pattern: Pattern | null
  /** The unit the person reads lengths in; the overlap is typed in it. */
  readonly unit: UnitSystem
  readonly onPattern: (pattern: Pattern | null) => void
  readonly onContinue: () => void
  readonly continueLabel?: string
  readonly continueHint?: string
  readonly continueHelper?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [file, setFile] = useState<OpenedFile | null>(lastOpened)
  const [range, setRange] = useState(() =>
    pattern ? pattern.range : { from: 1, to: lastOpened?.pageCount ?? 1 }
  )
  const [columns, setColumns] = useState(() => pattern?.layout.columns ?? 1)
  const [rows, setRows] = useState(() => pattern?.layout.rows ?? 1)
  const [order, setOrder] = useState<PageOrder>(() => pattern?.layout.order ?? 'row')
  const [align, setAlign] = useState<PageAlign>(() => pattern?.layout.align ?? 'top')
  const [overlap, setOverlap] = useState(() =>
    pattern ? overlapEntry(pattern.layout.overlapMm, unit) : overlapFor(unit)
  )
  const [svgDpi, setSvgDpi] = useState(() => String(lastOpened?.svgDpi ?? 96))
  const [layers, setLayers] = useState<readonly PdfLayer[] | null>(() => lastLayerView?.layers ?? null)
  const [layerState, setLayerState] = useState<Record<string, boolean> | null>(
    () => lastLayerView?.state ?? null
  )
  const [pagesOpen, setPagesOpen] = useState<boolean | null>(null)
  const [layersOpen, setLayersOpen] = useState(false)
  const lastRunRef = useRef<{ target: OpenedFile; range: { from: number; to: number }; layout: Layout } | null>(
    null
  )
  const [busy, setBusy] = useState<'reading' | 'assembling' | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  // A grid that matches the range, unless the person has said otherwise. A layout restored
  // from the assembled pattern keeps its chosen grid instead of being overwritten on mount.
  const gridSyncRef = useRef<{ file: OpenedFile; from: number; to: number } | null>(
    pattern && lastOpened
      ? { file: lastOpened, from: pattern.range.from, to: pattern.range.to }
      : null
  )
  useEffect(() => {
    if (!file) return
    const synced = gridSyncRef.current
    if (synced && synced.file === file && synced.from === range.from && synced.to === range.to) {
      return
    }
    gridSyncRef.current = { file, from: range.from, to: range.to }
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
    setProgress(null)
    setSvgDpi('96')
    setLayers(null)
    setLayerState(null)
    setPagesOpen(null)
    setLayersOpen(false)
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
      // A new file replaces whatever was ready before it; a multi-page PDF becomes ready once
      // the person has chosen its layout and assembled it.
      onPattern(null)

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
  const pagesExpanded = pagesOpen ?? !pattern
  const readyPages = pattern ? pattern.range.to - pattern.range.from + 1 : pagesInRange
  const readyLayout = pattern?.layout ?? {
    columns,
    rows,
    overlapMm: parseLength(overlap, unit) ?? DEFAULT_OVERLAP_MM
  }
  const fileSummary = (): string => {
    if (!file) return ''
    if (file.kind === 'svg') {
      return file.svgUnitless ? `1 page · ${svgDpi} DPI` : '1 page'
    }
    if (readyPages <= 1) return '1 page'
    return `${readyPages} pages · ${readyLayout.columns} × ${readyLayout.rows} grid · ${overlapLabel(readyLayout.overlapMm, unit)} overlap`
  }
  const pagesSummary = (): string => {
    if (!file) return ''
    if (file.kind === 'svg') {
      return file.svgUnitless ? `1 page · ${svgDpi} DPI` : '1 page'
    }
    if (readyPages <= 1) return '1 page'
    return `${readyPages} pages · ${readyLayout.columns} × ${readyLayout.rows} · ${overlapLabel(readyLayout.overlapMm, unit)}`
  }
  const layersOn = (layers ?? []).filter((layer) => layer.visible).length
  const status = (
    <>
      {busy === 'reading' && (
        <p className="note" role="status">
          Reading the pattern…
        </p>
      )}
      {progress && (
        <p className="note" role="status">
          Assembling {progress.done} of {progress.total} pages…
        </p>
      )}
      {error && (
        <p className="note error" role="alert">
          {error}
        </p>
      )}
    </>
  )
  const fileInput = (label: string) => (
    <input
      type="file"
      aria-label={label}
      accept=".pdf,.svg,application/pdf,image/svg+xml"
      onChange={(event) => {
        const picked = event.target.files?.[0]
        event.target.value = ''
        if (picked) void read(picked)
      }}
    />
  )

  return (
    <section className="ingest">
      {!file ? (
        <div className="pattern-start">
          <h2 className="pattern-start-title">Start with your pattern.</h2>
          <p className="pattern-lede">
            A PDF or SVG, read on this device. Nothing is uploaded, and nothing is stored.
          </p>

          <label className="pattern-drop">
              <span className="pattern-file-input">{fileInput('Choose file')}</span>
            <span className="pattern-format-badge">PDF · SVG</span>
            <svg
              className="pattern-drop-art"
              viewBox="0 0 220 110"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M42 92 L34 44 L54 30 L72 38 L92 26 L112 38 L130 30 L150 44 L142 92 L112 86 L72 86 Z" />
              <path d="M72 38 L72 86" />
              <path d="M92 28 L92 86" />
              <path d="M150 44 C174 46 188 62 184 82 C180 98 164 102 148 96" />
              <path d="M92 78 L92 44" />
              <path d="M84 54 L92 44 L100 54" />
            </svg>
            <span className="pattern-drop-title">Open a pattern</span>
            <span className="pattern-drop-hint">Tap to choose a file from this device</span>
            <span className="pattern-choose" aria-hidden="true">
              Choose file
            </span>
          </label>

          {status}

          <div className="pattern-how">
            <p className="pattern-eyebrow">HOW IT WORKS</p>
            <ol className="pattern-steps">
              <li>
                <span className="pattern-step-num" aria-hidden="true">
                  1
                </span>
                <span className="pattern-step-text">
                  <strong>Open a pattern</strong>
                  <span>PDF or SVG · pages assemble on-device</span>
                </span>
              </li>
              <li>
                <span className="pattern-step-num" aria-hidden="true">
                  2
                </span>
                <span className="pattern-step-text">
                  <strong>Make 1:1 true</strong>
                  <span>Print a sheet, or measure a rectangle</span>
                </span>
              </li>
              <li>
                <span className="pattern-step-num" aria-hidden="true">
                  3
                </span>
                <span className="pattern-step-text">
                  <strong>Cast it on cloth</strong>
                  <span>Live camera + line-only overlay</span>
                </span>
              </li>
            </ol>
          </div>

          <p className="pattern-private">Nothing leaves this device.</p>
        </div>
      ) : (
        <div className="pattern-loaded">
          <div className="pattern-summary">
            <div className="pattern-file-row">
              <span className="pattern-file-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M6 3h8l4 4v14H6z" />
                  <path d="M14 3v4h4" />
                </svg>
              </span>
              <span className="pattern-file-text">
                <strong className="pattern-file-name">{file.name}</strong>
                <span className="pattern-file-meta">{fileSummary()}</span>
              </span>
              <label className="pattern-replace">
                <span className="pattern-file-input">{fileInput('Replace pattern')}</span>
                Replace
              </label>
            </div>

            {pattern && (
              <>
                <div className="pattern-preview">
                  <div className="pattern-preview-labels">
                    <span>PREVIEW</span>
                    <span>TRUE SIZE</span>
                  </div>
                  <div className="sheet">
                    <canvas ref={canvasRef} />
                  </div>
                  <div className="pattern-preview-foot">
                    <span className="nowrap">
                      {formatLength(pattern.outline.widthMm, unit)} ×{' '}
                      {formatLength(pattern.outline.heightMm, unit)}
                    </span>
                    <span>
                      {pattern.outline.paths.length} line
                      {pattern.outline.paths.length === 1 ? '' : 's'} · {readyPages} page
                      {readyPages === 1 ? '' : 's'}
                    </span>
                  </div>
                </div>
                <p className="pattern-ready">
                  <span className="pattern-ready-check" aria-hidden="true">
                    ✓
                  </span>
                  Pattern ready · true size known
                </p>
              </>
            )}
          </div>

          {status}

          <section className="pattern-disclosure">
            <button
              type="button"
              className="pattern-disclosure-toggle"
              aria-expanded={pagesExpanded}
              aria-controls="pattern-pages-panel"
              onClick={() => setPagesOpen(!pagesExpanded)}
            >
              <span className="pattern-disclosure-label">Pages &amp; layout</span>
              <span className="pattern-disclosure-summary">{pagesSummary()}</span>
              <span className="pattern-chevron" aria-hidden="true">
                ›
              </span>
            </button>
            {pagesExpanded && (
              <div id="pattern-pages-panel" className="pattern-disclosure-panel">
                {file.kind === 'svg' ? (
                  file.svgUnitless ? (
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
                            This SVG has no physical units. Set the DPI it was drawn at to give the
                            cast a true size.
                          </p>
                        </div>
                      </fieldset>
                    </form>
                  ) : (
                    <p className="hint">This SVG is already at true size.</p>
                  )
                ) : file.pageCount > 1 ? (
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
                          Fill order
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
                ) : (
                  <p className="hint">One page — nothing to tile.</p>
                )}
              </div>
            )}
          </section>

          {file.kind === 'pdf' && layers && layers.length > 0 && (
            <section className="pattern-disclosure">
              <button
                type="button"
                className="pattern-disclosure-toggle"
                aria-expanded={layersOpen}
                aria-controls="pattern-layers-panel"
                onClick={() => setLayersOpen(!layersOpen)}
              >
                <span className="pattern-disclosure-label">Layers</span>
                <span className="pattern-disclosure-summary">
                  {layersOn} of {layers.length} on
                </span>
                <span className="pattern-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
              {layersOpen && (
                <div id="pattern-layers-panel" className="pattern-disclosure-panel">
                  <form className="tile-form layer-form" onSubmit={(event) => event.preventDefault()}>
                    <fieldset>
                      <legend>Layer visibility</legend>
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
                        {layersOn} of {layers.length} layer
                        {layers.length === 1 ? '' : 's'} on. Starts from the document&apos;s own
                        visibility.
                      </p>
                    </fieldset>
                  </form>
                </div>
              )}
            </section>
          )}

          {pattern && (
            <>
              {continueHelper && <p className="pattern-helper">{continueHelper}</p>}
              <button
                type="button"
                className="pattern-continue"
                disabled={busy !== null}
                onClick={onContinue}
              >
                {continueLabel}
              </button>
              {continueHint && <p className="hint">{continueHint}</p>}
            </>
          )}
        </div>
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

/** The overlap as its field reads, keeping common ruler fractions instead of 0.38 in. */
function overlapEntry(mm: number, unit: UnitSystem): string {
  if (unit === 'metric') return formatQuantity(mm, unit)
  const inches = mm / INCH_MM
  for (const denominator of [2, 4, 8, 16]) {
    const numerator = Math.round(inches * denominator)
    if (Math.abs(inches - numerator / denominator) > 0.001) continue
    if (numerator % denominator === 0) return String(numerator / denominator)
    return `${numerator}/${denominator}`
  }
  return formatQuantity(mm, unit)
}

/** Keep common ruler fractions readable instead of rounding 3/8 in down to 0.37 in. */
function overlapLabel(mm: number, unit: UnitSystem): string {
  return unit === 'metric' ? formatLength(mm, unit) : `${overlapEntry(mm, unit)} in`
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
