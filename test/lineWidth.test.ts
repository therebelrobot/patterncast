import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_LINE_THICKNESS,
  MAX_LINE_THICKNESS,
  MIN_LINE_THICKNESS,
  overlayStrokeWidth
} from '../client/lineWidth'

test('the default thickness keeps the width the overlay always had', () => {
  for (const width of [320, 640, 1280, 1920, 3840]) {
    assert.equal(overlayStrokeWidth(width, DEFAULT_LINE_THICKNESS), Math.max(1, width / 900))
  }
})

test('thickness scales the stroke with the frame, so it reads the same on any display', () => {
  for (const width of [320, 640, 1920, 3840]) {
    const base = Math.max(1, width / 900)
    assert.equal(overlayStrokeWidth(width, 2), base * 2)
    assert.equal(overlayStrokeWidth(width, 0.5), base * 0.5)
  }
})

test('a small frame keeps a one pixel default that every choice scales', () => {
  for (const width of [320, 640]) {
    assert.equal(overlayStrokeWidth(width, DEFAULT_LINE_THICKNESS), 1)
    assert.equal(overlayStrokeWidth(width, MIN_LINE_THICKNESS), 0.5)
    assert.equal(overlayStrokeWidth(width, MAX_LINE_THICKNESS), 4)
  }
})

test('the available range spans fine marks and heavy lines', () => {
  assert.ok(MIN_LINE_THICKNESS < DEFAULT_LINE_THICKNESS)
  assert.ok(MAX_LINE_THICKNESS > DEFAULT_LINE_THICKNESS)
  assert.ok(overlayStrokeWidth(1920, MAX_LINE_THICKNESS) > 8)
})
