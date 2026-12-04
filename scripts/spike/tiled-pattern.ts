import { writeFileSync } from 'node:fs'

/**
 * A tiled A4 pattern, generated rather than stored as a binary fixture.
 *
 * It is the shape real indie patterns ship in: one drawing split across a 2 × 2 grid of A4 pages,
 * overlapping by 10 mm, with registration marks and page labels. The piece outline is emitted on
 * every page it crosses, so the assembled drawing only reads as one piece if the pages are placed
 * back on the grid — which is exactly what [#50](https://github.com/therebelrobot/patterncast/issues/50)
 * has to do.
 *
 * Density is deliberate and stated: each page carries the outline segments that cross it plus
 * `CONSTRUCTION_PER_PAGE` small construction paths, because a real pattern page is mostly many
 * short lines (seam allowances, notches, fold marks), not one big shape. `scripts/spike/report.ts`
 * prints what that comes to.
 */

/** A4 in PDF points (1/72 in): 210 × 297 mm. */
export const PAGE_W = 595.2756
export const PAGE_H = 841.8898

/** 10 mm of overlap, which is what most tiled patterns ask you to trim to. */
export const OVERLAP = 28.3465

export const COLUMNS = 2
export const ROWS = 2

/** Short lines per page, standing in for a real page's seam and construction marks. */
const CONSTRUCTION_PER_PAGE = 600

export const STEP_X = PAGE_W - OVERLAP
export const STEP_Y = PAGE_H - OVERLAP
/** The whole sheet, in page-top-down points. */
export const SHEET = {
  width: COLUMNS * STEP_X + OVERLAP,
  height: ROWS * STEP_Y + OVERLAP
}

interface Segment {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
}

interface Curve {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly x3: number
  readonly y3: number
}

type Piece = {
  readonly name: string
  readonly segments: Segment[]
  readonly curves: Curve[]
}

/**
 * How a producer splits one drawing across pages: `sliced` emits only what crosses each page,
 * `clipped` draws the whole sheet on every page inside a rectangle clip.
 */
export type TileStyle = 'sliced' | 'clipped'

/** One garment piece spanning both columns and rows, so no page holds a complete drawing. */
function bodice(): Piece {
  const segments: Segment[] = []
  const curves: Curve[] = []
  const left = 120
  const right = 1040
  const top = 200
  const bottom = 1450

  segments.push(
    { x1: left, y1: top, x2: left, y2: bottom },
    { x1: left, y1: bottom, x2: right, y2: bottom },
    { x1: right, y1: bottom, x2: right, y2: top },
    // Neckline and armhole, as straight runs either side of a curve.
    { x1: right, y1: top, x2: right - 180, y2: top },
    { x1: left + 180, y1: top, x2: left, y2: top },
    // Waist seam and grainline.
    { x1: left, y1: 900, x2: right, y2: 900 },
    { x1: 580, y1: 240, x2: 580, y2: 1430 }
  )

  curves.push({
    x1: right - 180,
    y1: top,
    x2: right - 120,
    y2: top + 110,
    x3: right - 120,
    y3: top + 240
  })
  curves.push({ x1: left + 180, y1: top, x2: left + 120, y2: top + 110, x3: left + 120, y3: top + 240 })
  curves.push({ x1: left + 120, y1: top + 240, x2: left + 120, y2: top + 420, x3: left + 200, y3: top + 420 })
  curves.push({ x1: right - 120, y1: top + 240, x2: right - 120, y2: top + 420, x3: right - 200, y3: top + 420 })

  // Notches along the long seams, roughly every 120 pt.
  for (let y = bottom; y > top; y -= 120) {
    segments.push({ x1: left - 12, y1: y, x2: left + 12, y2: y })
    segments.push({ x1: right - 12, y1: y, x2: right + 12, y2: y })
  }

  return { name: 'Front bodice', segments, curves }
}

/** Deterministic pseudo-random, so two runs produce the same fixture and the same numbers. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

/** Short construction lines inside one page's box, in global coordinates. */
function construction(pageColumn: number, pageRow: number): Segment[] {
  const next = random(pageColumn * 31 + pageRow * 17 + 7)
  const originX = pageColumn * STEP_X
  const originY = pageRow * STEP_Y
  const segments: Segment[] = []
  for (let i = 0; i < CONSTRUCTION_PER_PAGE; i += 1) {
    const x = originX + 30 + next() * (PAGE_W - 60)
    const y = originY + 30 + next() * (PAGE_H - 60)
    const length = 20 + next() * 60
    segments.push({ x1: x, y1: y, x2: x + length, y2: y + length * (next() - 0.5) })
  }
  return segments
}

/** Every page's construction lines, for the producer that draws the whole sheet on every page. */
function allConstruction(): Segment[] {
  const segments: Segment[] = []
  for (let row = 0; row < ROWS; row += 1) {
    for (let column = 0; column < COLUMNS; column += 1) {
      segments.push(...construction(column, row))
    }
  }
  return segments
}

/** Where a global top-down point lands on one page, in that page's bottom-up user space. */
function toPage(
  x: number,
  y: number,
  pageColumn: number,
  pageRow: number
): { x: number; y: number } {
  return {
    x: x - pageColumn * STEP_X,
    y: PAGE_H - (y - pageRow * STEP_Y)
  }
}

function intersects(x1: number, y1: number, x2: number, y2: number, left: number, top: number, right: number, bottom: number): boolean {
  const minX = Math.min(x1, x2)
  const maxX = Math.max(x1, x2)
  const minY = Math.min(y1, y2)
  const maxY = Math.max(y1, y2)
  return minX <= right && maxX >= left && minY <= bottom && maxY >= top
}

function pageContent(piece: Piece, pageColumn: number, pageRow: number, style: TileStyle): string {
  const left = pageColumn * STEP_X
  const top = pageRow * STEP_Y
  const right = left + PAGE_W
  const bottom = top + PAGE_H

  const ops: string[] = ['1 w', '0 0 0 RG', '0 0 0 rg']
  // The two ways producers tile. `sliced` emits only what crosses the page; `clipped` draws the
  // whole sheet inside a rectangle clip, which is what many exporters do and what extraction
  // cannot see through (it does not read clip paths).
  const keep = (x1: number, y1: number, x2: number, y2: number): boolean =>
    style === 'clipped' || intersects(x1, y1, x2, y2, left, top, right, bottom)

  for (const segment of piece.segments) {
    if (!keep(segment.x1, segment.y1, segment.x2, segment.y2)) continue
    const a = toPage(segment.x1, segment.y1, pageColumn, pageRow)
    const b = toPage(segment.x2, segment.y2, pageColumn, pageRow)
    ops.push(`${n(a.x)} ${n(a.y)} m ${n(b.x)} ${n(b.y)} l S`)
  }

  for (const curve of piece.curves) {
    // Bounding box of the control polygon is enough to decide whether the curve crosses the page.
    const xs = [curve.x1, curve.x2, curve.x3]
    const ys = [curve.y1, curve.y2, curve.y3]
    if (
      !keep(
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys)
      )
    ) {
      continue
    }
    const a = toPage(curve.x1, curve.y1, pageColumn, pageRow)
    const b = toPage(curve.x2, curve.y2, pageColumn, pageRow)
    const c = toPage(curve.x3, curve.y3, pageColumn, pageRow)
    // `c` wants two control points and an end point; the fixture's quadratic-ish curve duplicates
    // the single control so the segment is real geometry rather than a dropped operator.
    ops.push(
      `${n(a.x)} ${n(a.y)} m ${n(b.x)} ${n(b.y)} ${n(b.x)} ${n(b.y)} ${n(c.x)} ${n(c.y)} c S`
    )
  }

  for (const segment of style === 'clipped' ? allConstruction() : construction(pageColumn, pageRow)) {
    const a = toPage(segment.x1, segment.y1, pageColumn, pageRow)
    const b = toPage(segment.x2, segment.y2, pageColumn, pageRow)
    ops.push(`${n(a.x)} ${n(a.y)} m ${n(b.x)} ${n(b.y)} l S`)
  }

  // Registration marks: a small cross in each corner, so a person can line the pages up by eye.
  const margin = 18
  const arm = 9
  for (const [x, y] of [
    [margin, margin],
    [PAGE_W - margin, margin],
    [margin, PAGE_H - margin],
    [PAGE_W - margin, PAGE_H - margin]
  ] as const) {
    ops.push(`${n(x - arm)} ${n(y)} m ${n(x + arm)} ${n(y)} l S`)
    ops.push(`${n(x)} ${n(y - arm)} m ${n(x)} ${n(y + arm)} l S`)
  }

  // Labels are text, which extraction drops: they cost the operator list and nothing else.
  ops.push(`BT /F1 10 Tf 24 ${n(PAGE_H - 24)} Td (Page ${pageRow * COLUMNS + pageColumn + 1}) Tj ET`)

  const body = ops.join('\n')
  return style === 'clipped' ? `q 0 0 ${n(PAGE_W)} ${n(PAGE_H)} re W n\n${body}\nQ` : body
}

function n(value: number): string {
  return Number(value.toFixed(2)).toString()
}

/** Build the tiled PDF. No binary fixture in the repo: it is generated on demand. */
export function buildTiledPatternPdf(style: TileStyle = 'sliced'): Uint8Array {
  const piece = bodice()
  const pageCount = COLUMNS * ROWS

  // 1 catalog, 2 pages tree, 3 font, then one page + one contents per page.
  const pageObjects: string[] = []
  const contentObjects: string[] = []

  for (let index = 0; index < pageCount; index += 1) {
    const pageColumn = index % COLUMNS
    const pageRow = Math.floor(index / COLUMNS)
    const content = pageContent(piece, pageColumn, pageRow, style)
    const pageNumber = 4 + index * 2
    pageObjects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(PAGE_W)} ${n(PAGE_H)}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageNumber + 1} 0 R >>`
    )
    contentObjects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  }

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageObjects.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${pageCount} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pageObjects.flatMap((page, index) => [page, contentObjects[index] ?? ''])
  ]

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })

  const xrefOffset = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`

  return new TextEncoder().encode(pdf)
}

if (process.argv[1]?.endsWith('tiled-pattern.ts')) {
  const target = process.argv[2] ?? 'tiled-pattern.pdf'
  writeFileSync(target, buildTiledPatternPdf())
  console.log(`wrote ${target} (${COLUMNS} × ${ROWS} A4, ${OVERLAP} pt overlap)`)
}
