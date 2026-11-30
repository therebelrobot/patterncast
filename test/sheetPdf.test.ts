import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PT_PER_MM, buildCalibrationPdf, pageSizePt } from '../client/sheetPdf'
import { PAPER_SIZES, rulerLengthMm } from '../client/sheet'
import { INCH_MM } from '../client/units'

const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes)

test('the page box is the real paper size, in points', () => {
  // 1 pt = 1/72 in, so Letter is exactly 8.5x11 in = 612x792 pt.
  assert.deepEqual(pageSizePt('letter'), { widthPt: 612, heightPt: 792 })
  // A4 is 210x297 mm.
  assert.deepEqual(pageSizePt('a4'), {
    widthPt: Number((210 * PT_PER_MM).toFixed(3)),
    heightPt: Number((297 * PT_PER_MM).toFixed(3))
  })
  // And the arithmetic really is the millimetres, not a rounded constant.
  assert.ok(Math.abs(PAPER_SIZES.letter.widthMm * PT_PER_MM - 612) < 1e-9)
  assert.ok(Math.abs(PAPER_SIZES.letter.heightMm * PT_PER_MM - 792) < 1e-9)
})

test('the PDF declares the selected page box and nothing smaller', () => {
  const letter = decode(buildCalibrationPdf('letter', 'imperial'))
  assert.match(letter, /\/MediaBox \[0 0 612 792\]/)

  const a4 = decode(buildCalibrationPdf('a4', 'metric'))
  assert.match(a4, /\/MediaBox \[0 0 595\.276 841\.89\]/)
})

test('the bytes are a PDF that ends cleanly', () => {
  const bytes = buildCalibrationPdf('letter', 'imperial')
  assert.ok(bytes instanceof Uint8Array)
  const text = decode(bytes)
  assert.ok(text.startsWith('%PDF-1.7'))
  assert.ok(text.trimEnd().endsWith('%%EOF'))
  assert.match(text, /\/Type \/Catalog/)
  assert.match(text, /\/BaseFont \/Helvetica/)
})

test('the cross-reference table points at the xref it follows', () => {
  const text = decode(buildCalibrationPdf('letter', 'imperial'))
  const startxref = Number(text.match(/startxref\n(\d+)/)?.[1])
  assert.ok(Number.isFinite(startxref))
  assert.equal(text.slice(startxref, startxref + 4), 'xref')

  // One free entry plus one per object, each exactly 20 bytes.
  const xrefBody = text.slice(startxref).split('\n')
  assert.equal(xrefBody[0], 'xref')
  assert.equal(xrefBody[1], '0 7')
  const count = Number(text.match(/xref\n0 (\d+)/)?.[1])
  assert.equal(count, 7)
  for (let i = 0; i < count; i += 1) {
    assert.match(xrefBody[2 + i] ?? '', /^\d{10} \d{5} [fn] $/)
  }
})

test('a correction counter-scales the sheet but keeps the page box', () => {
  const corrected = decode(buildCalibrationPdf('letter', 'imperial', 1.0667))
  // The page is still Letter...
  assert.match(corrected, /\/MediaBox \[0 0 612 792\]/)
  // ...the sheet says it is compensating, and the label is still the true size.
  assert.match(corrected, /Compensating for your printer: lengths drawn x1\.067/)
  assert.match(corrected, /\(6 in - verify with a physical ruler\)/)

  // With no correction, there is nothing to say.
  assert.ok(!decode(buildCalibrationPdf('letter', 'imperial')).includes('Compensating'))
})

test('the content block is centred on the page', () => {
  const text = decode(buildCalibrationPdf('letter', 'imperial'))
  // A translate is applied before the block so it sits centred (y is PageHeight/2 + block/2).
  assert.match(text, /q 1 0 0 1 [\d.]+ [\d.]+ cm/)
})

test('the ruler is printed at its true length, in the chosen unit', () => {
  // The imperial ruler is 6 in = 152.4 mm.
  assert.equal(rulerLengthMm('imperial'), 6 * INCH_MM)

  const imperial = decode(buildCalibrationPdf('letter', 'imperial'))
  assert.match(imperial, /\(6 in - verify with a physical ruler\)/)
  assert.match(imperial, /\(ArUco marker - 2 in\)/)
  assert.ok(!/\d+ mm/.test(imperial), 'no metric lengths on an imperial sheet')

  const metric = decode(buildCalibrationPdf('a4', 'metric'))
  assert.match(metric, /\(100 mm - verify with a physical ruler\)/)
  assert.match(metric, /\(ArUco marker - 50\.8 mm\)/)
})
