import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DARK_LINE,
  DEFAULT_LINE_COLOUR,
  HIGH_CONTRAST_LINE,
  LIGHT_LINE,
  LINE_COLOUR_PRESETS,
  SATURATED_LINE,
  lineColourById,
  swatchOf
} from '../client/lineColour'

const HEX = /^#[0-9a-f]{6}$/i

test('the four named presets cover light, dark, saturated and high-contrast', () => {
  assert.deepEqual(
    LINE_COLOUR_PRESETS.map((preset) => preset.id),
    ['saturated', 'light', 'dark', 'high-contrast']
  )
  assert.equal(SATURATED_LINE.strokes[0]?.colour, '#ff2d55')
  assert.equal(LIGHT_LINE.strokes[0]?.colour.toUpperCase(), '#FFFDF7')
  assert.equal(DARK_LINE.strokes[0]?.colour.toUpperCase(), '#16161A')
})

test('the default keeps the shipped pink and never renders without a stroke', () => {
  assert.equal(DEFAULT_LINE_COLOUR, SATURATED_LINE)
  assert.equal(lineColourById('saturated'), SATURATED_LINE)
  assert.equal(lineColourById('nonsense'), DEFAULT_LINE_COLOUR)
  assert.ok(lineColourById('nonsense').strokes.length >= 1)
})

test('ordinary presets are a single line; high contrast is a halo under a core', () => {
  for (const preset of [SATURATED_LINE, LIGHT_LINE, DARK_LINE]) {
    assert.equal(preset.strokes.length, 1)
  }
  assert.equal(HIGH_CONTRAST_LINE.strokes.length, 2)
  const [halo, core] = HIGH_CONTRAST_LINE.strokes
  assert.ok(halo && core)
  assert.notEqual(halo.colour, core.colour)
  assert.ok(halo.width > core.width)
  assert.deepEqual(swatchOf(HIGH_CONTRAST_LINE), {
    core: core.colour,
    halo: halo.colour
  })
  assert.deepEqual(swatchOf(SATURATED_LINE), { core: '#ff2d55', halo: '#ff2d55' })
})

test('every preset is line-only and uses opaque, well-formed colours', () => {
  for (const preset of LINE_COLOUR_PRESETS) {
    assert.ok(preset.label.length > 0)
    assert.ok(preset.strokes.length > 0)
    for (const stroke of preset.strokes) {
      assert.match(stroke.colour, HEX)
      assert.ok(Number.isFinite(stroke.width) && stroke.width > 0)
      // A preset has strokes only: no fill, so changing colour cannot paint the pattern solid.
      assert.ok(!('fill' in stroke))
    }
    assert.ok(!('fill' in preset))
  }
})
