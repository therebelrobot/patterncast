import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractOutline, optionalContentIds, type Matrix } from '../client/outline'
import { buildLayeredPatternPdf, buildSamplePatternPdf } from '../scripts/sample-pdf'

/**
 * The integration test: a real PDF, through real pdf.js, into the extractor. It pins the one
 * thing unit tests cannot — that our reading of pdf.js's operator list still matches the
 * library's actual output.
 *
 * pdf.js's Node build is imported by a variable specifier so TypeScript does not try to
 * resolve the subpath's types, which the package does not ship for it.
 */

interface PdfPageLike {
  getViewport(options: { scale: number }): { transform: ArrayLike<number>; width: number; height: number }
  getOperatorList(): Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }>
}

interface OptionalContentGroupLike {
  readonly name?: string
  readonly visible?: boolean
}

interface OptionalContentConfigLike {
  [Symbol.iterator](): IterableIterator<[string, OptionalContentGroupLike]>
  isVisible(group: unknown): boolean
  setVisibility(id: string, visible?: boolean): void
}

interface PdfLike {
  getPage(pageNumber: number): Promise<PdfPageLike>
  getOptionalContentConfig(): Promise<OptionalContentConfigLike>
}

const pdfjsPath = 'pdfjs-dist/legacy/build/pdf.mjs'

test('a real PDF yields lines, an outlined fill, and no text', async (t) => {
  let getDocument: (source: unknown) => { promise: Promise<PdfLike> }
  try {
    const module = (await import(pdfjsPath)) as { getDocument: typeof getDocument }
    getDocument = module.getDocument
  } catch {
    t.skip('pdfjs-dist Node build is not importable in this environment')
    return
  }

  const pdf = await getDocument({ data: buildSamplePatternPdf(), isEvalSupported: false }).promise
  const page = await pdf.getPage(1)
  const viewport = page.getViewport({ scale: 1 })
  const operatorList = await page.getOperatorList()

  const paths = extractOutline(
    operatorList.fnArray,
    operatorList.argsArray,
    viewport.transform as unknown as Matrix,
    { pageWidthPx: viewport.width, pageHeightPx: viewport.height }
  )

  // Two strokes (the piece outline and the grainline) and one outlined fill (the square).
  // The text is a showText op, not a path, so it is not here — which is the point of line-only.
  assert.equal(paths.length, 3)
  assert.deepEqual(
    paths.map((path) => path.paint),
    ['stroke', 'stroke', 'fill']
  )

  const [outline, grainline, square] = paths
  assert.equal(outline?.commands.length, 5)
  assert.equal(outline?.commands.at(-1)?.op, 'Z')
  assert.equal(grainline?.commands.length, 2)
  assert.equal(square?.commands.length, 5)
  assert.equal(square?.commands.at(-1)?.op, 'Z')

  // The viewport flips Y: PDF y=400 becomes device y=792−400.
  assert.deepEqual(outline?.commands[0], { op: 'M', x: 72, y: 392 })
})

test('a layered PDF tags each path with its layer and starts from the document visibility', async (t) => {
  let getDocument: (source: unknown) => { promise: Promise<PdfLike> }
  try {
    const module = (await import(pdfjsPath)) as { getDocument: typeof getDocument }
    getDocument = module.getDocument
  } catch {
    t.skip('pdfjs-dist Node build is not importable in this environment')
    return
  }

  const pdf = await getDocument({ data: buildLayeredPatternPdf(), isEvalSupported: false }).promise
  const config = await pdf.getOptionalContentConfig()
  const groups = [...config]
  assert.deepEqual(
    groups.map(([, group]) => group.name),
    ['Size 40', 'Size 44']
  )
  assert.deepEqual(
    groups.map(([, group]) => group.visible),
    [true, false]
  )

  const page = await pdf.getPage(1)
  const viewport = page.getViewport({ scale: 1 })
  const operatorList = await page.getOperatorList()
  const paths = extractOutline(
    operatorList.fnArray,
    operatorList.argsArray,
    viewport.transform as unknown as Matrix,
    { pageWidthPx: viewport.width, pageHeightPx: viewport.height }
  )

  assert.equal(paths.length, 2)
  assert.deepEqual(
    paths.map((path) => (path.oc ? optionalContentIds(path.oc) : [])),
    [['6R'], ['7R']]
  )
  assert.equal(config.isVisible(paths[0]?.oc), true)
  assert.equal(config.isVisible(paths[1]?.oc), false)

  config.setVisibility('7R', true)
  assert.equal(config.isVisible(paths[1]?.oc), true)
  config.setVisibility('6R', false)
  assert.equal(config.isVisible(paths[0]?.oc), false)
})
