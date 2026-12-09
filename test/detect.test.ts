import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectFiducial, detectMarkers, type Frame } from '../client/detect'
import { FIDUCIAL_ID, FIDUCIAL_VIEWBOX, fiducialCells } from '../client/sheet'
import type { Point } from '../client/homography'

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

/**
 * The sheet is rarely square to the phone. Render the printed marker rotated (and optionally
 * tilted) into a plain RGBA frame, the way a camera would see it, and return both the frame and
 * the expected corners in the marker's own clockwise-from-top-left order ([#82]).
 */
function rotatedFrame(
  angle: number,
  { width = 480, height = 360, cell = 28, tilt = 0 } = {}
): { frame: Frame; expected: Point[] } {
  const view = FIDUCIAL_VIEWBOX
  const size = view * cell
  const white = new Set(fiducialCells(FIDUCIAL_ID).map((c) => `${c.x},${c.y}`))
  const theta = (angle * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  const forward = (u: number, v: number): Point => {
    const localX = u - size / 2
    const localY = v - size / 2
    const rotatedX = cos * localX - sin * localY
    const rotatedY = sin * localX + cos * localY
    const denominator = 1 + (tilt * rotatedY) / size
    return { x: width / 2 + rotatedX / denominator, y: height / 2 + rotatedY / denominator }
  }
  const inverse = (x: number, y: number): readonly [number, number] => {
    let rotatedX = x - width / 2
    let rotatedY = y - height / 2
    for (let step = 0; step < 12; step += 1) {
      const denominator = 1 + (tilt * rotatedY) / size
      rotatedX = (x - width / 2) * denominator
      rotatedY = (y - height / 2) * denominator
    }
    return [cos * rotatedX + sin * rotatedY + size / 2, -sin * rotatedX + cos * rotatedY + size / 2]
  }

  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [u, v] = inverse(x + 0.5, y + 0.5)
      if (u < 0 || v < 0 || u >= size || v >= size) continue
      if (!white.has(`${Math.floor(u / cell)},${Math.floor(v / cell)}`)) {
        const p = (y * width + x) * 4
        data[p] = 0
        data[p + 1] = 0
        data[p + 2] = 0
      }
    }
  }
  return {
    frame: { data, width, height },
    expected: [
      forward(0, 0),
      forward(size, 0),
      forward(size, size),
      forward(0, size)
    ]
  }
}

test('a quarter-turned marker is detected with its own corners in order', () => {
  // The old diagonal-extreme order followed the screen, so a 90° sheet failed the cell check.
  for (const angle of [90, 180, 270]) {
    const { frame, expected } = rotatedFrame(angle)
    const found = detectFiducial(frame, FIDUCIAL_ID)
    assert.ok(found, `the marker must be found at ${angle}°`)
    for (let i = 0; i < 4; i += 1) {
      const corner: Point = found.corners[i]!
      assert.ok(
        Math.hypot(corner.x - expected[i]!.x, corner.y - expected[i]!.y) < 8,
        `corner ${i} at ${angle}° was ${JSON.stringify(corner)}, expected ${JSON.stringify(expected[i])}`
      )
    }
  }
})

test('the marker is found at every orientation, including the diagonal ties', () => {
  for (let angle = 0; angle < 360; angle += 5) {
    const { frame, expected } = rotatedFrame(angle)
    const found = detectFiducial(frame, FIDUCIAL_ID)
    assert.ok(found, `the marker must be found at ${angle}°`)
    for (let i = 0; i < 4; i += 1) {
      const corner: Point = found.corners[i]!
      assert.ok(
        Math.hypot(corner.x - expected[i]!.x, corner.y - expected[i]!.y) < 8,
        `corner ${i} at ${angle}° was ${JSON.stringify(corner)}, expected ${JSON.stringify(expected[i])}`
      )
    }
  }
})

test('a tilted marker is found at every orientation', () => {
  for (const angle of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const { frame, expected } = rotatedFrame(angle, { tilt: 0.25 })
    const found = detectFiducial(frame, FIDUCIAL_ID)
    assert.ok(found, `the tilted marker must be found at ${angle}°`)
    for (let i = 0; i < 4; i += 1) {
      const corner: Point = found.corners[i]!
      assert.ok(
        Math.hypot(corner.x - expected[i]!.x, corner.y - expected[i]!.y) < 10,
        `corner ${i} of the tilted marker at ${angle}° was ${JSON.stringify(corner)}`
      )
    }
  }
})

test('trying every corner order does not turn an unrelated square into a marker', () => {
  const size = 240
  const data = new Uint8ClampedArray(size * size * 4).fill(255)
  for (let y = 40; y < 200; y += 1) {
    for (let x = 40; x < 200; x += 1) {
      const p = (y * size + x) * 4
      data[p] = 0
      data[p + 1] = 0
      data[p + 2] = 0
    }
  }
  assert.equal(detectFiducial({ data, width: size, height: size }, FIDUCIAL_ID), null)
})
