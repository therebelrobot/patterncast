import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { extractOutline, type ExtractedPath, type PathCommand } from '../../client/outline'
import { warpPaths } from '../../client/overlay'
import type { Homography } from '../../client/homography'
import { buildTiledPatternPdf, COLUMNS, PAGE_H, STEP_X, STEP_Y } from './tiled-pattern'

/**
 * What a tiled pattern costs, measured rather than guessed.
 *
 * The v1 plan's warning is specific: *"a six-page A4 pattern is a lot of vector geometry to hold in
 * memory"* ([#50](https://github.com/therebelrobot/patterncast/issues/50)). This script answers it
 * with numbers from the generated 2 × 2 A4 fixture: how long each page takes to extract, how much
 * geometry four pages come to, and what one overlay frame costs when every frame warps and strokes
 * all of it — the geometry in Node, the canvas in Chromium at a phone viewport.
 *
 * Run: `node --import tsx scripts/spike/report.ts`
 */

/** The scale the app extracts at: longest side of an A4 page is 1600 device pixels. */
const MAX_DIMENSION = 1600

/** The counts an assembled pattern might hold: today's page, a 2-page, and the full 2 × 2. */
const COUNTS = [1, 2, 4]

interface PageMeasurement {
  readonly page: number
  readonly ms: number
  readonly paths: number
  readonly commands: number
  readonly bytes: number
}

function countCommands(paths: readonly ExtractedPath[]): number {
  return paths.reduce((total, path) => total + path.commands.length, 0)
}

function ms(started: bigint): number {
  return Number(process.hrtime.bigint() - started) / 1e6
}

async function extract(data: Uint8Array): Promise<{
  measurements: PageMeasurement[]
  pages: ExtractedPath[][]
  scale: number
}> {
  const task = getDocument({ data, useSystemFonts: true })
  const pdf = await task.promise
  const measurements: PageMeasurement[] = []
  const pages: ExtractedPath[][] = []
  let scale = 1

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const started = process.hrtime.bigint()
    const page = await pdf.getPage(pageNumber)
    const base = page.getViewport({ scale: 1 })
    scale = Math.min(4, Math.max(0.5, MAX_DIMENSION / Math.max(base.width, base.height)))
    const viewport = page.getViewport({ scale })
    const operatorList = await page.getOperatorList()
    const paths = extractOutline(
      operatorList.fnArray,
      operatorList.argsArray,
      viewport.transform as unknown as readonly [number, number, number, number, number, number],
      { pageWidthPx: viewport.width, pageHeightPx: viewport.height }
    )
    measurements.push({
      page: pageNumber,
      ms: ms(started),
      paths: paths.length,
      commands: countCommands(paths),
      bytes: JSON.stringify(paths).length
    })
    pages.push(paths)
    page.cleanup()
  }

  await task.destroy()
  return { measurements, pages, scale }
}

/**
 * The per-frame geometry: the overlay warps every path through the homography each frame, then
 * strokes the result. This is the cost that multiplies with page count.
 */
function warpCost(pageSets: readonly (readonly ExtractedPath[])[], iterations = 200): number {
  const homography: Homography = [1.9, 0, 12, 0, 1.9, -8, 0.00002, 0.00001, 1]
  let warped = 0
  // One warm pass: the first call pays JIT compilation, and that is not what a frame costs.
  for (const paths of pageSets) warped += warpPaths(paths, homography).length
  const started = process.hrtime.bigint()
  for (let i = 0; i < iterations; i += 1) {
    for (const paths of pageSets) warped += warpPaths(paths, homography).length
  }
  const elapsed = ms(started)
  // Read so the work cannot be optimised away.
  if (warped === 0) throw new Error('no paths warped')
  return elapsed / iterations
}

/** The canvas half of a frame, in Chromium, drawn exactly as the overlay draws it. */
async function canvasCosts(
  variants: readonly (readonly ExtractedPath[])[][]
): Promise<number[] | null> {
  let chromium: typeof import('@playwright/test').chromium
  try {
    ;({ chromium } = await import('@playwright/test'))
  } catch {
    return null
  }

  // The page-side code is a string on purpose: the TypeScript transform wraps inner functions in a
  // `__name` helper that does not exist in the page, and `page.evaluate` ships a function's source.
  const source = (setsJson: string): string => `(() => {
    const sets = ${setsJson}
    const canvas = document.createElement('canvas')
    canvas.width = 1170
    canvas.height = 2532
    document.body.append(canvas)
    const context = canvas.getContext('2d')
    if (!context) return null
    const draw = (pages) => {
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.strokeStyle = '#ff2d55'
      context.lineWidth = 2
      context.lineJoin = 'round'
      context.lineCap = 'round'
      for (const paths of pages) {
        for (const path of paths) {
          context.beginPath()
          for (const command of path.commands) {
            if (command.op === 'M') context.moveTo(command.x, command.y)
            else if (command.op === 'L') context.lineTo(command.x, command.y)
            else if (command.op === 'C') context.bezierCurveTo(command.x1, command.y1, command.x2, command.y2, command.x, command.y)
            else if (command.op === 'Q') context.quadraticCurveTo(command.x1, command.y1, command.x, command.y)
            else context.closePath()
          }
          context.stroke()
        }
      }
    }
    return sets.map((pages) => {
      draw(pages)
      const started = performance.now()
      for (let i = 0; i < 60; i += 1) draw(pages)
      // Force the queued raster work to finish before taking the time.
      context.getImageData(0, 0, 1, 1)
      return (performance.now() - started) / 60
    })
  })()`

  const browser = await chromium.launch({ args: ['--disable-gpu'] })
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3
    })
    return (await page.evaluate(source(JSON.stringify(variants)))) as number[] | null
  } finally {
    await browser.close()
  }
}

/** One extracted page, moved back to the sheet's own top-down coordinates. */
function toGlobal(
  paths: readonly ExtractedPath[],
  index: number,
  scale: number
): PathCommand[][] {
  const column = index % COLUMNS
  const row = Math.floor(index / COLUMNS)
  const at = (x: number, y: number): readonly [number, number] => [
    x / scale + column * STEP_X,
    y / scale + row * STEP_Y
  ]

  return paths.map((path) =>
    path.commands.map((command) => {
      switch (command.op) {
        case 'M':
        case 'L': {
          const [x, y] = at(command.x, command.y)
          return { op: command.op, x, y }
        }
        case 'C':
        case 'Q': {
          const [x1, y1] = at(command.x1, command.y1)
          const [x, y] = at(command.x, command.y)
          return { ...command, x1, y1, x, y }
        }
        case 'Z':
          return command
      }
    })
  )
}

/**
 * Proof that a grid transform puts the pages back together: the assembled bounds must be the piece
 * the fixture drew, not four page-sized copies of it.
 */
function reconstruct(pages: readonly ExtractedPath[][], scale: number): {
  minX: number
  minY: number
  maxX: number
  maxY: number
  segments: number
  repeated: number
} {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let segments = 0
  const seen = new Map<string, number>()

  const note = (x1: number, y1: number, x2: number, y2: number): void => {
    segments += 1
    for (const [x, y] of [[x1, y1], [x2, y2]] as const) {
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
    // A segment that arrives twice is one the overlap draws on both pages.
    const key = [x1, y1, x2, y2].map((value) => Math.round(value * 10) / 10).join(',')
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }

  pages.forEach((page, index) => {
    for (const commands of toGlobal(page, index, scale)) {
      let x = 0
      let y = 0
      for (const command of commands) {
        if (command.op === 'M' || command.op === 'L') {
          note(x, y, command.x, command.y)
          x = command.x
          y = command.y
        } else if (command.op === 'C' || command.op === 'Q') {
          note(x, y, command.x, command.y)
          x = command.x
          y = command.y
        }
      }
    }
  })

  return {
    minX,
    minY,
    maxX,
    maxY,
    segments,
    repeated: [...seen.values()].reduce((total, count) => total + (count > 1 ? 1 : 0), 0)
  }
}

const sliced = await extract(buildTiledPatternPdf('sliced'))
const { measurements, pages, scale } = sliced
const totalPaths = measurements.reduce((sum, page) => sum + page.paths, 0)
const totalCommands = measurements.reduce((sum, page) => sum + page.commands, 0)
const totalBytes = measurements.reduce((sum, page) => sum + page.bytes, 0)

console.log('sliced pages (each page emits only what crosses it)')
console.log('page  extract ms  paths  commands  model KiB')
for (const page of measurements) {
  console.log(
    `${String(page.page).padStart(4)}  ${page.ms.toFixed(1).padStart(10)}  ${String(page.paths).padStart(5)}  ${String(page.commands).padStart(8)}  ${(page.bytes / 1024).toFixed(1).padStart(9)}`
  )
}
console.log(
  `total ${measurements.length} pages: ${totalPaths} paths, ${totalCommands} commands, ${(totalBytes / 1024).toFixed(1)} KiB of path model`
)

// The other way producers tile: the whole sheet on every page, behind a rectangle clip.
const clipped = await extract(buildTiledPatternPdf('clipped'))
const clippedPaths = clipped.measurements.reduce((sum, page) => sum + page.paths, 0)
console.log(
  `clipped pages (the whole sheet per page): ${clippedPaths} paths across ${clipped.measurements.length} pages, ` +
    `${(clippedPaths / totalPaths).toFixed(1)}× the sliced geometry`
)
console.log(
  '  extraction does not read clip paths, so every page of a clip-style export hands back the whole sheet'
)

const assembled = reconstruct(pages, scale)
const clippedAssembly = reconstruct(clipped.pages, clipped.scale)
const mm = (points: number): number => (points * 25.4) / 72
console.log(
  `reassembled bounds, sliced: x ${assembled.minX.toFixed(1)}–${assembled.maxX.toFixed(1)}, y ${assembled.minY.toFixed(1)}–${assembled.maxY.toFixed(1)} pt ` +
    `(${mm(assembled.maxX - assembled.minX).toFixed(0)} × ${mm(assembled.maxY - assembled.minY).toFixed(0)} mm), ` +
    `${assembled.segments} segments, ${assembled.repeated} of them repeated in an overlap`
)
console.log(
  `reassembled bounds, clipped: ${clippedAssembly.segments} segments, ` +
    `${clippedAssembly.repeated} repeated — the same drawing stacked four times, not one sheet`
)

const variants = COUNTS.map((count) => pages.slice(0, count))
const canvases = await canvasCosts(variants)

console.log('one overlay frame, 60 frames averaged:')
COUNTS.forEach((count, index) => {
  const set = variants[index] ?? []
  const commands = set.reduce((sum, page) => sum + countCommands(page), 0)
  const canvas = canvases?.[index]
  console.log(
    `  ${count} page${count === 1 ? ' ' : 's'} (${String(commands).padStart(5)} commands): warp ${warpCost(set).toFixed(2)} ms, canvas ${canvas === undefined ? 'not measured' : `${canvas.toFixed(2)} ms`}`
  )
})
