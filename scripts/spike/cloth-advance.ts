import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import {
  applyHomography,
  homographyFromPoints,
  invertHomography,
  multiplyHomography,
  type Homography,
  type Point
} from '../../client/homography'
import {
  DEFAULT_PAPER,
  FIDUCIAL_ID,
  FIDUCIAL_SIZE_MM,
  FIDUCIAL_VIEWBOX,
  PAPER_SIZES,
  fiducialCells
} from '../../client/sheet'
import { fiducialSquare, warpCommands } from '../../client/overlay'
import { DEFAULT_UNITS, INCH_MM, formatLength } from '../../client/units'
import type { PathCommand } from '../../client/outline'

/**
 * Throwaway spike for moving the overlay with the cloth ([#42]).
 *
 * The fixed camera sees one marker and the table around it. The cloth is pulled a **measured**
 * distance and the overlay moves by that same distance in the sheet's millimetre plane, before
 * the marker-to-image homography and before the calibration nudge. The fixture is a synthetic
 * 390 × 844 camera frame with a mildly perspective marker, a fixed ruler, and a fabric panel
 * whose registration marks move with the cloth.
 *
 * Run: `node --import tsx scripts/spike/cloth-advance.ts`
 * With captures: `SHOTS_DIR=/tmp/shots node --import tsx scripts/spike/cloth-advance.ts`
 */

const VIEW = { width: 390, height: 844 }
const MARKER_MM = FIDUCIAL_SIZE_MM
const MM_PER_PX = Math.max(PAPER_SIZES[DEFAULT_PAPER].widthMm, PAPER_SIZES[DEFAULT_PAPER].heightMm) / 1600
const ADVANCE_MM: Point = { x: 0, y: 3 * INCH_MM }
const PIECE_WIDTH_MM = 115
const PIECE_HEIGHT_MM = 150

/** The marker's detected corners in image pixels, clockwise from its top-left. */
const DETECTED: readonly Point[] = [
  { x: 68, y: 62 },
  { x: 163, y: 56 },
  { x: 173, y: 152 },
  { x: 74, y: 158 }
]

/** The first-step candidate: one translation, in sheet millimetres, before the marker solve. */
export function clothAdvanceHomography(options: {
  readonly detected: readonly Point[]
  readonly markerMm: number
  readonly mmPerPx: number
  readonly advanceMm: Point
}): Homography {
  const marker = homographyFromPoints(fiducialSquare(options.markerMm), options.detected)
  if (!marker) throw new Error('the fixture marker is degenerate')
  const pagePxToMm: Homography = [
    options.mmPerPx,
    0,
    0,
    0,
    options.mmPerPx,
    0,
    0,
    0,
    1
  ]
  const clothFrame: Homography = [
    1,
    0,
    options.advanceMm.x,
    0,
    1,
    options.advanceMm.y,
    0,
    0,
    1
  ]
  return multiplyHomography(marker, multiplyHomography(clothFrame, pagePxToMm))
}

/** A pattern piece, drawn in pattern millimetres and converted to extraction page pixels. */
function patternCommands(): PathCommand[] {
  const width = PIECE_WIDTH_MM
  const height = PIECE_HEIGHT_MM
  const at = (x: number, y: number): { x: number; y: number } => ({
    x: x / MM_PER_PX,
    y: y / MM_PER_PX
  })
  const line = (x1: number, y1: number, x2: number, y2: number): PathCommand[] => [
    { op: 'M', ...at(x1, y1) },
    { op: 'L', ...at(x2, y2) }
  ]
  const curveStart = at(width, 50)
  const curveControl = at(width - 8, 110)
  const curveEnd = at(width, height)
  return [
    { op: 'M', ...at(0, 0) },
    { op: 'L', ...at(width, 0) },
    {
      op: 'C',
      x1: curveStart.x,
      y1: curveStart.y,
      x2: curveControl.x,
      y2: curveControl.y,
      x: curveEnd.x,
      y: curveEnd.y
    },
    { op: 'L', ...at(0, height) },
    { op: 'Z' },
    ...line(width / 2, 24, width / 2, height - 24),
    { op: 'M', ...at(width / 2 - 6, 0) },
    { op: 'L', ...at(width / 2, 9) },
    { op: 'L', ...at(width / 2 + 6, 0) },
    ...line(0, height * 0.45, width, height * 0.45)
  ]
}

function pathData(commands: readonly PathCommand[]): string {
  return commands
    .map((command) => {
      switch (command.op) {
        case 'M':
          return `M ${command.x.toFixed(2)} ${command.y.toFixed(2)}`
        case 'L':
          return `L ${command.x.toFixed(2)} ${command.y.toFixed(2)}`
        case 'C':
          return `C ${command.x1.toFixed(2)} ${command.y1.toFixed(2)} ${command.x2.toFixed(2)} ${command.y2.toFixed(2)} ${command.x.toFixed(2)} ${command.y.toFixed(2)}`
        case 'Q':
          return `Q ${command.x1.toFixed(2)} ${command.y1.toFixed(2)} ${command.x.toFixed(2)} ${command.y.toFixed(2)}`
        case 'Z':
          return 'Z'
      }
    })
    .join(' ')
}

function svgFrame(advanceMm: Point): string {
  const markerToImage = homographyFromPoints(fiducialSquare(MARKER_MM), DETECTED)
  if (!markerToImage) throw new Error('the fixture marker is degenerate')
  const inImage = (sheetMm: Point): Point => applyHomography(markerToImage, sheetMm)
  const pathOf = (points: readonly Point[]): string =>
    points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')

  const fabricMm = (x: number, y: number): Point => ({ x, y: y + advanceMm.y })
  const fabric = [
    fabricMm(0, 0),
    fabricMm(PIECE_WIDTH_MM, 0),
    fabricMm(PIECE_WIDTH_MM, PIECE_HEIGHT_MM),
    fabricMm(0, PIECE_HEIGHT_MM)
  ].map(inImage)

  const overlay = warpCommands(
    patternCommands(),
    clothAdvanceHomography({
      detected: DETECTED,
      markerMm: MARKER_MM,
      mmPerPx: MM_PER_PX,
      advanceMm
    })
  )

  const cells = fiducialCells(FIDUCIAL_ID)
  const cellMm = MARKER_MM / FIDUCIAL_VIEWBOX
  const markerCorners = fiducialSquare(MARKER_MM).map(inImage)
  const markerPoly = pathOf(markerCorners)
  const markerCell = (cell: { x: number; y: number }): string => {
    const tl = inImage({ x: cell.x * cellMm, y: cell.y * cellMm })
    const tr = inImage({ x: (cell.x + 1) * cellMm, y: cell.y * cellMm })
    const br = inImage({ x: (cell.x + 1) * cellMm, y: (cell.y + 1) * cellMm })
    const bl = inImage({ x: cell.x * cellMm, y: (cell.y + 1) * cellMm })
    return `<polygon points="${pathOf([tl, tr, br, bl])}" fill="#ffffff"/>`
  }

  const rulerTicks: string[] = []
  for (let mm = 0; mm <= 200; mm += 10) {
    const length = mm % 50 === 0 ? 6 : 3
    const a = inImage({ x: -10, y: mm })
    const b = inImage({ x: -10 - length, y: mm })
    rulerTicks.push(
      `<line x1="${a.x.toFixed(2)}" y1="${a.y.toFixed(2)}" x2="${b.x.toFixed(2)}" y2="${b.y.toFixed(2)}" stroke="#4c5b61" stroke-width="1"/>`
    )
    if (mm % 50 === 0) {
      const label = inImage({ x: -18, y: mm })
      rulerTicks.push(
        `<text x="${label.x.toFixed(2)}" y="${(label.y + 3).toFixed(2)}" text-anchor="end" font-size="9" fill="#4c5b61">${mm}</text>`
      )
    }
  }
  const rulerAxis = inImage({ x: -10, y: 0 })
  const rulerEnd = inImage({ x: -10, y: 200 })

  const cross = (sheetMm: Point, colour: string, size = 5): string => {
    const p = inImage(sheetMm)
    return `<g stroke="${colour}" stroke-width="1.4">
      <line x1="${(p.x - size).toFixed(2)}" y1="${p.y.toFixed(2)}" x2="${(p.x + size).toFixed(2)}" y2="${p.y.toFixed(2)}"/>
      <line x1="${p.x.toFixed(2)}" y1="${(p.y - size).toFixed(2)}" x2="${p.x.toFixed(2)}" y2="${(p.y + size).toFixed(2)}"/>
    </g>`
  }

  const originBefore = inImage({ x: 0, y: 0 })
  const originAfter = inImage({ x: 0, y: advanceMm.y })
  const advanceStart = inImage({ x: -5, y: 0 })
  const advanceEnd = inImage({ x: -5, y: advanceMm.y })
  const advanceMid = inImage({ x: -5, y: advanceMm.y / 2 })
  const arrow =
    advanceMm.y === 0
      ? `<circle cx="${advanceStart.x.toFixed(2)}" cy="${advanceStart.y.toFixed(2)}" r="2.5" fill="#0f766e"/>`
      : `<g stroke="#0f766e" stroke-width="1.5" fill="none">
          <line x1="${advanceStart.x.toFixed(2)}" y1="${advanceStart.y.toFixed(2)}" x2="${advanceEnd.x.toFixed(2)}" y2="${advanceEnd.y.toFixed(2)}" stroke-dasharray="4 3"/>
          <path d="M ${(advanceEnd.x - 3.5).toFixed(2)} ${(advanceEnd.y - 4).toFixed(2)} L ${advanceEnd.x.toFixed(2)} ${advanceEnd.y.toFixed(2)} L ${(advanceEnd.x + 3.5).toFixed(2)} ${(advanceEnd.y - 4).toFixed(2)}"/>
        </g>
        <rect x="${(advanceMid.x - 32).toFixed(2)}" y="${(advanceMid.y - 9).toFixed(2)}" width="26" height="17" rx="3" fill="#ffffff" opacity="0.92"/>
        <text x="${(advanceMid.x - 19).toFixed(2)}" y="${(advanceMid.y + 2.5).toFixed(2)}" text-anchor="middle" font-size="9" font-weight="600" fill="#0f766e">${formatLength(advanceMm.y)}</text>`

  const heading = advanceMm.y === 0 ? 'BEFORE — no cloth advance' : `AFTER — cloth pulled ${formatLength(advanceMm.y)}`
  const stateLine =
    advanceMm.y === 0
      ? 'Overlay origin: sheet (0.0, 0.0) mm'
      : `Overlay origin moved: ${formatLength(advanceMm.y)} down the sheet`

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; width: ${VIEW.width}px; height: ${VIEW.height}px; overflow: hidden; background: #e7e2d8; font-family: ui-sans-serif, system-ui, sans-serif; }
  svg { display: block; }
</style>
</head>
<body>
<svg xmlns="http://www.w3.org/2000/svg" width="${VIEW.width}" height="${VIEW.height}" viewBox="0 0 ${VIEW.width} ${VIEW.height}" role="img" aria-label="${heading}">
  <rect width="${VIEW.width}" height="${VIEW.height}" fill="#e7e2d8"/>
  <text x="16" y="26" font-size="12" font-weight="700" fill="#1f2933">Cloth advance spike (#42) · fixed camera</text>
  <text x="16" y="42" font-size="10" fill="#52606d">${heading}</text>
  <g>
    <line x1="${rulerAxis.x.toFixed(2)}" y1="${rulerAxis.y.toFixed(2)}" x2="${rulerEnd.x.toFixed(2)}" y2="${rulerEnd.y.toFixed(2)}" stroke="#4c5b61" stroke-width="1"/>
    ${rulerTicks.join('\n    ')}
  </g>
  <text x="${(inImage({ x: -10, y: 0 }).x - 2).toFixed(2)}" y="${(inImage({ x: -10, y: 0 }).y - 12).toFixed(2)}" text-anchor="middle" font-size="8" fill="#4c5b61">mm</text>
  <polygon points="${pathOf(fabric)}" fill="#f6f0e4" stroke="#b7a98d" stroke-width="1"/>
  <polygon points="${pathOf([fabric[0]!, fabric[1]!])}" fill="none" stroke="#6b5d45" stroke-width="2.5"/>
  <text x="${(fabric[0]!.x + 8).toFixed(2)}" y="${(fabric[0]!.y + 16).toFixed(2)}" font-size="9" fill="#6b5d45">fabric · ${advanceMm.y === 0 ? 'start' : `pulled ${formatLength(advanceMm.y)}`}</text>
  ${cross(fabricMm(PIECE_WIDTH_MM / 2, 0), '#6b5d45')}
  ${cross(fabricMm(PIECE_WIDTH_MM / 2, PIECE_HEIGHT_MM), '#6b5d45')}
  ${cross(fabricMm(PIECE_WIDTH_MM, PIECE_HEIGHT_MM), '#6b5d45')}
  <polygon points="${markerPoly}" fill="#111827"/>
  ${cells.map(markerCell).join('\n  ')}
  <text x="${markerCorners[0]?.x.toFixed(2)}" y="${((markerCorners[0]?.y ?? 0) - 8).toFixed(2)}" font-size="9" font-weight="600" fill="#1f2933">marker · fixed</text>
  <path d="${pathData(overlay)}" fill="none" stroke="#be185d" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>
  ${arrow}
  <g>
    <rect x="16" y="726" width="358" height="86" rx="10" fill="#ffffff" stroke="#cbd2d9"/>
    <text x="28" y="748" font-size="11" font-weight="700" fill="#1f2933">${stateLine}</text>
    <text x="28" y="766" font-size="10" fill="#52606d">Pattern origin in image: (${originBefore.x.toFixed(1)}, ${originBefore.y.toFixed(1)}) px → (${originAfter.x.toFixed(1)}, ${originAfter.y.toFixed(1)}) px</text>
    <text x="28" y="782" font-size="10" fill="#52606d">Measured in the sheet plane: ${formatLength(advanceMm.y)} = ${advanceMm.y.toFixed(1)} mm</text>
    <text x="28" y="798" font-size="10" fill="#52606d">Units: ${DEFAULT_UNITS === 'imperial' ? 'Inches' : 'Metric'} (default) · session only</text>
  </g>
</svg>
</body>
</html>`
}

async function main(): Promise<void> {
  const before = { x: 0, y: 0 }
  const after = ADVANCE_MM
  const markerToImage = homographyFromPoints(fiducialSquare(MARKER_MM), DETECTED)
  const imageToMarker = invertHomography(markerToImage!)
  if (!markerToImage || !imageToMarker) throw new Error('the fixture marker is degenerate')

  const probe = (mmPerPx: number, advance: Point, pointMm: Point): { sheet: Point; image: Point } => {
    const h = clothAdvanceHomography({
      detected: DETECTED,
      markerMm: MARKER_MM,
      mmPerPx,
      advanceMm: advance
    })
    const image = applyHomography(h, { x: pointMm.x / mmPerPx, y: pointMm.y / mmPerPx })
    return { sheet: applyHomography(imageToMarker, image), image }
  }

  const probes: readonly { name: string; mm: Point }[] = [
    { name: 'pattern origin', mm: { x: 0, y: 0 } },
    { name: 'top-centre notch', mm: { x: PIECE_WIDTH_MM / 2, y: 0 } },
    { name: 'bottom-right corner', mm: { x: PIECE_WIDTH_MM, y: PIECE_HEIGHT_MM } }
  ]

  console.log('Cloth advance spike (#42)')
  console.log(`viewport ${VIEW.width}x${VIEW.height}; marker ${MARKER_MM} mm; mmPerPx ${MM_PER_PX.toFixed(6)}`)
  console.log(`advance: ${formatLength(after.y)} = ${after.y.toFixed(3)} mm`)
  console.log('sheet-plane displacement and image-pixel consequence:')
  for (const entry of probes) {
    const from = probe(MM_PER_PX, before, entry.mm)
    const to = probe(MM_PER_PX, after, entry.mm)
    const ds = { x: to.sheet.x - from.sheet.x, y: to.sheet.y - from.sheet.y }
    const di = { x: to.image.x - from.image.x, y: to.image.y - from.image.y }
    const error = Math.hypot(ds.x - after.x, ds.y - after.y)
    if (error > 1e-6) throw new Error(`${entry.name}: advance error ${error}`)
    console.log(
      `  ${entry.name.padEnd(20)} sheet Δ (${ds.x.toFixed(3)}, ${ds.y.toFixed(3)}) mm · image Δ (${di.x.toFixed(2)}, ${di.y.toFixed(2)}) px · error ${error.toExponential(2)} mm`
    )
  }

  const shotsDir = process.env.SHOTS_DIR
  if (!shotsDir) return
  await mkdir(shotsDir, { recursive: true })
  await writeFile(join(shotsDir, 'cloth-advance-before.html'), svgFrame(before))
  await writeFile(join(shotsDir, 'cloth-advance-after.html'), svgFrame(after))
  const browser = await chromium.launch({ args: ['--disable-gpu'] })
  try {
    const page = await browser.newPage({
      viewport: { width: VIEW.width, height: VIEW.height },
      deviceScaleFactor: 1
    })
    for (const [name, advance] of [
      ['cloth-advance-before-390x844', before],
      ['cloth-advance-after-390x844', after]
    ] as const) {
      await page.setContent(svgFrame(advance))
      await page.screenshot({ path: join(shotsDir, `${name}.png`) })
    }
  } finally {
    await browser.close()
  }
  console.log(`captures written to ${shotsDir}`)
}

await main()
