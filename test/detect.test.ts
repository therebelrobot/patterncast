import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectFiducial, detectMarkers, type Frame } from '../client/detect'
import { FIDUCIAL_ID, FIDUCIAL_VIEWBOX, fiducialCells } from '../client/sheet'

/**
 * Draw the printed marker the way the sheet does — a black `FIDUCIAL_VIEWBOX` grid with a white
 * cell wherever the id's bit is set — into an RGBA frame, on a white quiet zone.
 */
function frameWithMarker(cell = 40, margin = 80): Frame {
  const view = FIDUCIAL_VIEWBOX
  const size = view * cell + margin * 2
  const data = new Uint8ClampedArray(size * size * 4).fill(255)

  const paint = (cx: number, cy: number, value: number): void => {
    const x0 = margin + cx * cell
    const y0 = margin + cy * cell
    for (let y = y0; y < y0 + cell; y += 1) {
      for (let x = x0; x < x0 + cell; x += 1) {
        const p = (y * size + x) * 4
        data[p] = value
        data[p + 1] = value
        data[p + 2] = value
      }
    }
  }

  for (let cy = 0; cy < view; cy += 1) {
    for (let cx = 0; cx < view; cx += 1) paint(cx, cy, 0)
  }
  for (const c of fiducialCells(FIDUCIAL_ID)) paint(c.x, c.y, 255)

  return { data, width: size, height: size }
}

test('the printed marker is detected as its own id', () => {
  const found = detectFiducial(frameWithMarker(), FIDUCIAL_ID)
  assert.ok(found, 'the marker must be found')
  assert.equal(found.id, FIDUCIAL_ID)
})

test("the corners are the marker's outer square, clockwise from the top-left", () => {
  const cell = 40
  const margin = 80
  const found = detectFiducial(frameWithMarker(cell, margin), FIDUCIAL_ID)
  assert.ok(found)

  const far = margin + FIDUCIAL_VIEWBOX * cell
  const near = (p: { x: number; y: number }, x: number, y: number): boolean =>
    Math.hypot(p.x - x, p.y - y) < 8

  const [topLeft, topRight, bottomRight, bottomLeft] = found.corners
  assert.ok(near(topLeft, margin, margin), `top-left was ${JSON.stringify(topLeft)}`)
  assert.ok(near(topRight, far, margin), `top-right was ${JSON.stringify(topRight)}`)
  assert.ok(near(bottomRight, far, far), `bottom-right was ${JSON.stringify(bottomRight)}`)
  assert.ok(near(bottomLeft, margin, far), `bottom-left was ${JSON.stringify(bottomLeft)}`)
})

test('the corners track the marker at a different scale', () => {
  const cell = 20
  const margin = 30
  const found = detectFiducial(frameWithMarker(cell, margin), FIDUCIAL_ID)
  assert.ok(found)
  assert.ok(Math.hypot(found.corners[0].x - margin, found.corners[0].y - margin) < 8)
})

test('a blank frame has no marker', () => {
  const size = 240
  const data = new Uint8ClampedArray(size * size * 4).fill(255)
  assert.deepEqual(detectMarkers({ data, width: size, height: size }), [])
})
