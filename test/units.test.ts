import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_UNITS, INCH_MM, UNIT_SYSTEMS, formatLength } from '../client/units'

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
