import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractOutline, type Matrix } from '../client/outline'
import { buildSamplePatternPdf } from '../scripts/sample-pdf'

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

interface PdfLike {
  getPage(pageNumber: number): Promise<PdfPageLike>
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
