import type { ExtractedPath, PathCommand } from './outline'
import type { PageOutline } from './pdf'
import { INCH_MM } from './units'

/**
 * Assembling a tiled pattern into one coordinate space.
 *
 * Most indie patterns ship as a grid of A4 or Letter pages with a strip of overlap down each seam.
 * The cast needs one drawing in one space, so the pages are placed on that grid, in the order the
 * printer tiled them, and their geometry is moved into a single millimetre space with one resolution.
 *
 * **Every page is clipped to its own box first.** The extractor does not read PDF clip paths, so a
 * producer that draws the whole sheet on every page behind a rectangle clip would otherwise hand back
 * one shifted copy of the whole pattern per page — the finding in
 * [`docs/spike-tiled-pages.md`](../docs/spike-tiled-pages.md) ([#50](https://github.com/therebelrobot/patterncast/issues/50)).
 *
 * Everything here is pure: page outlines in, one outline out. The PDF work and the progress are
 * `client/pdf.ts`, and the choice of layout is the Pattern screen's.
 */

export type PageOrder = 'row' | 'column'
export type PageAlign = 'top' | 'centre'

/** 3/8 in, the imperial default the rest of the app follows; the person can change it. */
export const DEFAULT_OVERLAP_MM = (3 * INCH_MM) / 8

export interface Layout {
  readonly columns: number
  readonly rows: number
  /** `row` fills left to right then down; `column` fills top to bottom then across. */
  readonly order: PageOrder
  /** How far neighbouring pages overlap, in millimetres. */
  readonly overlapMm: number
  /** Where a smaller page sits in a larger slot, for a range of mixed paper sizes. */
  readonly align: PageAlign
}

export const SINGLE_PAGE: Layout = {
  columns: 1,
  rows: 1,
  order: 'row',
  overlapMm: DEFAULT_OVERLAP_MM,
  align: 'top'
}

/** How many pieces a curve is cut into when it crosses a page edge. */
const CURVE_STEPS = 24

interface Point {
  readonly x: number
  readonly y: number
}

interface Rect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/**
 * Place `pages` on `layout`'s grid and return one outline.
 *
 * The pages are read in order: with `row`, page 1 is the top-left and the next goes to its right;
 * with `column`, the next goes below it. Slots left empty at the end of the last row are simply not
 * there — the bounds cover what was placed.
 */
export function assemblePages(pages: readonly PageOutline[], layout: Layout): PageOutline {
  if (pages.length === 0) throw new Error('There is no page to assemble.')

  const columns = Math.max(1, Math.floor(layout.columns))
  const rows = Math.max(1, Math.floor(layout.rows))
  if (pages.length > columns * rows) {
    throw new Error(`That is ${pages.length} pages, but ${columns} × ${rows} holds ${columns * rows}.`)
  }

  const overlap = Math.max(0, layout.overlapMm)
  const slots = pages.map((_, index) => slotOf(index, columns, rows, layout.order))

  // A seam can only be taken out of an edge that actually borders another page. An overlap as wide
  // as that edge would make the stride zero or negative, placing later pages before earlier ones —
  // often a unit mix-up (a "10" meant as mm reads as ten inches in the default imperial mode).
  const seamEdges: number[] = []
  if (new Set(slots.map((slot) => slot.column)).size > 1) {
    seamEdges.push(...pages.map((page) => page.widthMm))
  }
  if (new Set(slots.map((slot) => slot.row)).size > 1) {
    seamEdges.push(...pages.map((page) => page.heightMm))
  }
  const smallestEdge = seamEdges.length > 0 ? Math.min(...seamEdges) : Infinity
  if (overlap >= smallestEdge) {
    const shown = (value: number): number => Number(value.toFixed(2))
    throw new Error(
      `An overlap of ${shown(overlap)} mm is too wide for a ${shown(smallestEdge)} mm page edge; ` +
        'use a smaller seam.'
    )
  }

  // A column is as wide as its widest page, and a row as tall as its tallest: mixed paper sizes
  // then line up on the grid instead of skewing every page after them.
  const columnWidth: number[] = Array.from({ length: columns }, () => 0)
  const rowHeight: number[] = Array.from({ length: rows }, () => 0)
  pages.forEach((page, index) => {
    const slot = slots[index]
    if (!slot) return
    columnWidth[slot.column] = Math.max(columnWidth[slot.column] ?? 0, page.widthMm)
    rowHeight[slot.row] = Math.max(rowHeight[slot.row] ?? 0, page.heightMm)
  })

  const columnX = offsets(columnWidth, slots.map((slot) => slot.column), overlap)
  const rowY = offsets(rowHeight, slots.map((slot) => slot.row), overlap)

  const lastColumn = Math.max(...slots.map((slot) => slot.column))
  const lastRow = Math.max(...slots.map((slot) => slot.row))
  const widthMm = (columnX[lastColumn] ?? 0) + (columnWidth[lastColumn] ?? 0)
  const heightMm = (rowY[lastRow] ?? 0) + (rowHeight[lastRow] ?? 0)

  // One resolution for the assembled drawing: the sharpest page wins, and the rest are scaled up.
  const pxPerMm = Math.max(...pages.map((page) => page.widthPx / page.widthMm))

  const paths: ExtractedPath[] = []
  pages.forEach((page, index) => {
    const slot = slots[index]
    if (!slot) return
    const slotWidth = columnWidth[slot.column] ?? page.widthMm
    const slotHeight = rowHeight[slot.row] ?? page.heightMm
    // Across, a narrower page is centred in its column; down, `align` decides.
    const originXMm = (columnX[slot.column] ?? 0) + (slotWidth - page.widthMm) / 2
    const originYMm =
      (rowY[slot.row] ?? 0) +
      (layout.align === 'centre' ? (slotHeight - page.heightMm) / 2 : 0)

    const pagePxPerMm = page.widthPx / page.widthMm
    const scale = pxPerMm / pagePxPerMm
    const offsetX = originXMm * pxPerMm
    const offsetY = originYMm * pxPerMm

    const clipped = clipToPage(page.paths, {
      left: 0,
      top: 0,
      right: page.widthPx,
      bottom: page.heightPx
    })
    for (const path of clipped) {
      paths.push({ paint: path.paint, commands: move(path.commands, scale, offsetX, offsetY) })
    }
  })

  return {
    widthPx: Math.round(widthMm * pxPerMm),
    heightPx: Math.round(heightMm * pxPerMm),
    widthMm,
    heightMm,
    paths
  }
}

/** Where one page sits on the grid. */
function slotOf(
  index: number,
  columns: number,
  rows: number,
  order: PageOrder
): { column: number; row: number } {
  return order === 'column'
    ? { column: Math.floor(index / rows), row: index % rows }
    : { column: index % columns, row: Math.floor(index / columns) }
}

/**
 * The top-left corner of every slot, in millimetres, with the overlap taken off each seam.
 * Empty slots keep their index and take no space, so a partial last row does not stretch the sheet.
 */
function offsets(sizes: readonly number[], used: readonly number[], overlap: number): number[] {
  const result: number[] = Array.from({ length: sizes.length }, () => 0)
  const occupied = [...new Set(used)].sort((a, b) => a - b)
  let cursor = 0
  for (const index of occupied) {
    result[index] = cursor
    cursor += (sizes[index] ?? 0) - overlap
  }
  return result
}

/** Uniform scale and translation: page pixels into assembled pixels. */
function move(commands: readonly PathCommand[], scale: number, dx: number, dy: number): PathCommand[] {
  const at = (x: number, y: number): Point => ({ x: x * scale + dx, y: y * scale + dy })
  return commands.map((command) => {
    switch (command.op) {
      case 'M':
      case 'L': {
        const point = at(command.x, command.y)
        return { op: command.op, x: point.x, y: point.y }
      }
      case 'C': {
        const a = at(command.x1, command.y1)
        const b = at(command.x2, command.y2)
        const c = at(command.x, command.y)
        return { op: 'C', x1: a.x, y1: a.y, x2: b.x, y2: b.y, x: c.x, y: c.y }
      }
      case 'Q': {
        const a = at(command.x1, command.y1)
        const b = at(command.x, command.y)
        return { op: 'Q', x1: a.x, y1: a.y, x: b.x, y: b.y }
      }
      case 'Z':
        return command
    }
  })
}

// --- clipping one page to its own box -----------------------------------

/**
 * Keep only what lies inside the page. A path that was fully on the page is returned untouched —
 * curves stay curves — and only the geometry that crosses an edge is cut.
 */
export function clipToPage(paths: readonly ExtractedPath[], rect: Rect): ExtractedPath[] {
  const kept: ExtractedPath[] = []
  for (const path of paths) {
    const commands = clipCommands(path.commands, rect)
    if (commands.length > 0) kept.push({ paint: path.paint, commands })
  }
  return kept
}

function clipCommands(commands: readonly PathCommand[], rect: Rect): PathCommand[] {
  const out: PathCommand[] = []
  let current: Point | null = null
  let start: Point | null = null
  let drawing = false
  let drawingFrom: Point | null = null

  const begin = (point: Point): void => {
    out.push({ op: 'M', x: point.x, y: point.y })
    drawing = true
    drawingFrom = point
  }

  /** One segment from `a` to `b`. `curve` is the original command, kept as-is when it fits. */
  const segment = (a: Point, b: Point, curve?: Extract<PathCommand, { op: 'C' | 'Q' }>): void => {
    const box = boxOf(a, b, curve)
    if (inside(box, rect)) {
      if (!drawing) begin(a)
      out.push(curve ?? { op: 'L', x: b.x, y: b.y })
      return
    }
    if (outside(box, rect)) {
      drawing = false
      return
    }

    // The segment crosses an edge. A straight run is cut exactly; a curve is sampled, because the
    // projective-exact clip of a Bézier is more machinery than a cutting guide needs.
    const points = curve ? sample(a, b, curve, CURVE_STEPS) : [a, b]
    for (let i = 1; i < points.length; i += 1) {
      const from = points[i - 1]
      const to = points[i]
      if (!from || !to) continue
      const cut = clipLine(from, to, rect)
      if (!cut) {
        drawing = false
        continue
      }
      if (!drawing) begin(cut[0])
      out.push({ op: 'L', x: cut[1].x, y: cut[1].y })
    }
    if (!pointInside(b, rect)) drawing = false
  }

  for (const command of commands) {
    if (command.op === 'M') {
      current = { x: command.x, y: command.y }
      start = current
      drawing = false
      drawingFrom = null
      continue
    }
    if (command.op === 'Z') {
      if (current && start) {
        // A close that fits stays a close only when the subpath still starts at the original M.
        const closesAtStart =
          drawing &&
          drawingFrom !== null &&
          (drawingFrom as Point).x === start.x &&
          (drawingFrom as Point).y === start.y
        if (closesAtStart && inside(boxOf(current, start), rect)) out.push({ op: 'Z' })
        else segment(current, start)
      }
      current = start
      drawing = false
      drawingFrom = null
      continue
    }
    if (!current) continue
    const end = { x: command.x, y: command.y }
    segment(current, end, command.op === 'C' || command.op === 'Q' ? command : undefined)
    current = end
  }

  return out
}

function boxOf(a: Point, b: Point, curve?: Extract<PathCommand, { op: 'C' | 'Q' }>): Rect {
  const xs = [a.x, b.x]
  const ys = [a.y, b.y]
  if (curve?.op === 'C') {
    xs.push(curve.x1, curve.x2)
    ys.push(curve.y1, curve.y2)
  } else if (curve?.op === 'Q') {
    xs.push(curve.x1)
    ys.push(curve.y1)
  }
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys)
  }
}

function inside(box: Rect, rect: Rect): boolean {
  return box.left >= rect.left && box.right <= rect.right && box.top >= rect.top && box.bottom <= rect.bottom
}

function outside(box: Rect, rect: Rect): boolean {
  return box.right < rect.left || box.left > rect.right || box.bottom < rect.top || box.top > rect.bottom
}

function pointInside(point: Point, rect: Rect): boolean {
  return (
    point.x >= rect.left &&
    point.x <= rect.right &&
    point.y >= rect.top &&
    point.y <= rect.bottom
  )
}

/** Liang–Barsky: the part of one straight segment inside the rectangle, or null. */
function clipLine(a: Point, b: Point, rect: Rect): readonly [Point, Point] | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const p = [-dx, dx, -dy, dy]
  const q = [a.x - rect.left, rect.right - a.x, a.y - rect.top, rect.bottom - a.y]

  let enter = 0
  let leave = 1
  for (let i = 0; i < 4; i += 1) {
    const pi = p[i] ?? 0
    const qi = q[i] ?? 0
    if (pi === 0) {
      if (qi < 0) return null
      continue
    }
    const t = qi / pi
    if (pi < 0) {
      if (t > leave) return null
      if (t > enter) enter = t
    } else {
      if (t < enter) return null
      if (t < leave) leave = t
    }
  }

  return [
    { x: a.x + enter * dx, y: a.y + enter * dy },
    { x: a.x + leave * dx, y: a.y + leave * dy }
  ]
}

/** Points along a segment or curve, `steps` pieces long. */
function sample(
  a: Point,
  b: Point,
  curve: Extract<PathCommand, { op: 'C' | 'Q' }>,
  steps: number
): Point[] {
  const points: Point[] = []
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const u = 1 - t
    if (curve.op === 'C') {
      points.push({
        x: u * u * u * a.x + 3 * u * u * t * curve.x1 + 3 * u * t * t * curve.x2 + t * t * t * b.x,
        y: u * u * u * a.y + 3 * u * u * t * curve.y1 + 3 * u * t * t * curve.y2 + t * t * t * b.y
      })
    } else {
      points.push({
        x: u * u * a.x + 2 * u * t * curve.x1 + t * t * b.x,
        y: u * u * a.y + 2 * u * t * curve.y1 + t * t * b.y
      })
    }
  }
  return points
}
