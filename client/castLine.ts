import { multiplyHomography, type Homography, type Point } from './homography'

export interface CastLine {
  readonly id: number
  readonly a: Point
  readonly b: Point
}

export interface LinePage {
  readonly width: number
  readonly height: number
}

export function lineLengthPx(line: CastLine): number {
  return Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y)
}

export function lineLengthMm(line: CastLine, mmPerPx: number): number {
  return lineLengthPx(line) * mmPerPx
}

export function lineAngleRadians(line: CastLine): number {
  return Math.atan2(line.b.y - line.a.y, line.b.x - line.a.x)
}

function translation(dx: number, dy: number): Homography {
  return [1, 0, dx, 0, 1, dy, 0, 0, 1]
}

function pureRotation(angle: number): Homography {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return [cos, -sin, 0, sin, cos, 0, 0, 0, 1]
}

function aboutCentre(linear: Homography, centre: Point): Homography {
  return multiplyHomography(
    translation(centre.x, centre.y),
    multiplyHomography(linear, translation(-centre.x, -centre.y))
  )
}

export function alignGrainHomography(line: CastLine, page: LinePage): Homography {
  const midpoint = { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 }
  const centred = translation(page.width / 2 - midpoint.x, page.height / 2 - midpoint.y)
  return multiplyHomography(centred, aboutCentre(pureRotation(-lineAngleRadians(line)), midpoint))
}

export function flipAboutLineHomography(line: CastLine): Homography {
  const length = lineLengthPx(line)
  if (length === 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const ux = (line.b.x - line.a.x) / length
  const uy = (line.b.y - line.a.y) / length
  const r00 = 2 * ux * ux - 1
  const r01 = 2 * ux * uy
  const r11 = 2 * uy * uy - 1
  return [
    r00,
    r01,
    line.a.x - (r00 * line.a.x + r01 * line.a.y),
    r01,
    r11,
    line.a.y - (r01 * line.a.x + r11 * line.a.y),
    0,
    0,
    1
  ]
}

export function moveByLineHomography(line: CastLine): Homography {
  return translation(line.b.x - line.a.x, line.b.y - line.a.y)
}

export function pointFromLengthAngle(
  origin: Point,
  lengthMm: number,
  angleRadians: number,
  mmPerPx: number
): Point {
  const lengthPx = mmPerPx > 0 ? lengthMm / mmPerPx : 0
  return {
    x: origin.x + lengthPx * Math.cos(angleRadians),
    y: origin.y + lengthPx * Math.sin(angleRadians)
  }
}

export function nextLineId(
  lines: readonly CastLine[],
  currentId: number | null,
  delta: number
): number | null {
  if (lines.length === 0) return null
  const index = lines.findIndex((line) => line.id === currentId)
  if (index === -1) {
    return delta >= 0 ? (lines[0]?.id ?? null) : (lines[lines.length - 1]?.id ?? null)
  }
  const next = ((index + delta) % lines.length + lines.length) % lines.length
  return lines[next]?.id ?? null
}
