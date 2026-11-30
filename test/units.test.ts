import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_UNITS,
  INCH_MM,
  UNIT_SYSTEMS,
  formatLength,
  parseLength,
  parseQuantity
} from '../client/units'

test('the default unit is imperial', () => {
  assert.equal(
    DEFAULT_UNITS,
    'imperial',
    'Sewing is measured in inches by default: a person checks the calibration sheet against the ' +
      'ruler they own, and that ruler is usually imperial. Keep metric selectable, but do not ' +
      'make it the default.'
  )
})

test('both unit systems are offered', () => {
  assert.deepEqual([...UNIT_SYSTEMS], ['imperial', 'metric'])
})

test('a length is written in the unit the person chose', () => {
  assert.equal(formatLength(152.4, 'imperial'), '6 in')
  assert.equal(formatLength(100, 'metric'), '100 mm')
  assert.equal(formatLength(INCH_MM, 'imperial'), '1 in')

  // The bug this exists to stop: showing "mm" while the app is set to inches.
  assert.ok(!formatLength(50.8, 'imperial').includes('mm'))
  assert.match(formatLength(50.8, 'imperial'), / in$/)
  assert.match(formatLength(50.8, 'metric'), / mm$/)
})

test('a fractional inch measurement is understood, however it is written', () => {
  // How a person with an inch ruler writes what they measured.
  const expected = 5.625 * INCH_MM
  assert.equal(parseLength('5 5/8', 'imperial'), expected)
  assert.equal(parseLength('5-5/8', 'imperial'), expected)
  assert.equal(parseLength('5 5/8 in', 'imperial'), expected)
  assert.equal(parseLength('5.625', 'imperial'), expected)
  assert.equal(parseLength('5/8', 'imperial'), (5 / 8) * INCH_MM)
})

test('a metric measurement is a plain number', () => {
  assert.equal(parseLength('99.5', 'metric'), 99.5)
  assert.equal(parseLength('100 mm', 'metric'), 100)
  assert.equal(parseQuantity('3/4'), 0.75)
})

test('unusable measurements are refused, not guessed', () => {
  assert.equal(parseLength('', 'imperial'), null)
  assert.equal(parseLength('   ', 'imperial'), null)
  assert.equal(parseLength('abc', 'imperial'), null)
  // A stray slash is a typo: do not read the "5" and call it a length.
  assert.equal(parseLength('5/', 'imperial'), null)
  assert.equal(parseLength('5/0', 'imperial'), null)
})
