import {
  FIDUCIAL_SIZE_MM,
  FIDUCIAL_VIEWBOX,
  PAPER_SIZES,
  REGISTRATION_INSET_MM,
  REGISTRATION_SIZE_MM,
  fiducialCells,
  rulerLengthMm,
  rulerTicks,
  type PaperId,
  type TickTier
} from './sheet'
import { formatLength, type UnitSystem } from './units'

/**
 * A calibration sheet written as a PDF, at exact page size.
 *
 * This exists because the browser's print pipeline cannot be trusted to be 1:1. Desktop engines
 * honour `@page { size }`, but iOS prints through `UIPrintInteractionController`, which ignores it
 * and shrinks the page into the printable area — so a "100%" print comes out ~6% short. A PDF's
 * page box is honoured by AirPrint and by desktop alike, so the sheet prints true size everywhere.
 *
 * `correction` counter-scales the sheet so the next print is true size: a printer that prints a
 * 6 in ruler at 5⅝ in (a scale of 0.9375) is compensated with a correction of 1 / 0.9375 ≈ 1.067,
 * so the ruler is drawn 6.4 in long and the printer prints it at 6 in. `client/sheet.ts` bounds it.
 *
 * The page is **centre-aligned**: the sheet's content is one block, centred on the paper, so a
 * correction grows it symmetrically instead of running off one edge. Registration marks and the
 * footer stay on the page edges, because they are page furniture, not part of the block.
 *
 * The output is vector, uses only the base-14 Helvetica fonts, and has **no dependency**. Text is
 * kept ASCII so byte offsets and string indices agree (the cross-reference table depends on that).
 */

/** PDF user space: 1 pt = 1/72 in, so a millimetre is exactly this many points. */
export const PT_PER_MM = 72 / 25.4

/** Ticks earn a taller mark by tier; the tallest is one whole unit. */
const TICK_HEIGHT_MM: Readonly<Record<TickTier, number>> = {
  major: 5,
  half: 3.6,
  quarter: 2.6,
  minor: 1.6
}

/** Body text wraps to this measure, so the block reads as one centred column (mirrors the CSS). */
const TEXT_MEASURE_MM = 120

export interface PageSizePt {
  readonly widthPt: number
  readonly heightPt: number
}

/** The exact printed page box, in points, for a paper size. */
export function pageSizePt(paper: PaperId): PageSizePt {
  const size = PAPER_SIZES[paper]
  return { widthPt: round(size.widthMm * PT_PER_MM), heightPt: round(size.heightMm * PT_PER_MM) }
}

/** A PDF number: at most three decimals, no trailing zeros. 0.001 pt is ~0.35 µm. */
function round(value: number): number {
  return Number(value.toFixed(3))
}

function num(value: number): string {
  return String(round(value))
}

/** PDF literal strings need `\`, `(` and `)` escaped; other bytes stay as-is. */
function escapeText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

/**
 * The base-14 fonts only carry WinAnsi here, so the typographic characters the screen uses
 * (curly quotes, em dash, middot) are folded to ASCII rather than mis-encoded.
 */
function ascii(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00b7/g, '-')
    .replace(/[^\x20-\x7e]/g, '?')
}

/** Helvetica averages about half an em per glyph; good enough to centre and wrap short labels. */
function estimateWidthPt(text: string, sizePt: number): number {
  return text.length * sizePt * 0.5
}

type Axis = (mm: number) => string

/** Drawing operators that push into `out`, mapping millimetre coordinates through `x` and `y`. */
function pen(out: string[], x: Axis, y: Axis) {
  const line = (x1: number, y1: number, x2: number, y2: number, widthMm: number): void => {
    out.push(`${num(widthMm * PT_PER_MM)} w`)
    out.push(`${x(x1)} ${y(y1)} m ${x(x2)} ${y(y2)} l S`)
  }

  /** `fill` is the PDF gray level: 0 black, 1 white. `topMm` is the top edge of the box. */
  const rect = (xMm: number, topMm: number, wMm: number, hMm: number, fill: 0 | 1): void => {
    out.push(`${fill} g`)
    out.push(`${x(xMm)} ${y(topMm + hMm)} ${num(wMm * PT_PER_MM)} ${num(hMm * PT_PER_MM)} re f`)
  }

  const text = (
    xMm: number,
    baselineMm: number,
    sizePt: number,
    value: string,
    bold = false
  ): void => {
    out.push('BT')
    out.push(`/${bold ? 'F2' : 'F1'} ${num(sizePt)} Tf`)
    out.push('0 g')
    out.push(`${x(xMm)} ${y(baselineMm)} Td`)
    out.push(`(${escapeText(ascii(value))}) Tj`)
    out.push('ET')
  }

  const textCentred = (centreMm: number, baselineMm: number, sizePt: number, value: string): void => {
    text(centreMm - estimateWidthPt(value, sizePt) / PT_PER_MM / 2, baselineMm, sizePt, value)
  }

  return { line, rect, text, textCentred }
}

function wrap(value: string, maxWidthMm: number, sizePt: number): string[] {
  const lines: string[] = []
  let current = ''
  for (const word of value.split(/\s+/)) {
    const next = current ? `${current} ${word}` : word
    if (estimateWidthPt(next, sizePt) / PT_PER_MM <= maxWidthMm) {
      current = next
    } else {
      if (current) lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines
}

/** Build the calibration sheet as PDF bytes, at exact page size, for printing or saving. */
export function buildCalibrationPdf(
  paper: PaperId,
  unit: UnitSystem,
  correction = 1
): Uint8Array<ArrayBuffer> {
  const size = PAPER_SIZES[paper]
  const { widthPt, heightPt } = pageSizePt(paper)
  const width = size.widthMm
  const height = size.heightMm

  const rulerLength = rulerLengthMm(unit, correction)
  const rulerLabel = formatLength(rulerLengthMm(unit, 1), unit)
  const fiducial = FIDUCIAL_SIZE_MM * correction
  const registration = REGISTRATION_SIZE_MM * correction
  const blockWidth = Math.max(rulerLength, TEXT_MEASURE_MM)

  // Page furniture: absolute page coordinates, y down from the top edge.
  const furniture: string[] = []
  const pageX: Axis = (mm) => num(mm * PT_PER_MM)
  const pageY: Axis = (mm) => num(heightPt - mm * PT_PER_MM)
  const F = pen(furniture, pageX, pageY)

  // The content block: a local top-left origin, y growing downward as negative PDF y. A `cm`
  // translate centres it on the page afterwards.
  const content: string[] = []
  const blockX: Axis = (mm) => num(mm * PT_PER_MM)
  const blockY: Axis = (mm) => num(-mm * PT_PER_MM)
  const C = pen(content, blockX, blockY)

  // Paper is white: fill the page first, so a viewer that composites transparency does not show a
  // black sheet with invisible ink. (A printer prints on white paper either way.)
  F.rect(0, 0, width, height, 1)

  // Registration crosses at known corners, so the same page can be re-registered by camera.
  const arm = registration / 2
  const corners = [
    [REGISTRATION_INSET_MM, REGISTRATION_INSET_MM],
    [width - REGISTRATION_INSET_MM, REGISTRATION_INSET_MM],
    [REGISTRATION_INSET_MM, height - REGISTRATION_INSET_MM],
    [width - REGISTRATION_INSET_MM, height - REGISTRATION_INSET_MM]
  ] as const
  for (const [cx, cy] of corners) {
    F.line(cx - arm, cy, cx + arm, cy, 0.3)
    F.line(cx, cy - arm, cx, cy + arm, 0.3)
  }

  let cursor = 0
  C.textCentred(blockWidth / 2, cursor + 5, 16, 'Calibration sheet')
  cursor += 10

  if (round(correction) !== 1) {
    C.textCentred(
      blockWidth / 2,
      cursor + 4,
      9,
      `Compensating for your printer: lengths drawn x${correction.toFixed(3)}`
    )
    cursor += 7
  }

  const lead =
    `Print at 100% - never "fit to page". Then measure the ruler below with a real ruler: ` +
    `it must read exactly ${rulerLabel}.`
  for (const line of wrap(lead, blockWidth, 11)) {
    C.textCentred(blockWidth / 2, cursor + 4, 11, line)
    cursor += 5.5
  }
  cursor += 8

  const rulerLeft = (blockWidth - rulerLength) / 2
  const rulerBaseline = cursor + 6
  C.line(rulerLeft, rulerBaseline, rulerLeft + rulerLength, rulerBaseline, 0.3)
  for (const tick of rulerTicks(unit, correction)) {
    const tickHeight = TICK_HEIGHT_MM[tick.tier]
    C.rect(rulerLeft + tick.xMm - 0.1, rulerBaseline - tickHeight, 0.2, tickHeight, 0)
    if (tick.label !== null) C.textCentred(rulerLeft + tick.xMm, rulerBaseline + 3.5, 7, tick.label)
  }
  cursor = rulerBaseline + 6

  C.textCentred(blockWidth / 2, cursor + 3, 8, `${rulerLabel} - verify with a physical ruler`)
  cursor += 5
  const hint =
    `Not exactly ${rulerLabel}? The printer is scaling the page. ` +
    `Set the paper size to ${size.name} and the scale to 100%.`
  for (const line of wrap(hint, blockWidth, 8)) {
    C.textCentred(blockWidth / 2, cursor + 3, 8, line)
    cursor += 3.6
  }
  cursor += 16

  const fiducialLeft = (blockWidth - fiducial) / 2
  C.rect(fiducialLeft, cursor, fiducial, fiducial, 0)
  const cell = fiducial / FIDUCIAL_VIEWBOX
  for (const markerCell of fiducialCells()) {
    C.rect(fiducialLeft + markerCell.x * cell, cursor + markerCell.y * cell, cell, cell, 1)
  }
  C.textCentred(
    blockWidth / 2,
    cursor + fiducial + 4,
    8,
    `ArUco marker - ${formatLength(FIDUCIAL_SIZE_MM, unit)}`
  )
  cursor += fiducial + 8

  F.textCentred(width / 2, height - REGISTRATION_INSET_MM - 2, 8, `patterncast - ${size.name}`)

  // Centre the block on the page. Content spans local y in [-blockHeight, 0]; shift so its centre
  // lands at the page centre.
  const translateX = (widthPt - blockWidth * PT_PER_MM) / 2
  const translateY = heightPt / 2 + (cursor * PT_PER_MM) / 2
  const stream =
    `${furniture.join('\n')}\n` +
    `q 1 0 0 1 ${num(translateX)} ${num(translateY)} cm\n` +
    `${content.join('\n')}\nQ\n`

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(widthPt)} ${num(heightPt)}] ` +
      '/Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
  ]

  // Everything above is ASCII, so a string index is also a byte offset — which the xref needs.
  const header = '%PDF-1.7\n'
  const chunks: string[] = [header]
  let cursorBytes = header.length
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(cursorBytes)
    const object = `${index + 1} 0 obj\n${body}\nendobj\n`
    chunks.push(object)
    cursorBytes += object.length
  })

  const xrefOffset = cursorBytes
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    xref += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  chunks.push(xref)
  chunks.push(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  )

  return new TextEncoder().encode(chunks.join(''))
}
