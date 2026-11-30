import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { extractOutline, PDF_OPS, type Matrix } from '../client/outline'
import { buildSamplePatternPdf } from './sample-pdf'

/**
 * Dev check: run the real extractor over a real PDF's operator list, in Node, with no browser.
 * Prints what was kept so a human can see the lines survived and the fill became an outline.
 */
const data = buildSamplePatternPdf()
const pdf = await getDocument({ data, isEvalSupported: false }).promise
const page = await pdf.getPage(1)
const viewport = page.getViewport({ scale: 1 })
const opList = await page.getOperatorList()

const counts = new Map<number, number>()
for (const op of opList.fnArray) counts.set(op, (counts.get(op) ?? 0) + 1)

const paths = extractOutline(
  opList.fnArray,
  opList.argsArray,
  viewport.transform as unknown as Matrix,
  { pageWidthPx: viewport.width, pageHeightPx: viewport.height }
)

const named = Object.fromEntries([...counts].map(([op, n]) => [nameOf(op), n]))
console.log('operator counts:', named)
console.log('paths kept:', paths.length)
for (const path of paths) {
  const first = path.commands[0]
  const last = path.commands[path.commands.length - 1]
  console.log(`  ${path.paint}: ${path.commands.length} commands`, JSON.stringify(first), '...', JSON.stringify(last))
}

function nameOf(op: number): string {
  const entry = Object.entries(PDF_OPS).find(([, value]) => value === op)
  return entry ? entry[0] : `op:${op}`
}
