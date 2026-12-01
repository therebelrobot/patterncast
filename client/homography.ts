/**
 * Planar homography — the geometry behind the overlay.
 *
 * The camera looks at the calibration sheet at an angle; the sheet is a plane. A 3×3 homography
 * maps points on that plane (millimetres, on the page) to points in the camera image, so the
 * line-only pattern can be drawn as if it lay on the cloth. Everything here is pure: no canvas, no
 * DOM, no detector. The renderer lives in `overlay.ts`, the detector in `detect.ts`.
 *
 * A homography is stored row-major as nine numbers and is defined only up to scale.
 */

export interface Point {
  readonly x: number
  readonly y: number
}

/** Row-major 3×3: `[h0 h1 h2; h3 h4 h5; h6 h7 h8]`. */
export type Homography = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number
]

export const IDENTITY_HOMOGRAPHY: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1]

/**
 * A manual correction applied on top of the solved homography.
 *
 * The residual error after calibration is small but real, and a person should be able to trim it
 * without a reprint. `rotation` is in radians, screen convention (positive turns clockwise,
 * because image y grows downward); `scale` is uniform about the origin; offsets are in image
 * pixels.
 */
export interface Nudge {
  readonly scale: number
  readonly rotation: number
  readonly offsetX: number
  readonly offsetY: number
}

export const NO_NUDGE: Nudge = { scale: 1, rotation: 0, offsetX: 0, offsetY: 0 }

/** Map one point through a homography. */
export function applyHomography(h: Homography, p: Point): Point {
  const denominator = h[6] * p.x + h[7] * p.y + h[8]
  return {
    x: (h[0] * p.x + h[1] * p.y + h[2]) / denominator,
    y: (h[3] * p.x + h[4] * p.y + h[5]) / denominator
  }
}

/**
 * Solve the 4-point correspondence `src → dst`, or null when the points are degenerate
 * (collinear, coincident, or fewer than four) and no homography exists.
 *
 * The eight unknowns are `h0..h7` with `h8` fixed at 1; each correspondence contributes the two
 * linear equations in `solveLinear`.
 */
export function homographyFromPoints(
  src: readonly Point[],
  dst: readonly Point[]
): Homography | null {
  if (src.length < 4 || dst.length < 4) return null

  const n = 8
  const width = n + 1
  const matrix = new Array<number>(n * width).fill(0)
  const set = (row: number, column: number, value: number): void => {
    matrix[row * width + column] = value
  }

  for (let i = 0; i < 4; i += 1) {
    const s = src[i]
    const d = dst[i]
    if (!s || !d) return null
    const rowU = i * 2
    const rowV = rowU + 1

    set(rowU, 0, s.x)
    set(rowU, 1, s.y)
    set(rowU, 2, 1)
    set(rowU, 6, -s.x * d.x)
    set(rowU, 7, -s.y * d.x)
    set(rowU, 8, d.x)

    set(rowV, 3, s.x)
    set(rowV, 4, s.y)
    set(rowV, 5, 1)
    set(rowV, 6, -s.x * d.y)
    set(rowV, 7, -s.y * d.y)
    set(rowV, 8, d.y)
  }

  const solved = solveLinear(matrix, n)
  if (!solved) return null
  return [
    solved[0] ?? 0,
    solved[1] ?? 0,
    solved[2] ?? 0,
    solved[3] ?? 0,
    solved[4] ?? 0,
    solved[5] ?? 0,
    solved[6] ?? 0,
    solved[7] ?? 0,
    1
  ]
}

/**
 * Gaussian elimination with partial pivoting on an `n × (n + 1)` augmented matrix, in place.
 * Returns the solution vector, or null if the system is singular.
 */
function solveLinear(matrix: number[], n: number): number[] | null {
  const width = n + 1
  const at = (row: number, column: number): number => matrix[row * width + column] ?? 0
  const set = (row: number, column: number, value: number): void => {
    matrix[row * width + column] = value
  }

  for (let column = 0; column < n; column += 1) {
    let pivot = column
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(at(row, column)) > Math.abs(at(pivot, column))) pivot = row
    }
    if (Math.abs(at(pivot, column)) < 1e-10) return null

    if (pivot !== column) {
      for (let c = column; c <= n; c += 1) {
        const swap = at(pivot, c)
        set(pivot, c, at(column, c))
        set(column, c, swap)
      }
    }

    const divisor = at(column, column)
    for (let c = column; c <= n; c += 1) set(column, c, at(column, c) / divisor)

    for (let row = 0; row < n; row += 1) {
      if (row === column) continue
      const factor = at(row, column)
      if (factor === 0) continue
      for (let c = column; c <= n; c += 1) set(row, c, at(row, c) - factor * at(column, c))
    }
  }

  const solution: number[] = []
  for (let row = 0; row < n; row += 1) solution.push(at(row, n))
  return solution
}

/** The inverse homography, or null if it is singular (which a real solve should not produce). */
export function invertHomography(h: Homography): Homography | null {
  const m00 = h[0]
  const m01 = h[1]
  const m02 = h[2]
  const m10 = h[3]
  const m11 = h[4]
  const m12 = h[5]
  const m20 = h[6]
  const m21 = h[7]
  const m22 = h[8]

  const c00 = m11 * m22 - m12 * m21
  const c01 = m02 * m21 - m01 * m22
  const c02 = m01 * m12 - m02 * m11
  const determinant = m00 * c00 + m01 * (m12 * m20 - m10 * m22) + m02 * (m10 * m21 - m11 * m20)
  if (Math.abs(determinant) < 1e-12) return null

  return [
    c00 / determinant,
    c01 / determinant,
    c02 / determinant,
    (m12 * m20 - m10 * m22) / determinant,
    (m00 * m22 - m02 * m20) / determinant,
    (m02 * m10 - m00 * m12) / determinant,
    (m10 * m21 - m11 * m20) / determinant,
    (m01 * m20 - m00 * m21) / determinant,
    (m00 * m11 - m01 * m10) / determinant
  ]
}

/** `a ∘ b` — the transform that applies `b` first, then `a`. */
export function multiplyHomography(a: Homography, b: Homography): Homography {
  const entry = (row: number, column: number): number => {
    let sum = 0
    for (let k = 0; k < 3; k += 1) {
      sum += (a[row * 3 + k] ?? 0) * (b[k * 3 + column] ?? 0)
    }
    return sum
  }
  return [
    entry(0, 0),
    entry(0, 1),
    entry(0, 2),
    entry(1, 0),
    entry(1, 1),
    entry(1, 2),
    entry(2, 0),
    entry(2, 1),
    entry(2, 2)
  ]
}

/** The homography for a nudge: scale and rotation about the origin, then translate. */
export function nudgeHomography(nudge: Nudge): Homography {
  const cos = Math.cos(nudge.rotation)
  const sin = Math.sin(nudge.rotation)
  return [
    nudge.scale * cos,
    -nudge.scale * sin,
    nudge.offsetX,
    nudge.scale * sin,
    nudge.scale * cos,
    nudge.offsetY,
    0,
    0,
    1
  ]
}
