/**
 * SVG ingest.
 *
 * An SVG is already outlines, so it is normalised into the exact `PageOutline` the PDF path
 * produces: device-space stroke commands plus the physical size of the drawing. Nothing here
 * touches the DOM, a canvas or the network — a bytes-in, outline-out pure module — so the same
 * code runs in the browser and in Node tests.
 *
 * The supported subset is the one sewing patterns actually use: `path` with every SVG command,
 * the basic shapes, nested groups with `transform`, `display`/`visibility`, and a `viewBox`.
 * Things that would make a 1:1 cast a lie are refused rather than guessed: a document whose only
 * content is a raster `<image>` has no vector outlines to cast.
 *
 * No file, frame or setting is written anywhere; the parsed outline is handed straight to the
 * cast, like the PDF path.
 */

import { clipToPage } from './assemble'
import { IDENTITY, applyMatrix, multiply, type ExtractedPath, type Matrix, type PathCommand } from './outline'
import type { PageOutline } from './pdf'

export class SvgError extends Error {
  constructor(
    message: string,
    readonly reason: 'malformed' | 'raster-only' | 'no-geometry' | 'no-size'
  ) {
    super(message)
    this.name = 'SvgError'
  }
}

export interface SvgOpenOptions {
  /** Pixels per inch used when the document has no physical units. Default 96. */
  readonly dpi?: number
  /** Longest side of the rendered drawing, in device pixels. Default 1600. */
  readonly maxDimension?: number
}

export interface SvgOutline extends PageOutline {
  /** True when width/height were unitless or px, so the person may choose a DPI. */
  readonly unitless: boolean
  /** The DPI actually used for a unitless document. */
  readonly usedDpi: number
}

interface XmlNode {
  readonly tag: string
  readonly attrs: Readonly<Record<string, string>>
  readonly children: XmlNode[]
}

function attrName(name: string): string {
  const i = name.indexOf(':')
  return i >= 0 ? name.slice(i + 1) : name
}

function tagName(name: string): string {
  return attrName(name).toLowerCase()
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, entity: string) => {
    switch (entity.toLowerCase()) {
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      case 'quot': return '"'
      case 'apos': return "'"
      default: {
        const hex = entity[1] === 'x' || entity[1] === 'X'
        const code = Number.parseInt(hex ? entity.slice(2) : entity.slice(1), hex ? 16 : 10)
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : whole
      }
    }
  })
}

/** A small, strict XML reader for SVG. It keeps elements and attributes; text is not needed. */
function parseXml(text: string): XmlNode {
  const root: XmlNode = { tag: '#document', attrs: {}, children: [] }
  const stack: XmlNode[] = [root]
  let i = 0

  const malformed = (message: string): never => {
    throw new SvgError(message, 'malformed')
  }

  while (i < text.length) {
    const lt = text.indexOf('<', i)
    if (lt < 0) break

    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4)
      if (end < 0) malformed('The SVG has an unclosed comment.')
      i = end + 3
      continue
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9)
      if (end < 0) malformed('The SVG has an unclosed CDATA section.')
      i = end + 3
      continue
    }
    if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt + 2)
      if (end < 0) malformed('The SVG has an unclosed declaration.')
      i = end + 2
      continue
    }
    if (text.startsWith('<!', lt)) {
      const end = text.indexOf('>', lt + 2)
      if (end < 0) malformed('The SVG has an unclosed declaration.')
      i = end + 1
      continue
    }
    if (text.startsWith('</', lt)) {
      const gt = text.indexOf('>', lt + 2)
      if (gt < 0) malformed('The SVG has an unclosed tag.')
      const name = tagName(text.slice(lt + 2, gt).trim())
      const open = stack.pop()
      if (!open || open.tag === '#document' || open.tag !== name) {
        malformed('The SVG has mismatched tags.')
      }
      i = gt + 1
      continue
    }

    let j = lt + 1
    let name = ''
    while (j < text.length && !/[\s/>]/.test(text[j] ?? '')) {
      name += text[j]
      j += 1
    }
    if (!name) malformed('The SVG has an empty tag.')

    const attrs: Record<string, string> = {}
    let selfClosing = false
    while (j < text.length) {
      while (j < text.length && /\s/.test(text[j] ?? '')) j += 1
      if (j >= text.length) malformed('The SVG has an unclosed tag.')
      if (text[j] === '/') {
        selfClosing = true
        j += 1
        while (j < text.length && /\s/.test(text[j] ?? '')) j += 1
        if (text[j] !== '>') malformed('The SVG has a malformed self-closing tag.')
        j += 1
        break
      }
      if (text[j] === '>') {
        j += 1
        break
      }

      let an = ''
      while (j < text.length && !/[\s=/>]/.test(text[j] ?? '')) {
        an += text[j]
        j += 1
      }
      if (!an) malformed('The SVG has a malformed attribute.')
      while (j < text.length && /\s/.test(text[j] ?? '')) j += 1
      let av = ''
      if (text[j] === '=') {
        j += 1
        while (j < text.length && /\s/.test(text[j] ?? '')) j += 1
        const quote = text[j]
        if (quote === '"' || quote === "'") {
          j += 1
          const end = text.indexOf(quote, j)
          if (end < 0) malformed('The SVG has an unterminated attribute value.')
          av = text.slice(j, end)
          j = end + 1
        } else {
          while (j < text.length && !/[\s>]/.test(text[j] ?? '')) {
            av += text[j]
            j += 1
          }
        }
      }
      attrs[attrName(an)] = decodeEntities(av)
    }

    const node: XmlNode = { tag: tagName(name), attrs, children: [] }
    stack[stack.length - 1]?.children.push(node)
    if (!selfClosing) stack.push(node)
    i = j
  }

  if (stack.length !== 1) malformed('The SVG has an unclosed tag.')
  return root.children.find((child) => child.tag === 'svg') ?? root
}

interface SvgLength {
  readonly value: number
  readonly unit: string
  readonly physical: boolean
}

function svgLength(raw: string | undefined): SvgLength | null {
  if (!raw) return null
  const match = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)\s*([a-zA-Z%]*)\s*$/.exec(raw)
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isFinite(value)) return null
  const unit = (match[2] ?? '').toLowerCase()
  return { value, unit, physical: unit !== '' && unit !== 'px' && unit !== '%' }
}

function lengthToMm(length: SvgLength, dpi: number): number | null {
  switch (length.unit) {
    case '':
    case 'px': return length.value * 25.4 / dpi
    case 'mm': return length.value
    case 'cm': return length.value * 10
    case 'in': return length.value * 25.4
    case 'pt': return length.value * 25.4 / 72
    case 'pc': return length.value * 25.4 / 6
    case 'q': return length.value * 0.25
    default: return null
  }
}

/** CSS px for a length, at the fixed 96 px/in that defines a CSS pixel. */
function lengthToPx(length: SvgLength): number | null {
  switch (length.unit) {
    case '':
    case 'px': return length.value
    case 'mm': return length.value * 96 / 25.4
    case 'cm': return length.value * 10 * 96 / 25.4
    case 'in': return length.value * 96
    case 'pt': return length.value * 96 / 72
    case 'pc': return length.value * 16
    case 'q': return length.value * 0.25 * 96 / 25.4
    default: return null
  }
}

interface ViewBox {
  readonly minX: number
  readonly minY: number
  readonly w: number
  readonly h: number
}

function viewBox(raw: string | undefined): ViewBox | null {
  if (!raw) return null
  const parts = raw.trim().split(/[\s,]+/).map(Number)
  if (parts.length !== 4 || parts.some((v) => !Number.isFinite(v))) return null
  const [minX = 0, minY = 0, w = 0, h = 0] = parts
  return w > 0 && h > 0 ? { minX, minY, w, h } : null
}

interface PreserveAspectRatio {
  readonly none: boolean
  readonly slice: boolean
  readonly alignX: 0 | 0.5 | 1
  readonly alignY: 0 | 0.5 | 1
}

/** Root `preserveAspectRatio`: default xMidYMid meet, with `none` and slice/align tokens. */
function preserveAspectRatio(raw: string | undefined): PreserveAspectRatio {
  const parts = (raw ?? '').trim().split(/\s+/).filter(Boolean)
  const align = parts[0] ?? 'xMidYMid'
  if (align.toLowerCase() === 'none') {
    return { none: true, slice: false, alignX: 0.5, alignY: 0.5 }
  }
  const match = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/i.exec(align)
  const x = match?.[1]?.toLowerCase()
  const y = match?.[2]?.toLowerCase()
  return {
    none: false,
    slice: (parts[1] ?? '').toLowerCase() === 'slice',
    alignX: x === 'min' ? 0 : x === 'max' ? 1 : 0.5,
    alignY: y === 'min' ? 0 : y === 'max' ? 1 : 0.5
  }
}

function parseTransform(raw: string): Matrix {
  let result: Matrix = IDENTITY
  const re = /([a-zA-Z]+)\s*\(([^)]*)\)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(raw)) !== null) {
    const name = (match[1] ?? '').toLowerCase()
    const nums = (match[2] ?? '').split(/[\s,]+/).filter(Boolean).map(Number)
    let part: Matrix = IDENTITY
    switch (name) {
      case 'matrix':
        if (nums.length >= 6) {
          part = [nums[0] ?? 1, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 1, nums[4] ?? 0, nums[5] ?? 0]
        }
        break
      case 'translate':
        part = [1, 0, 0, 1, nums[0] ?? 0, nums[1] ?? 0]
        break
      case 'scale': {
        const sx = nums[0] ?? 1
        part = [sx, 0, 0, nums[1] ?? sx, 0, 0]
        break
      }
      case 'rotate': {
        const angle = (nums[0] ?? 0) * Math.PI / 180
        const rotation: Matrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0]
        const cx = nums[1] ?? 0
        const cy = nums[2] ?? 0
        part = cx !== 0 || cy !== 0
          ? multiply(multiply([1, 0, 0, 1, cx, cy], rotation), [1, 0, 0, 1, -cx, -cy])
          : rotation
        break
      }
      case 'skewx':
        part = [1, 0, Math.tan((nums[0] ?? 0) * Math.PI / 180), 1, 0, 0]
        break
      case 'skewy':
        part = [1, Math.tan((nums[0] ?? 0) * Math.PI / 180), 0, 1, 0, 0]
        break
      default:
        continue
    }
    result = multiply(result, part)
  }
  return result
}

/** Sample an elliptical arc into line segments, using the SVG endpoint-to-centre form. */
function arcPoints(
  x1: number, y1: number,
  rx: number, ry: number,
  angleDeg: number,
  large: boolean,
  sweep: boolean,
  x2: number, y2: number
): Array<readonly [number, number]> {
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x2, y2]]
  rx = Math.abs(rx)
  ry = Math.abs(ry)
  const phi = angleDeg * Math.PI / 180
  const cosP = Math.cos(phi)
  const sinP = Math.sin(phi)
  const halfX = (x1 - x2) / 2
  const halfY = (y1 - y2) / 2
  const x1p = cosP * halfX + sinP * halfY
  const y1p = -sinP * halfX + cosP * halfY
  let rx2 = rx * rx
  let ry2 = ry * ry
  const x1p2 = x1p * x1p
  const y1p2 = y1p * y1p
  const lambda = x1p2 / rx2 + y1p2 / ry2
  if (lambda > 1) {
    const scale = Math.sqrt(lambda)
    rx *= scale
    ry *= scale
    rx2 = rx * rx
    ry2 = ry * ry
  }
  const numerator = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2)
  const denominator = rx2 * y1p2 + ry2 * x1p2
  const coefficient = denominator === 0 ? 0 : Math.sqrt(numerator / denominator) * (large === sweep ? -1 : 1)
  const cxp = coefficient * rx * y1p / ry
  const cyp = -coefficient * ry * x1p / rx
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2
  const theta1 = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx)
  let delta = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx) - theta1
  if (!sweep && delta > 0) delta -= 2 * Math.PI
  if (sweep && delta < 0) delta += 2 * Math.PI
  const steps = Math.max(4, Math.ceil(Math.abs(delta) / (Math.PI / 24)))
  const points: Array<readonly [number, number]> = []
  for (let k = 1; k <= steps; k += 1) {
    const theta = theta1 + delta * k / steps
    const xt = rx * Math.cos(theta)
    const yt = ry * Math.sin(theta)
    points.push([cosP * xt - sinP * yt + cx, sinP * xt + cosP * yt + cy])
  }
  return points
}

function parsePathData(data: string): PathCommand[] {
  const tokens = data.match(/[a-zA-Z]|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []
  const commands: PathCommand[] = []
  let i = 0
  let cx = 0
  let cy = 0
  let startX = 0
  let startY = 0
  let lastCubic: readonly [number, number] | null = null
  let lastQuad: readonly [number, number] | null = null
  let current = ''

  const next = (): number => Number(tokens[i++] ?? 0)
  const nextFlag = (): boolean => {
    const token = tokens[i] ?? '0'
    if (token.length > 1 && (token[0] === '0' || token[0] === '1')) {
      tokens[i] = token.slice(1)
      return token[0] === '1'
    }
    i += 1
    return Number(token) !== 0
  }
  const bad = (): never => {
    throw new SvgError('The SVG path has an unknown command.', 'malformed')
  }

  while (i < tokens.length) {
    const token = tokens[i] ?? ''
    if (/^[a-zA-Z]$/.test(token)) {
      current = token
      i += 1
      const upper = current.toUpperCase()
      if (upper === 'Z') {
        commands.push({ op: 'Z' })
        cx = startX
        cy = startY
        lastCubic = null
        lastQuad = null
        continue
      }
      if (!'MLHVCSQTA'.includes(upper)) bad()
    }
    const upper = current.toUpperCase()
    if (!upper) bad()
    const relative = current !== upper
    const ox = relative ? cx : 0
    const oy = relative ? cy : 0

    switch (upper) {
      case 'M': {
        const x = next() + ox
        const y = next() + oy
        commands.push({ op: 'M', x, y })
        cx = x
        cy = y
        startX = x
        startY = y
        lastCubic = null
        lastQuad = null
        current = relative ? 'l' : 'L'
        break
      }
      case 'L': {
        const x = next() + ox
        const y = next() + oy
        commands.push({ op: 'L', x, y })
        cx = x
        cy = y
        lastCubic = null
        lastQuad = null
        break
      }
      case 'H': {
        const x = next() + ox
        commands.push({ op: 'L', x, y: cy })
        cx = x
        lastCubic = null
        lastQuad = null
        break
      }
      case 'V': {
        const y = next() + oy
        commands.push({ op: 'L', x: cx, y })
        cy = y
        lastCubic = null
        lastQuad = null
        break
      }
      case 'C': {
        const x1 = next() + ox
        const y1 = next() + oy
        const x2 = next() + ox
        const y2 = next() + oy
        const x = next() + ox
        const y = next() + oy
        commands.push({ op: 'C', x1, y1, x2, y2, x, y })
        lastCubic = [x2, y2]
        lastQuad = null
        cx = x
        cy = y
        break
      }
      case 'S': {
        const x2 = next() + ox
        const y2 = next() + oy
        const x = next() + ox
        const y = next() + oy
        const x1 = lastCubic ? 2 * cx - lastCubic[0] : cx
        const y1 = lastCubic ? 2 * cy - lastCubic[1] : cy
        commands.push({ op: 'C', x1, y1, x2, y2, x, y })
        lastCubic = [x2, y2]
        lastQuad = null
        cx = x
        cy = y
        break
      }
      case 'Q': {
        const x1 = next() + ox
        const y1 = next() + oy
        const x = next() + ox
        const y = next() + oy
        commands.push({ op: 'Q', x1, y1, x, y })
        lastQuad = [x1, y1]
        lastCubic = null
        cx = x
        cy = y
        break
      }
      case 'T': {
        const x = next() + ox
        const y = next() + oy
        const x1: number = lastQuad ? 2 * cx - lastQuad[0] : cx
        const y1: number = lastQuad ? 2 * cy - lastQuad[1] : cy
        commands.push({ op: 'Q', x1, y1, x, y })
        lastQuad = [x1, y1]
        lastCubic = null
        cx = x
        cy = y
        break
      }
      case 'A': {
        const rx = next()
        const ry = next()
        const angle = next()
        const large = nextFlag()
        const sweep = nextFlag()
        const x = next() + ox
        const y = next() + oy
        for (const point of arcPoints(cx, cy, rx, ry, angle, large, sweep, x, y)) {
          commands.push({ op: 'L', x: point[0], y: point[1] })
        }
        cx = x
        cy = y
        lastCubic = null
        lastQuad = null
        break
      }
      default:
        bad()
    }
  }
  return commands
}

const KAPPA = 0.5522847498307936

function ellipseCommands(cx: number, cy: number, rx: number, ry: number): PathCommand[] {
  if (rx <= 0 || ry <= 0) return []
  const ox = KAPPA * rx
  const oy = KAPPA * ry
  return [
    { op: 'M', x: cx + rx, y: cy },
    { op: 'C', x1: cx + rx, y1: cy + oy, x2: cx + ox, y2: cy + ry, x: cx, y: cy + ry },
    { op: 'C', x1: cx - ox, y1: cy + ry, x2: cx - rx, y2: cy + oy, x: cx - rx, y: cy },
    { op: 'C', x1: cx - rx, y1: cy - oy, x2: cx - ox, y2: cy - ry, x: cx, y: cy - ry },
    { op: 'C', x1: cx + ox, y1: cy - ry, x2: cx + rx, y2: cy - oy, x: cx + rx, y: cy },
    { op: 'Z' }
  ]
}

function numberAttr(attrs: Readonly<Record<string, string>>, name: string, fallback = 0): number {
  const raw = attrs[name]
  if (raw === undefined) return fallback
  const length = svgLength(raw)
  if (!length) return fallback
  const value = lengthToPx(length)
  return value !== null && Number.isFinite(value) ? value : fallback
}

function geometryOf(node: XmlNode): PathCommand[] {
  const a = node.attrs
  switch (node.tag) {
    case 'path':
      return parsePathData(a['d'] ?? '')
    case 'line':
      return [
        { op: 'M', x: numberAttr(a, 'x1'), y: numberAttr(a, 'y1') },
        { op: 'L', x: numberAttr(a, 'x2'), y: numberAttr(a, 'y2') }
      ]
    case 'rect': {
      const x = numberAttr(a, 'x')
      const y = numberAttr(a, 'y')
      const w = numberAttr(a, 'width')
      const h = numberAttr(a, 'height')
      if (w <= 0 || h <= 0) return []
      return [
        { op: 'M', x, y },
        { op: 'L', x: x + w, y },
        { op: 'L', x: x + w, y: y + h },
        { op: 'L', x, y: y + h },
        { op: 'Z' }
      ]
    }
    case 'circle':
      return ellipseCommands(numberAttr(a, 'cx'), numberAttr(a, 'cy'), numberAttr(a, 'r'), numberAttr(a, 'r'))
    case 'ellipse':
      return ellipseCommands(numberAttr(a, 'cx'), numberAttr(a, 'cy'), numberAttr(a, 'rx'), numberAttr(a, 'ry'))
    case 'polyline':
    case 'polygon': {
      const nums = (a['points'] ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number)
      if (nums.length < 4 || nums.length % 2 !== 0 || nums.some((v) => !Number.isFinite(v))) return []
      const commands: PathCommand[] = [{ op: 'M', x: nums[0] ?? 0, y: nums[1] ?? 0 }]
      for (let i = 2; i < nums.length; i += 2) {
        commands.push({ op: 'L', x: nums[i] ?? 0, y: nums[i + 1] ?? 0 })
      }
      if (node.tag === 'polygon') commands.push({ op: 'Z' })
      return commands
    }
    default:
      return []
  }
}

function transformCommands(commands: readonly PathCommand[], matrix: Matrix): PathCommand[] {
  return commands.map((command): PathCommand => {
    switch (command.op) {
      case 'M':
      case 'L': {
        const [x, y] = applyMatrix(matrix, command.x, command.y)
        return { op: command.op, x, y }
      }
      case 'C': {
        const [x1, y1] = applyMatrix(matrix, command.x1, command.y1)
        const [x2, y2] = applyMatrix(matrix, command.x2, command.y2)
        const [x, y] = applyMatrix(matrix, command.x, command.y)
        return { op: 'C', x1, y1, x2, y2, x, y }
      }
      case 'Q': {
        const [x1, y1] = applyMatrix(matrix, command.x1, command.y1)
        const [x, y] = applyMatrix(matrix, command.x, command.y)
        return { op: 'Q', x1, y1, x, y }
      }
      case 'Z':
        return command
    }
  })
}

function styleValue(style: string, key: string): string | null {
  for (const declaration of style.split(';')) {
    const [name, value] = declaration.split(':')
    if (name?.trim() === key) return value?.trim() ?? null
  }
  return null
}

/** Elements whose contents are definitions, not things to draw on the cloth. */
const SKIP_TAGS = new Set([
  'defs', 'clippath', 'mask', 'pattern', 'marker', 'symbol', 'metadata', 'style', 'title', 'desc'
])

interface CollectState {
  readonly paths: ExtractedPath[]
  imageCount: number
}

function collect(node: XmlNode, parent: Matrix, state: CollectState): void {
  if (SKIP_TAGS.has(node.tag)) return
  const style = node.attrs['style'] ?? ''
  if (node.attrs['display']?.trim() === 'none' || styleValue(style, 'display') === 'none') return
  if (node.attrs['visibility']?.trim() === 'hidden' || styleValue(style, 'visibility') === 'hidden') return

  const rawTransform = node.attrs['transform']
  const matrix = rawTransform ? multiply(parent, parseTransform(rawTransform)) : parent

  if (node.tag === 'image') {
    state.imageCount += 1
    return
  }

  const commands = geometryOf(node)
  if (commands.length > 0) {
    state.paths.push({ paint: 'stroke', commands: transformCommands(commands, matrix) })
  }
  for (const child of node.children) collect(child, matrix, state)
}

/**
 * Parse SVG text into the same outline a PDF page produces, at its real physical size.
 *
 * A unitless or px document is sized at 96 dpi unless the caller chooses another DPI; the
 * returned `unitless` flag lets the UI offer that choice. A document with no vector geometry is
 * refused with a readable message rather than casting an empty or raster-only sheet.
 */
export function outlineSvg(text: string, options: SvgOpenOptions = {}): SvgOutline {
  const dpi = options.dpi !== undefined && options.dpi > 0 ? options.dpi : 96
  const maxDimension = options.maxDimension ?? 1600
  const root = parseXml(text)

  const width = svgLength(root.attrs['width'])
  const height = svgLength(root.attrs['height'])
  const box = viewBox(root.attrs['viewBox'])
  const preserve = preserveAspectRatio(root.attrs['preserveAspectRatio'])

  const declaredWidthMm = width ? lengthToMm(width, dpi) : null
  const declaredHeightMm = height ? lengthToMm(height, dpi) : null
  // One absolute side plus a viewBox gives both sides: the missing one follows the viewBox's
  // aspect ratio, exactly like a replaced element with an intrinsic ratio in a browser.
  const deriveHeight =
    box !== null &&
    height === null &&
    width?.physical === true &&
    declaredWidthMm !== null &&
    declaredWidthMm > 0
  const deriveWidth =
    box !== null &&
    !deriveHeight &&
    width === null &&
    height?.physical === true &&
    declaredHeightMm !== null &&
    declaredHeightMm > 0
  const widthAttrMm =
    declaredWidthMm ??
    (deriveWidth && declaredHeightMm !== null && box
      ? declaredHeightMm * (box.w / box.h)
      : null)
  const heightAttrMm =
    declaredHeightMm ??
    (deriveHeight && declaredWidthMm !== null && box
      ? declaredWidthMm * (box.h / box.w)
      : null)
  const derivedDimension = deriveHeight || deriveWidth
  const unitless =
    !derivedDimension && (!width || !height || !width.physical || !height.physical)
  let widthMm: number
  let heightMm: number
  let widthPx: number
  let heightPx: number
  let base: Matrix
  let clip: { left: number; top: number; right: number; bottom: number } | null = null

  if (
    box &&
    widthAttrMm !== null &&
    heightAttrMm !== null &&
    widthAttrMm > 0 &&
    heightAttrMm > 0
  ) {
    // The viewport is the declared physical page, whatever the viewBox aspect ratio is.
    widthMm = widthAttrMm
    heightMm = heightAttrMm
    const pxPerMm = maxDimension / Math.max(widthMm, heightMm)
    widthPx = widthMm * pxPerMm
    heightPx = heightMm * pxPerMm

    if (preserve.none) {
      // Non-uniform scale: the viewBox fills the page exactly.
      const sx = (widthMm / box.w) * pxPerMm
      const sy = (heightMm / box.h) * pxPerMm
      base = [sx, 0, 0, sy, -box.minX * sx, -box.minY * sy]
    } else {
      const sx = widthMm / box.w
      const sy = heightMm / box.h
      const scale = preserve.slice ? Math.max(sx, sy) : Math.min(sx, sy)
      const offsetX = (widthMm - box.w * scale) * preserve.alignX
      const offsetY = (heightMm - box.h * scale) * preserve.alignY
      const pxPerUnit = scale * pxPerMm
      base = [
        pxPerUnit, 0, 0, pxPerUnit,
        (offsetX - box.minX * scale) * pxPerMm,
        (offsetY - box.minY * scale) * pxPerMm
      ]
      if (preserve.slice) {
        clip = { left: 0, top: 0, right: widthPx, bottom: heightPx }
      }
    }
  } else {
    const view = box ?? {
      minX: 0,
      minY: 0,
      w: width ? lengthToPx(width) ?? width.value : 100,
      h: height ? lengthToPx(height) ?? height.value : 100
    }
    if (!(view.w > 0 && view.h > 0)) {
      throw new SvgError('This SVG has no usable page size.', 'no-size')
    }

    const mmPerUser = 25.4 / dpi
    widthMm = view.w * mmPerUser
    heightMm = view.h * mmPerUser
    const renderScale = maxDimension / Math.max(view.w, view.h)
    widthPx = view.w * renderScale
    heightPx = view.h * renderScale
    base = [
      renderScale, 0, 0, renderScale,
      -view.minX * renderScale, -view.minY * renderScale
    ]
  }

  const state: CollectState = { paths: [], imageCount: 0 }
  collect(root, base, state)
  const paths = clip ? clipToPage(state.paths, clip) : state.paths

  if (paths.length === 0) {
    if (state.imageCount > 0) {
      throw new SvgError(
        'This SVG only contains an embedded picture. Patterncast needs vector outlines to cast at 1:1.',
        'raster-only'
      )
    }
    throw new SvgError('This SVG has no lines to cast.', 'no-geometry')
  }

  return {
    widthPx,
    heightPx,
    widthMm,
    heightMm,
    paths,
    unitless,
    usedDpi: dpi
  }
}
