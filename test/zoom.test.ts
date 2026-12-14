import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_SCALE,
  NO_VIEW,
  ZOOM_STEP,
  clampView,
  isMoved,
  panBy,
  viewTransform,
  zoomAt,
  zoomInAt
} from '../client/zoom'

/** The stage is the phone: 390 × 500 of picture area. */
const STAGE = { width: 390, height: 500 }

function closeTo(a: number, b: number, message?: string): void {
  assert.ok(Math.abs(a - b) < 1e-9, message ?? `${a} is not ${b}`)
}

test('at 1× the picture sits still and stays put', () => {
  assert.deepEqual(clampView({ scale: 1, x: 40, y: -40 }, STAGE), NO_VIEW)
  assert.ok(!isMoved(NO_VIEW))
})

test('zooming about a point keeps that point where it was', () => {
  const focus = { x: 200, y: 120 }
  const zoomed = zoomAt(NO_VIEW, 2, focus, STAGE)

  // The content point under the focus stays under the focus.
  const contentX = (focus.x - NO_VIEW.x) / NO_VIEW.scale
  const contentY = (focus.y - NO_VIEW.y) / NO_VIEW.scale
  closeTo(zoomed.x + contentX * zoomed.scale, focus.x)
  closeTo(zoomed.y + contentY * zoomed.scale, focus.y)
  assert.equal(zoomed.scale, 2)
})

test('zoom is bounded, and coming back to 1× re-centres', () => {
  assert.equal(zoomAt(NO_VIEW, 99, { x: 0, y: 0 }, STAGE).scale, MAX_SCALE)
  const back = zoomAt({ scale: 3, x: -300, y: -200 }, 0.2, { x: 0, y: 0 }, STAGE)
  assert.deepEqual(back, NO_VIEW)
})

test('panning cannot pull the picture off its own edge', () => {
  const zoomed = zoomAt(NO_VIEW, 2, { x: 0, y: 0 }, STAGE)
  // Dragging far to the right leaves the left edge of the picture at the container's left edge.
  const right = panBy(zoomed, 5_000, 5_000, STAGE)
  assert.equal(right.x, 0)
  assert.equal(right.y, 0)

  // And dragging the other way stops with the far edge flush.
  const left = panBy(zoomed, -5_000, -5_000, STAGE)
  assert.equal(left.x, -STAGE.width)
  assert.equal(left.y, -STAGE.height)
})

test('a pan is a translation at the current zoom', () => {
  // Zoom about the middle first, so the picture is not already pinned to an edge.
  const zoomed = zoomAt(NO_VIEW, 2, { x: STAGE.width / 2, y: STAGE.height / 2 }, STAGE)
  const panned = panBy(zoomed, 30, -20, STAGE)
  assert.equal(panned.scale, 2)
  assert.equal(panned.x, zoomed.x + 30)
  assert.equal(panned.y, zoomed.y - 20)
})

test('the css transform is the same numbers the maths used', () => {
  assert.equal(viewTransform({ scale: 2, x: -30, y: 12 }), 'translate(-30px, 12px) scale(2)')
  assert.ok(isMoved({ scale: 2, x: 0, y: 0 }))
})

test('a degenerate gesture lands at rest, not at NaN', () => {
  assert.deepEqual(clampView({ scale: Number.NaN, x: Number.NaN, y: 0 }, STAGE), {
    scale: 1,
    x: 0,
    y: 0
  })
  assert.deepEqual(clampView({ scale: 2, x: 10, y: 10 }, { width: 0, height: 0 }), {
    scale: 2,
    x: 0,
    y: 0
  })
})

test('a tap zooms one step about the tapped point', () => {
  const focus = { x: 300, y: 400 }
  const tapped = zoomInAt(NO_VIEW, focus, STAGE)

  assert.equal(tapped.scale, ZOOM_STEP)
  const contentX = (focus.x - NO_VIEW.x) / NO_VIEW.scale
  const contentY = (focus.y - NO_VIEW.y) / NO_VIEW.scale
  closeTo(tapped.x + contentX * tapped.scale, focus.x)
  closeTo(tapped.y + contentY * tapped.scale, focus.y)
})

test('repeated taps stop at the documented ceiling', () => {
  let view = NO_VIEW
  for (let i = 0; i < 12; i += 1) {
    view = zoomInAt(view, { x: 10, y: 10 }, STAGE)
  }
  assert.equal(view.scale, MAX_SCALE)
  assert.equal(zoomInAt(view, { x: 10, y: 10 }, STAGE).scale, MAX_SCALE)
})

test('a view saved for Fit is clamped to the frame it returns to', () => {
  const saved = zoomAt(NO_VIEW, 2, { x: 300, y: 400 }, STAGE)
  const restored = clampView(saved, { width: 200, height: 200 })
  assert.equal(restored.scale, 2)
  assert.equal(restored.x, -200)
  assert.equal(restored.y, -200)
})
