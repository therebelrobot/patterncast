import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { arucoToSVGString } from 'aruco-marker'
import {
  DEFAULT_PAPER,
  FIDUCIAL_ID,
  FIDUCIAL_SIZE_MM,
  MAX_CORRECTION,
  MIN_CORRECTION,
  PAPER_IDS,
  PAPER_SIZES,
  clampCorrection,
  fiducialCells,
  printableWidthMm,
  rulerLengthMm,
  rulerTicks
} from '../client/sheet'
import { DEFAULT_UNITS, INCH_MM, UNIT_SYSTEMS, formatLength } from '../client/units'

test('the ruler is imperial by default: 6 in of 1/16 in ticks', () => {
  const ticks = rulerTicks()
  assert.equal(ticks.length, 6 * 16 + 1)
  assert.equal(rulerLengthMm(), 6 * INCH_MM)
  assert.equal(formatLength(rulerLengthMm(), DEFAULT_UNITS), '6 in')

  // Inches are the tallest mark; halves and quarters step down from them.
  assert.equal(ticks[0]?.tier, 'major')
  assert.equal(ticks[1]?.tier, 'minor')
  assert.equal(ticks[4]?.tier, 'quarter')
  assert.equal(ticks[8]?.tier, 'half')
  assert.equal(ticks[16]?.tier, 'major')

  // Labelled whole inches, 0 through 6, each at its true position.
  const labelled = ticks.filter((tick) => tick.label !== null)
  assert.deepEqual(
    labelled.map((tick) => tick.label),
    ['0', '1', '2', '3', '4', '5', '6']
  )
  assert.deepEqual(
    labelled.map((tick) => Math.round(tick.xMm / INCH_MM)),
    [0, 1, 2, 3, 4, 5, 6]
  )
})

test('the metric ruler is still there, and still right', () => {
  const ticks = rulerTicks('metric')
  assert.equal(ticks.length, 101)
  assert.equal(rulerLengthMm('metric'), 100)
  assert.equal(formatLength(rulerLengthMm('metric'), 'metric'), '100 mm')
  assert.deepEqual(
    ticks.filter((tick) => tick.label !== null).map((tick) => tick.label),
    ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10']
  )
  assert.equal(ticks[5]?.tier, 'half')
  assert.equal(ticks[10]?.tier, 'major')
})

test('the fiducial is one fixed size, round in the default unit', () => {
  // Fixed, never unit-dependent: a sheet printed in one unit and read by an app set to the
  // other must not disagree about scale.
  assert.equal(FIDUCIAL_SIZE_MM, 2 * INCH_MM)
  assert.equal(formatLength(FIDUCIAL_SIZE_MM, 'imperial'), '2 in')
  assert.equal(formatLength(FIDUCIAL_SIZE_MM, 'metric'), '50.8 mm')
})

test('every ruler fits the printable width of every paper', () => {
  for (const paper of Object.values(PAPER_SIZES)) {
    for (const unit of UNIT_SYSTEMS) {
      assert.ok(
        rulerLengthMm(unit) <= printableWidthMm(paper),
        `the ${unit} ruler (${rulerLengthMm(unit)} mm) must fit ${paper.name} (${printableWidthMm(paper)} mm)`
      )
    }
  }
})

test('a print correction expands the ruler, and stays inside the paper', () => {
  // The iOS case: a 6 in ruler landed 3/8 in short, so the next sheet is drawn 1/0.9375 longer.
  const corrected = rulerLengthMm('imperial', 1 / 0.9375)
  assert.ok(Math.abs(corrected - (6 * INCH_MM) / 0.9375) < 1e-9)

  // Even at the largest correction, the longest ruler still fits the narrowest paper.
  for (const paper of Object.values(PAPER_SIZES)) {
    for (const unit of UNIT_SYSTEMS) {
      assert.ok(
        rulerLengthMm(unit, MAX_CORRECTION) <= printableWidthMm(paper),
        `the ${unit} ruler at MAX_CORRECTION must fit ${paper.name}`
      )
    }
  }
})

test('tick positions move with the correction', () => {
  const ticks = rulerTicks('imperial', 2)
  assert.equal(ticks[ticks.length - 1]?.xMm, 6 * INCH_MM * 2)
})

test('clampCorrection keeps a correction usable', () => {
  assert.equal(clampCorrection(1), 1)
  assert.equal(clampCorrection(1.0667), 1.0667)
  assert.equal(clampCorrection(5), MAX_CORRECTION)
  assert.equal(clampCorrection(0.1), MIN_CORRECTION)
  assert.equal(clampCorrection(Number.NaN), 1)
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

test('the default paper is Letter', () => {
  assert.equal(
    DEFAULT_PAPER,
    'letter',
    'Letter by default, like imperial units: a sheet laid out for one paper and printed on the ' +
      'other is scaled by the driver, and every measurement on it is then wrong. Keep A4 ' +
      'selectable, but do not make it the default.'
  )
  assert.ok(PAPER_IDS.includes(DEFAULT_PAPER))
})

test('the fiducial renders the same cells as the marker library', () => {
  const cells = fiducialCells(FIDUCIAL_ID)
  // The library draws one white rect per set bit; ours must match, cell for cell.
  const rects = arucoToSVGString(FIDUCIAL_ID).match(/<rect x="[1-5]" /g) ?? []
  assert.equal(cells.length, rects.length)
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
