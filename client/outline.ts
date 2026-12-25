/**
 * Line-only extraction.
 *
 * pdf.js hands a page over as an operator list: a flat `fnArray` of OPS codes and an
 * `argsArray` of their arguments. Modern pdf.js packs every drawn path into a single
 * `constructPath` op whose second argument is a flat `DrawOPS` buffer. We walk that list,
 * keep a transformation matrix in step with save / restore / transform (and form XObjects),
 * and turn each *painted* path into device-space commands to stroke.
 *
 * The result is stroke-only: filled shapes are outlined rather than filled, so the cloth
 * reads through. Text is deliberately not drawn — a pattern's labels are not lines, and
 * leaving them out is the honest reading of "line only".
 *
 * Everything here is pure: no canvas, no DOM. The renderer lives in `renderOutline.ts`.
 */

/** A 2D affine matrix, in canvas `[a, b, c, d, e, f]` order. */
export type Matrix = readonly [number, number, number, number, number, number]

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** `m` applied after `n`. */
export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5]
  ]
}

export function applyMatrix(m: Matrix, x: number, y: number): readonly [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/** The drawing-path codes pdf.js packs into a `constructPath` buffer. */
export const DRAW_OP = {
  moveTo: 0,
  lineTo: 1,
  curveTo: 2,
  quadraticCurveTo: 3,
  closePath: 4
} as const

/**
 * The pdf.js OPS codes this module needs, pinned to pdfjs-dist 6.5.438. `test/outline.test.ts`
 * asserts them against the library, so a version bump that renumbers an op fails loudly
 * rather than drawing nonsense.
 */
export const PDF_OPS = {
  save: 10,
  restore: 11,
  transform: 12,
  stroke: 20,
  closeStroke: 21,
  fill: 22,
  eoFill: 23,
  fillStroke: 24,
  eoFillStroke: 25,
  closeFillStroke: 26,
  closeEOFillStroke: 27,
  endPath: 28,
  clip: 29,
  eoClip: 30,
  beginMarkedContent: 69,
  beginMarkedContentProps: 70,
  endMarkedContent: 71,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  constructPath: 91,
  rawFillPath: 94
} as const

/** A path command in device space, ready to hand to a `Path2D`. */
export type PathCommand =
  | { readonly op: 'M'; readonly x: number; readonly y: number }
  | { readonly op: 'L'; readonly x: number; readonly y: number }
  | { readonly op: 'C'; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly x: number; readonly y: number }
  | { readonly op: 'Q'; readonly x1: number; readonly y1: number; readonly x: number; readonly y: number }
  | { readonly op: 'Z' }

export type PaintKind = 'stroke' | 'fill'

/**
 * The optional-content membership pdf.js attaches to a marked-content block, as parsed from the
 * PDF: an `/OCG` reference or an `/OCMD` combination of groups. Kept opaque apart from the fields
 * that name the groups; visibility itself is decided by pdf.js's optional-content configuration.
 */
export interface OptionalContent {
  readonly type?: string
  readonly id?: string
  readonly ids?: readonly string[]
  readonly policy?: string | null
  readonly expression?: unknown
}

export interface ExtractedPath {
  /** Which PDF operator painted it. Fills are outlined, but the distinction is kept. */
  readonly paint: PaintKind
  readonly commands: readonly PathCommand[]
  /** The optional-content layer or membership this path was drawn inside, if any. */
  readonly oc?: OptionalContent
}

/** Every optional-content group id an `/OCG` or `/OCMD` block can depend on. */
export function optionalContentIds(oc: OptionalContent): string[] {
  const ids: string[] = []
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value !== 'And' && value !== 'Or' && value !== 'Not') {
      if (!ids.includes(value)) ids.push(value)
    } else if (Array.isArray(value)) {
      for (const item of value) add(item)
    }
  }
  if (typeof oc.id === 'string') add(oc.id)
  if (Array.isArray(oc.ids)) for (const id of oc.ids) add(id)
  add(oc.expression)
  return ids
}

export interface Bounds {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

export interface ExtractOptions {
  /** Outline filled shapes as well as stroked ones. Default true. */
  readonly strokeFills?: boolean
  /** Page size in device pixels, used to drop a full-page background rectangle. */
  readonly pageWidthPx?: number
  readonly pageHeightPx?: number
}

function asMatrix(value: unknown): Matrix | null {
  if (value === null || typeof value !== 'object') return null
  const v = value as ArrayLike<unknown>
  if (typeof v.length !== 'number' || v.length < 6) return null
  const a = v[0]
  const b = v[1]
  const c = v[2]
  const d = v[3]
  const e = v[4]
  const f = v[5]
  if (
    typeof a !== 'number' ||
    typeof b !== 'number' ||
    typeof c !== 'number' ||
    typeof d !== 'number' ||
    typeof e !== 'number' ||
    typeof f !== 'number'
  ) {
    return null
  }
  return [a, b, c, d, e, f]
}

function paintKind(op: number): PaintKind | null {
  switch (op) {
    case PDF_OPS.stroke:
    case PDF_OPS.closeStroke:
      return 'stroke'
    case PDF_OPS.fill:
    case PDF_OPS.eoFill:
    case PDF_OPS.fillStroke:
    case PDF_OPS.eoFillStroke:
    case PDF_OPS.closeFillStroke:
    case PDF_OPS.closeEOFillStroke:
    case PDF_OPS.rawFillPath:
      return 'fill'
    default:
      return null
  }
}

interface ConstructPathParts {
  paintOp: number
  buffer: ArrayLike<number> | null
}

/** `constructPath` args are `[paintOp, [buffer], minMax]`. */
function constructPathParts(args: unknown): ConstructPathParts {
  if (!Array.isArray(args)) return { paintOp: -1, buffer: null }
  const paintOp = typeof args[0] === 'number' ? args[0] : -1
  const wrap = args[1]
  const candidate = Array.isArray(wrap) && wrap.length > 0 ? wrap[0] : null
  const buffer =
    candidate !== null && typeof candidate === 'object' && typeof (candidate as ArrayLike<number>).length === 'number'
      ? (candidate as ArrayLike<number>)
      : null
  return { paintOp, buffer }
}

/**
 * Turn one `constructPath` buffer into device-space commands. An unrecognised code stops the
 * walk rather than guessing — a short path is better than a wrong one.
 */
export function commandsFromBuffer(buffer: ArrayLike<number>, matrix: Matrix): PathCommand[] {
  const commands: PathCommand[] = []
  const length = buffer.length
  let i = 0
  const next = (): number => {
    const value = buffer[i]
    i += 1
    return typeof value === 'number' ? value : 0
  }
  const at = (x: number, y: number): readonly [number, number] => applyMatrix(matrix, x, y)

  while (i < length) {
    const code = next()
    switch (code) {
      case DRAW_OP.moveTo: {
        const [x, y] = at(next(), next())
        commands.push({ op: 'M', x, y })
        break
      }
      case DRAW_OP.lineTo: {
        const [x, y] = at(next(), next())
        commands.push({ op: 'L', x, y })
        break
      }
      case DRAW_OP.curveTo: {
        const [x1, y1] = at(next(), next())
        const [x2, y2] = at(next(), next())
        const [x, y] = at(next(), next())
        commands.push({ op: 'C', x1, y1, x2, y2, x, y })
        break
      }
      case DRAW_OP.quadraticCurveTo: {
        const [x1, y1] = at(next(), next())
        const [x, y] = at(next(), next())
        commands.push({ op: 'Q', x1, y1, x, y })
        break
      }
      case DRAW_OP.closePath:
        commands.push({ op: 'Z' })
        break
      default:
        return commands
    }
  }
  return commands
}

/** The axis-aligned bounds of a command list, or null if it draws nothing. */
export function commandBounds(commands: readonly PathCommand[]): Bounds | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let any = false
  const add = (x: number, y: number): void => {
    any = true
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }

  const cubicRoots = (p0: number, p1: number, p2: number, p3: number): number[] => {
    const a = -p0 + 3 * p1 - 3 * p2 + p3
    const b = 2 * (p0 - 2 * p1 + p2)
    const c = p1 - p0
    const roots: number[] = []
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) > 1e-12) {
        const t = -c / b
        if (t > 0 && t < 1) roots.push(t)
      }
      return roots
    }
    const discriminant = b * b - 4 * a * c
    if (discriminant < 0) return roots
    const square = Math.sqrt(discriminant)
    for (const t of [(-b + square) / (2 * a), (-b - square) / (2 * a)]) {
      if (t > 0 && t < 1) roots.push(t)
    }
    return roots
  }

  const quadRoots = (p0: number, p1: number, p2: number): number[] => {
    const denominator = p0 - 2 * p1 + p2
    if (Math.abs(denominator) < 1e-12) return []
    const t = (p0 - p1) / denominator
    return t > 0 && t < 1 ? [t] : []
  }

  const cubicAt = (p0: number, p1: number, p2: number, p3: number, t: number): number => {
    const u = 1 - t
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3
  }

  const quadAt = (p0: number, p1: number, p2: number, t: number): number => {
    const u = 1 - t
    return u * u * p0 + 2 * u * t * p1 + t * t * p2
  }

  let current: { x: number; y: number } | null = null
  let start: { x: number; y: number } | null = null

  for (const c of commands) {
    switch (c.op) {
      case 'M':
        add(c.x, c.y)
        current = { x: c.x, y: c.y }
        start = current
        break
      case 'L':
        add(c.x, c.y)
        current = { x: c.x, y: c.y }
        break
      case 'C': {
        const p0 = current ?? { x: 0, y: 0 }
        add(p0.x, p0.y)
        const roots = [
          ...cubicRoots(p0.x, c.x1, c.x2, c.x),
          ...cubicRoots(p0.y, c.y1, c.y2, c.y)
        ]
        for (const t of roots) {
          add(
            cubicAt(p0.x, c.x1, c.x2, c.x, t),
            cubicAt(p0.y, c.y1, c.y2, c.y, t)
          )
        }
        add(c.x, c.y)
        current = { x: c.x, y: c.y }
        break
      }
      case 'Q': {
        const p0 = current ?? { x: 0, y: 0 }
        add(p0.x, p0.y)
        const roots = [...quadRoots(p0.x, c.x1, c.x), ...quadRoots(p0.y, c.y1, c.y)]
        for (const t of roots) {
          add(quadAt(p0.x, c.x1, c.x, t), quadAt(p0.y, c.y1, c.y, t))
        }
        add(c.x, c.y)
        current = { x: c.x, y: c.y }
        break
      }
      case 'Z':
        if (start) current = start
        break
    }
  }
  return any ? { minX, minY, maxX, maxY } : null
}

/**
 * A filled, axis-aligned rectangle that covers nearly the whole page is a background, not a line.
 * Paint kind and shape both matter: a large stroked frame or a diagonal line spanning the page has
 * a large bounding box but is real pattern geometry.
 */
function isBackgroundRect(
  commands: readonly PathCommand[],
  pageArea: number,
  kind: PaintKind
): boolean {
  if (kind !== 'fill') return false
  const bounds = rectangleBounds(commands)
  if (!bounds) return false
  return (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY) >= pageArea * 0.9
}

/** The bounds when `commands` describe axis-aligned rectangle corners, else null. */
function rectangleBounds(commands: readonly PathCommand[]): Bounds | null {
  const points: Array<{ readonly x: number; readonly y: number }> = []
  for (const command of commands) {
    switch (command.op) {
      case 'M':
        if (points.length > 0) return null
        points.push({ x: command.x, y: command.y })
        break
      case 'L':
        points.push({ x: command.x, y: command.y })
        break
      case 'Z':
        break
      default:
        return null
    }
  }

  if (points.length === 5) {
    const first = points[0]
    const last = points[4]
    if (!first || !last || first.x !== last.x || first.y !== last.y) return null
    points.pop()
  }
  if (points.length !== 4) return null

  const xs = [...new Set(points.map((point) => point.x))]
  const ys = [...new Set(points.map((point) => point.y))]
  if (xs.length !== 2 || ys.length !== 2) return null
  const corners = new Set(points.map((point) => `${point.x},${point.y}`))
  if (corners.size !== 4) return null

  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys)
  }
}

/**
 * Walk an operator list and return the paths to stroke, in device space.
 *
 * @param viewport the page viewport transform (user space → device pixels)
 */
export function extractOutline(
  fnArray: ArrayLike<number>,
  argsArray: ArrayLike<unknown>,
  viewport: Matrix,
  options: ExtractOptions = {}
): ExtractedPath[] {
  const strokeFills = options.strokeFills ?? true
  const pageArea = (options.pageWidthPx ?? 0) * (options.pageHeightPx ?? 0)

  const paths: ExtractedPath[] = []
  const stack: Matrix[] = []
  const ocStack: (OptionalContent | null)[] = []
  let ctm: Matrix = IDENTITY
  let currentOc: OptionalContent | null = null

  for (let i = 0; i < fnArray.length; i += 1) {
    const op = fnArray[i]
    const args = argsArray[i]

    switch (op) {
      case PDF_OPS.save:
        stack.push(ctm)
        break

      case PDF_OPS.restore:
        ctm = stack.pop() ?? IDENTITY
        break

      case PDF_OPS.transform: {
        const m = asMatrix(args)
        if (m) ctm = multiply(ctm, m)
        break
      }

      case PDF_OPS.beginMarkedContentProps: {
        ocStack.push(currentOc)
        const tag = Array.isArray(args) ? args[0] : null
        const properties = Array.isArray(args) ? args[1] : null
        if (
          tag === 'OC' &&
          properties !== null &&
          typeof properties === 'object' &&
          !Array.isArray(properties)
        ) {
          currentOc = properties as OptionalContent
        }
        break
      }

      case PDF_OPS.beginMarkedContent:
        ocStack.push(currentOc)
        break

      case PDF_OPS.endMarkedContent:
        currentOc = ocStack.pop() ?? null
        break

      case PDF_OPS.paintFormXObjectBegin: {
        stack.push(ctm)
        const m = Array.isArray(args) ? asMatrix(args[0]) : null
        if (m) ctm = multiply(ctm, m)
        break
      }

      case PDF_OPS.paintFormXObjectEnd:
        ctm = stack.pop() ?? IDENTITY
        break

      case PDF_OPS.constructPath: {
        const { paintOp, buffer } = constructPathParts(args)
        const kind = paintKind(paintOp)
        if (!kind) break
        if (kind === 'fill' && !strokeFills) break
        if (!buffer || buffer.length === 0) break

        const commands = commandsFromBuffer(buffer, multiply(viewport, ctm))
        if (commands.length === 0) break
        if (pageArea > 0 && isBackgroundRect(commands, pageArea, kind)) break

        paths.push(currentOc ? { paint: kind, commands, oc: currentOc } : { paint: kind, commands })
        break
      }

      default:
        break
    }
  }

  return paths
}
