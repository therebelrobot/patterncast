import { FIDUCIAL_ID, FIDUCIAL_VIEWBOX, fiducialCells } from './sheet'
import { applyHomography, homographyFromPoints, type Point } from './homography'

/**
 * Fiducial detection — finding the calibration sheet's marker in a camera frame.
 *
 * We print exactly one marker, so this is not a general ArUco implementation. It looks for the
 * **largest dark quad** in the frame, then *checks it is our marker* by unwarping it to the
 * printed grid and comparing the cells — so an unrelated dark square is rejected, not mistaken for
 * the fiducial. That check is also why the printed pattern and the detector agree by construction:
 * the expected cells come from the same `fiducialCells` the sheet draws with.
 *
 * The sheet is rarely square to the phone, so the quad's four points are recovered from the
 * ring's shape rather than from screen-aligned extremes, and the cell check tries every rotation
 * and reflection of them. The winning order is the marker's own, which is what the overlay needs.
 *
 * Everything is over plain pixels — no canvas, no DOM, no dependency. The camera is `camera.ts`,
 * the overlay `overlay.ts`.
 */

/** ImageData-shaped input. Only the RGBA bytes are read. */
export interface Frame {
  readonly data: Uint8ClampedArray
  readonly width: number
  readonly height: number
}

/** Four corners, clockwise from the top-left, in image pixels. */
export type Quad = readonly [Point, Point, Point, Point]

export interface Fiducial {
  readonly id: number
  readonly corners: Quad
}

/** A dark pixel is one this far below its neighbourhood mean (adaptive threshold). */
const THRESHOLD_OFFSET = 12
/** Half the side of the adaptive-threshold window, in pixels. */
const WINDOW_RADIUS = 7
/** A component smaller than this fraction of the frame is not a marker. */
const MIN_AREA_FRACTION = 0.002
/** How many of the 49 grid cells may disagree before a candidate is rejected. */
const MAX_CELL_MISMATCHES = 5
/** Sampled cells with less contrast than this are not a marker at all. */
const MIN_CELL_CONTRAST = 30

export function detectMarkers(frame: Frame): Fiducial[] {
  const found = detectFiducial(frame, FIDUCIAL_ID)
  return found ? [found] : []
}

/** The calibration marker, if the frame contains it. */
export function detectFiducial(frame: Frame, id: number): Fiducial | null {
  const { width, height } = frame
  if (width < 8 || height < 8) return null

  const gray = toGrayscale(frame)
  const binary = adaptiveThreshold(gray, width, height)
  const expected = expectedGrid(id)

  for (const corners of findCandidates(binary, width, height)) {
    const ordered = matchesMarker(gray, width, height, corners, expected)
    if (ordered) return { id, corners: ordered }
  }
  return null
}

function toGrayscale(frame: Frame): Uint8Array {
  const { data, width, height } = frame
  const gray = new Uint8Array(width * height)
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] =
      ((data[p] ?? 0) * 0.299 + (data[p + 1] ?? 0) * 0.587 + (data[p + 2] ?? 0) * 0.114) | 0
  }
  return gray
}

/** Dark where the pixel is below its neighbourhood mean — robust to uneven lighting. */
function adaptiveThreshold(gray: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width + 1
  const integral = new Int32Array(stride * (height + 1))
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0
    for (let x = 0; x < width; x += 1) {
      rowSum += gray[y * width + x] ?? 0
      integral[(y + 1) * stride + (x + 1)] = (integral[y * stride + (x + 1)] ?? 0) + rowSum
    }
  }

  const binary = new Uint8Array(width * height)
  const at = (x: number, y: number): number => integral[y * stride + x] ?? 0
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - WINDOW_RADIUS)
    const y1 = Math.min(height - 1, y + WINDOW_RADIUS)
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - WINDOW_RADIUS)
      const x1 = Math.min(width - 1, x + WINDOW_RADIUS)
      const area = (x1 - x0 + 1) * (y1 - y0 + 1)
      const sum = at(x1 + 1, y1 + 1) - at(x1 + 1, y0) - at(x0, y1 + 1) + at(x0, y0)
      binary[y * width + x] = (gray[y * width + x] ?? 0) < sum / area - THRESHOLD_OFFSET ? 1 : 0
    }
  }
  return binary
}

/**
 * Connected dark regions, largest first, as quads in cyclic order.
 *
 * The marker's black border is one connected ring. Its four corners are the pixels farthest from
 * the ring's centre, farthest across the ring, and farthest to either side of that line: extremes
 * along the shape's own axes, not the screen's. Screen-diagonal extremes would pick the same pixel
 * twice at 45° and return a cyclically shifted order past it ([#82]).
 */
function findCandidates(binary: Uint8Array, width: number, height: number): Quad[] {
  const visited = new Uint8Array(width * height)
  const stack = new Int32Array(width * height)
  const found: Array<{ area: number; corners: Quad }> = []

  for (let start = 0; start < binary.length; start += 1) {
    if (binary[start] !== 1 || visited[start] === 1) continue

    let top = 0
    stack[top] = start
    top += 1
    visited[start] = 1

    const pixels: number[] = []
    const visit = (index: number): void => {
      if (binary[index] === 1 && visited[index] === 0) {
        visited[index] = 1
        stack[top] = index
        top += 1
      }
    }

    while (top > 0) {
      const index = stack[top - 1] ?? 0
      top -= 1
      pixels.push(index)
      const x = index % width
      const y = (index - x) / width
      if (x > 0) visit(index - 1)
      if (x < width - 1) visit(index + 1)
      if (y > 0) visit(index - width)
      if (y < height - 1) visit(index + width)
    }

    const corners = quadOf(pixels, width)
    if (corners) found.push({ area: pixels.length, corners })
  }

  const minArea = width * height * MIN_AREA_FRACTION
  return found
    .filter((candidate) => candidate.area >= minArea)
    .sort((a, b) => b.area - a.area)
    .map((candidate) => candidate.corners)
}

/** The four extreme points of a connected region, in cyclic order, or null if it is a line. */
function quadOf(pixels: readonly number[], width: number): Quad | null {
  if (pixels.length === 0) return null
  const point = (index: number): Point => {
    const x = index % width
    return { x, y: (index - x) / width }
  }

  let sumX = 0
  let sumY = 0
  for (const index of pixels) {
    const x = index % width
    sumX += x
    sumY += (index - x) / width
  }
  const centreX = sumX / pixels.length
  const centreY = sumY / pixels.length

  const farthest = (from: Point): number => {
    let best = pixels[0] ?? 0
    let bestDistance = -1
    for (const index of pixels) {
      const p = point(index)
      const distance = (p.x - from.x) ** 2 + (p.y - from.y) ** 2
      if (distance > bestDistance) {
        bestDistance = distance
        best = index
      }
    }
    return best
  }

  const first = farthest({ x: centreX, y: centreY })
  const opposite = farthest(point(first))
  const a = point(first)
  const b = point(opposite)
  const dx = b.x - a.x
  const dy = b.y - a.y
  const diagonal = Math.hypot(dx, dy)
  if (diagonal < 1) return null

  let left = pixels[0] ?? 0
  let right = left
  let leftDistance = -Infinity
  let rightDistance = -Infinity
  for (const index of pixels) {
    const p = point(index)
    const side = ((p.x - a.x) * dy - (p.y - a.y) * dx) / diagonal
    if (side > rightDistance) {
      rightDistance = side
      right = index
    }
    if (-side > leftDistance) {
      leftDistance = -side
      left = index
    }
  }
  if (rightDistance < 1 || leftDistance < 1) return null
  return [point(left), point(first), point(right), point(opposite)] as Quad
}

/** The expected 7×7 grid for an id: `true` where the cell is black. */
function expectedGrid(id: number): boolean[] {
  const view = FIDUCIAL_VIEWBOX
  const grid = new Array<boolean>(view * view).fill(true)
  for (const cell of fiducialCells(id)) grid[cell.y * view + cell.x] = false
  return grid
}

/** The four rotations and four reflections of a cyclic quad, as orders for the source square. */
const CORNER_ORDERS: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 2, 3],
  [1, 2, 3, 0],
  [2, 3, 0, 1],
  [3, 0, 1, 2],
  [0, 3, 2, 1],
  [3, 2, 1, 0],
  [2, 1, 0, 3],
  [1, 0, 3, 2]
]

/**
 * Unwarp the candidate to the printed grid in every orientation and compare with our marker.
 *
 * A candidate's corner order comes from its shape, not from the marker's printed axes: the sheet
 * can lie at any angle on the cloth. The order with the fewest mismatched cells wins, and its
 * corners are returned in the marker's own clockwise-from-top-left order — the order the overlay
 * needs ([#82]).
 */
function matchesMarker(
  gray: Uint8Array,
  width: number,
  height: number,
  corners: Quad,
  expected: readonly boolean[]
): Quad | null {
  const view = FIDUCIAL_VIEWBOX
  const source: Point[] = [
    { x: 0, y: 0 },
    { x: view, y: 0 },
    { x: view, y: view },
    { x: 0, y: view }
  ]

  let best: Quad | null = null
  let bestMismatches = Infinity
  for (const order of CORNER_ORDERS) {
    const ordered = order.map((index) => corners[index] ?? { x: 0, y: 0 }) as unknown as Quad
    const h = homographyFromPoints(source, ordered)
    if (!h) continue

    const samples: number[] = []
    for (let cy = 0; cy < view; cy += 1) {
      for (let cx = 0; cx < view; cx += 1) {
        const point = applyHomography(h, { x: cx + 0.5, y: cy + 0.5 })
        const px = Math.min(width - 1, Math.max(0, Math.round(point.x)))
        const py = Math.min(height - 1, Math.max(0, Math.round(point.y)))
        samples.push(gray[py * width + px] ?? 0)
      }
    }

    let min = Infinity
    let max = -Infinity
    for (const sample of samples) {
      if (sample < min) min = sample
      if (sample > max) max = sample
    }
    if (max - min < MIN_CELL_CONTRAST) continue

    const threshold = (min + max) / 2
    let mismatches = 0
    for (let i = 0; i < samples.length; i += 1) {
      const isBlack = (samples[i] ?? 0) < threshold
      if (isBlack !== expected[i]) mismatches += 1
    }
    if (mismatches < bestMismatches) {
      bestMismatches = mismatches
      best = ordered
      if (mismatches === 0) break
    }
  }

  return bestMismatches <= MAX_CELL_MISMATCHES ? best : null
}
