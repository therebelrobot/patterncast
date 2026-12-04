import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { extractOutline, type ExtractedPath, type Matrix } from './outline'

/**
 * pdf.js lives behind a dynamic import: it is only needed once a PDF is opened, and the
 * worker is only fetched then. The document is read in the browser, so no pattern leaves the
 * device.
 *
 * **The legacy build, deliberately.** The modern build calls `Map.prototype.getOrInsertComputed`
 * unguarded — a proposal no shipping engine has (not Node 24, not WebKit) — so opening a PDF
 * throws `getOrInsertComputed is not a function` on the phone. The legacy build bundles the
 * polyfills for exactly this; see `docs/dependencies.md`.
 */

let pdfjsPromise: Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> | null = null

async function loadPdfjs(): Promise<typeof import('pdfjs-dist/legacy/build/pdf.mjs')> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((module) => {
      module.GlobalWorkerOptions.workerSrc = workerUrl
      return module
    })
  }
  return pdfjsPromise
}

export interface OpenedPdf {
  pdf: PDFDocumentProxy
  close: () => Promise<void>
}

/** Open a PDF from bytes. Caller closes it. */
export async function openPdf(data: ArrayBuffer): Promise<OpenedPdf> {
  const pdfjs = await loadPdfjs()
  const task = pdfjs.getDocument({
    data,
    useSystemFonts: true,
    // The build copies these next to the app (scripts/copy-pdfjs-assets.mjs).
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/'
  })
  const pdf = await task.promise
  return { pdf, close: () => task.destroy() }
}

export interface PageOutline {
  widthPx: number
  heightPx: number
  /** The page's real size, so the overlay can map a pattern at true scale. */
  widthMm: number
  heightMm: number
  paths: ExtractedPath[]
}

/** PDF user space is 1/72 in. */
const MM_PER_PT = 25.4 / 72

/** Extract one page's line-only paths, rendered at `scale` device pixels per PDF point. */
export async function outlinePage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  scale = 2
): Promise<PageOutline> {
  const page = await pdf.getPage(pageNumber)
  const viewport = page.getViewport({ scale })
  const base = page.getViewport({ scale: 1 })
  const operatorList = await page.getOperatorList()
  const paths = extractOutline(
    operatorList.fnArray,
    operatorList.argsArray,
    viewport.transform as unknown as Matrix,
    { pageWidthPx: viewport.width, pageHeightPx: viewport.height }
  )
  return {
    widthPx: viewport.width,
    heightPx: viewport.height,
    widthMm: base.width * MM_PER_PT,
    heightMm: base.height * MM_PER_PT,
    paths
  }
}

/** A run of PDF pages, 1-based and inclusive, as a person types it on the Pattern screen. */
export interface PageRange {
  readonly from: number
  readonly to: number
}

export interface OutlineOptions {
  /** Longest side of the rendered page, in device pixels. */
  readonly maxDimension?: number
  /** Called after each page lands, so a phone shows something moving instead of a frozen screen. */
  readonly onProgress?: (done: number, total: number) => void
}

/** How many pages a PDF has, without extracting any. */
export async function countPages(data: ArrayBuffer): Promise<number> {
  const { pdf, close } = await openPdf(data)
  try {
    return pdf.numPages
  } finally {
    await close().catch(() => undefined)
  }
}

/**
 * Open bytes and extract a range of pages, closing the document afterwards.
 *
 * Pages come back in reading order, each in its own page space; placing them on a grid is
 * `client/assemble.ts`. A range outside the document is clamped rather than refused, because the
 * range comes from a form and a number past the end is a typo, not an attack.
 */
export async function outlinePages(
  data: ArrayBuffer,
  range: PageRange,
  options: OutlineOptions = {}
): Promise<PageOutline[]> {
  const maxDimension = options.maxDimension ?? 1600
  const { pdf, close } = await openPdf(data)
  try {
    const from = Math.max(1, Math.min(Math.floor(range.from), pdf.numPages))
    const to = Math.max(from, Math.min(Math.floor(range.to), pdf.numPages))
    const total = to - from + 1
    const pages: PageOutline[] = []

    for (let pageNumber = from; pageNumber <= to; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(4, Math.max(0.5, maxDimension / Math.max(base.width, base.height)))
      pages.push(await outlinePage(pdf, pageNumber, scale))
      options.onProgress?.(pages.length, total)
    }

    return pages
  } finally {
    await close().catch(() => undefined)
  }
}
