import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { extractOutline, optionalContentIds, type ExtractedPath, type Matrix, type OptionalContent } from './outline'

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

/**
 * The subset of pdf.js's OptionalContentConfig this module uses. Kept structural so the
 * client build does not depend on an internal types subpath.
 */
interface OptionalContentConfigLike {
  [Symbol.iterator](): IterableIterator<
    [string, { readonly name?: unknown; readonly visible?: unknown }]
  >
  getGroup(id: string): { readonly name?: unknown; readonly visible?: unknown } | null
  getOrder(): string[] | null
  isVisible(group: OptionalContent): boolean
  setVisibility(id: string, visible?: boolean): void
}

/** One optional-content layer found in a document, with its document name and current state. */
export interface PdfLayer {
  readonly id: string
  readonly name: string
  readonly visible: boolean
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

interface ReadPage {
  outline: PageOutline
  /** Optional-content group ids referenced by paths on this page, hidden ones included. */
  referencedLayers: string[]
}

async function readPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  scale: number,
  config: OptionalContentConfigLike | null
): Promise<ReadPage> {
  const page = await pdf.getPage(pageNumber)
  const viewport = page.getViewport({ scale })
  const base = page.getViewport({ scale: 1 })
  const operatorList = await page.getOperatorList()
  const allPaths = extractOutline(
    operatorList.fnArray,
    operatorList.argsArray,
    viewport.transform as unknown as Matrix,
    { pageWidthPx: viewport.width, pageHeightPx: viewport.height }
  )

  const referenced = new Set<string>()
  const paths: ExtractedPath[] = []
  for (const path of allPaths) {
    if (path.oc) {
      for (const id of optionalContentIds(path.oc)) referenced.add(id)
      if (config && !config.isVisible(path.oc)) continue
    }
    paths.push(path)
  }

  return {
    outline: {
      widthPx: viewport.width,
      heightPx: viewport.height,
      widthMm: base.width * MM_PER_PT,
      heightMm: base.height * MM_PER_PT,
      paths
    },
    referencedLayers: [...referenced]
  }
}

/** Extract one page's line-only paths, rendered at `scale` device pixels per PDF point. */
export async function outlinePage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  scale = 2
): Promise<PageOutline> {
  const { outline } = await readPage(pdf, pageNumber, scale, null)
  return outline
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
  /**
   * Per-layer visibility overrides by optional-content group id. Omitted layers keep the
   * document's own default state; passing `undefined` uses every default.
   */
  readonly layerVisibility?: Readonly<Record<string, boolean>>
  /** Called once with the optional-content layers referenced by the extracted pages. */
  readonly onLayers?: (layers: readonly PdfLayer[]) => void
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
    const config = (await pdf.getOptionalContentConfig()) as unknown as OptionalContentConfigLike
    const overrides = options.layerVisibility
    if (overrides) {
      for (const [id] of config) {
        if (!Object.prototype.hasOwnProperty.call(overrides, id)) continue
        config.setVisibility(id, Boolean(overrides[id]))
      }
    }

    const referenced = new Set<string>()
    for (let pageNumber = from; pageNumber <= to; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(4, Math.max(0.5, maxDimension / Math.max(base.width, base.height)))
      const read = await readPage(pdf, pageNumber, scale, config)
      for (const id of read.referencedLayers) referenced.add(id)
      pages.push(read.outline)
      options.onProgress?.(pages.length, total)
    }

    if (options.onLayers) {
      const order = config.getOrder() ?? []
      const ordered = [
        ...order.filter((id) => referenced.has(id)),
        ...[...referenced].filter((id) => !order.includes(id))
      ]
      options.onLayers(
        ordered.map((id) => {
          const group = config.getGroup(id)
          return {
            id,
            name: typeof group?.name === 'string' && group.name.length > 0 ? group.name : id,
            visible: group ? Boolean(group.visible) : true
          }
        })
      )
    }

    return pages
  } finally {
    await close().catch(() => undefined)
  }
}
