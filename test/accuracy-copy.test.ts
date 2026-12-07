import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { accuracyLine, type Accuracy } from '../client/accuracy'

/**
 * The cast view is read at the cloth, where the ruler in the person's hand decides what a
 * measurement means. It therefore follows the unit system chosen on the Calibrate step, like every
 * other surface (`client/units.ts`): the accuracy line goes through `formatLength`, and the copy
 * never prints a metric figure of its own.
 *
 * This is the executable form of https://github.com/therebelrobot/patterncast/issues/46 — the
 * line used to hardcode `px/mm` and `±… mm` while the app defaulted to inches. A source check is
 * deliberate: the bug was copy, not maths, and there is no DOM harness to render the component.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(join(ROOT, 'client/components/CastStage.tsx'), 'utf8')

test('the cast accuracy line does not print a metric unit of its own', () => {
  const metricFigures = [...source.matchAll(/\b\d[\d.,/ ]*\s?(?:mm|cm)\b/gi)].map((m) => m[0])
  assert.deepEqual(
    metricFigures,
    [],
    `Found ${JSON.stringify(metricFigures)}. A length shown at the cast goes through ` +
      'formatLength(errorMm, unit) so it reads in the unit the person chose; a literal "mm" or ' +
      '"cm" is the bug this test exists to stop.'
  )
  assert.doesNotMatch(
    source,
    /\b(?:millimetres?|centimetres?)\b/i,
    'The cast copy names no metric unit in prose either: the unit is a setting, not a word in ' +
      'the sentence.'
  )
})

test('the cast accuracy line follows the chosen unit system', () => {
  const reading: Accuracy = { pxPerMm: 4, errorMm: 25.4, verdict: 'good' }
  assert.equal(accuracyLine(reading, 'imperial', 'the marker').measurement, '1 in')
  assert.equal(accuracyLine(reading, 'metric', 'the marker').measurement, '25.4 mm')
  assert.doesNotMatch(
    source,
    /pxPerMm/,
    'Pixels per millimetre is an internal resolution figure. Showing it at the cloth contradicts ' +
      'an imperial setting; keep it in accuracy.ts.'
  )
})

test('a coarse reading is never introduced as good', () => {
  const coarse: Accuracy = { pxPerMm: 1, errorMm: 2, verdict: 'coarse' }
  const coarseText = Object.values(accuracyLine(coarse, 'imperial', 'the marker')).join('')
  assert.doesNotMatch(coarseText, /good/i)
  assert.match(coarseText, /Too coarse to cut against/)

  const good: Accuracy = { pxPerMm: 4, errorMm: 0.5, verdict: 'good' }
  const goodText = Object.values(accuracyLine(good, 'imperial', 'the first corner')).join('')
  assert.match(goodText, /Good to about/)
  assert.match(goodText, /the first corner/)
})

test('the caveat does not send the person back to a printed pattern', () => {
  // docs/v1-plan.md reversed this phrase on 2026-12-03: replacing paper patterns is the aim, and
  // a guide that offers to fall back to paper is arguing against itself. The honesty that stays
  // is the measured error and the flat-surface assumption.
  assert.doesNotMatch(
    source,
    /replacement for a printed pattern/i,
    'The cast caveat states the flat-surface and print-size assumptions; it does not present the ' +
      'tool as a lesser substitute for paper.'
  )
})
