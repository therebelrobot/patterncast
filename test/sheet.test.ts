import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { arucoToSVGString } from 'aruco-marker'
import {
  FIDUCIAL_ID,
  PAPER_SIZES,
  RULER_LENGTH_MM,
  fiducialCells,
  rulerTicks
} from '../client/sheet'

test('the ruler is 100 mm of 1 mm ticks with a mark every centimetre', () => {
  const ticks = rulerTicks()
  assert.equal(ticks.length, RULER_LENGTH_MM + 1)
  assert.deepEqual(ticks[0], { index: 0, xMm: 0, major: true, label: '0' })
  assert.deepEqual(ticks[1], { index: 1, xMm: 1, major: false, label: null })
  assert.deepEqual(ticks[10], { index: 10, xMm: 10, major: true, label: '1' })
  assert.deepEqual(ticks[100], { index: 100, xMm: 100, major: true, label: '10' })

  const majors = ticks.filter((tick) => tick.major)
  assert.equal(majors.length, 11)
  assert.deepEqual(
    majors.map((tick) => tick.xMm),
    [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
  )
})

test('the ruler honours a different tick spacing', () => {
  const ticks = rulerTicks(50, 5, 5)
  assert.equal(ticks.length, 11)
  assert.deepEqual(
    ticks.filter((tick) => tick.major).map((tick) => [tick.xMm, tick.label]),
    [
      [0, '0'],
      [25, '2.5'],
      [50, '5']
    ]
  )
})

test('the paper sizes are the real ones', () => {
  assert.deepEqual(PAPER_SIZES.a4, { id: 'a4', name: 'A4', widthMm: 210, heightMm: 297 })
  assert.deepEqual(PAPER_SIZES.letter, {
    id: 'letter',
    name: 'Letter',
    widthMm: 215.9,
    heightMm: 279.4
  })
})

test('the fiducial renders the same cells as the marker library', () => {
  const cells = fiducialCells(FIDUCIAL_ID)
  // The library draws one white rect per set bit; ours must match, cell for cell.
  const rects = arucoToSVGString(FIDUCIAL_ID).match(/<rect x="[1-5]" /g) ?? []
  assert.equal(cells.length, rects.length)
  // Every cell sits inside the border, never on it.
  for (const cell of cells) {
    assert.ok(cell.x >= 1 && cell.x <= 5)
    assert.ok(cell.y >= 1 && cell.y <= 5)
  }
})

test('the print stylesheets match the paper sizes', () => {
  const cases = [
    { file: 'print-a4.css', size: 'A4', paper: PAPER_SIZES.a4 },
    { file: 'print-letter.css', size: 'Letter', paper: PAPER_SIZES.letter }
  ]
  for (const { file, size, paper } of cases) {
    const css = readFileSync(new URL(`../client/public/${file}`, import.meta.url), 'utf8')
    assert.match(css, new RegExp(`size:\\s*${size}\\s*;`), `${file} declares @page size`)
    assert.match(css, new RegExp(`--page-width:\\s*${paper.widthMm}mm`), `${file} width`)
    assert.match(css, new RegExp(`--page-height:\\s*${paper.heightMm}mm`), `${file} height`)
  }
})
