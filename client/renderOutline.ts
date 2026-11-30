import type { ExtractedPath, PathCommand } from './outline'

/** Build a `Path2D` from device-space commands. */
export function pathFromCommands(commands: readonly PathCommand[]): Path2D {
  const path = new Path2D()
  for (const c of commands) {
    switch (c.op) {
      case 'M':
        path.moveTo(c.x, c.y)
        break
      case 'L':
        path.lineTo(c.x, c.y)
        break
      case 'C':
        path.bezierCurveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y)
        break
      case 'Q':
        path.quadraticCurveTo(c.x1, c.y1, c.x, c.y)
        break
      case 'Z':
        path.closePath()
        break
    }
  }
  return path
}

export interface RenderOutlineOptions {
  readonly lineWidth?: number
  readonly stroke?: string
  /** A fill behind the lines, or null for a transparent sheet (the overlay case). */
  readonly background?: string | null
  readonly devicePixelRatio?: number
}

/** Draw extracted paths onto a canvas sized `widthPx × heightPx` CSS pixels. */
export function renderOutline(
  canvas: HTMLCanvasElement,
  paths: readonly ExtractedPath[],
  widthPx: number,
  heightPx: number,
  options: RenderOutlineOptions = {}
): void {
  const ratio = options.devicePixelRatio ?? 1
  canvas.width = Math.max(1, Math.round(widthPx * ratio))
  canvas.height = Math.max(1, Math.round(heightPx * ratio))

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot draw the pattern.')

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, widthPx, heightPx)

  if (options.background) {
    ctx.fillStyle = options.background
    ctx.fillRect(0, 0, widthPx, heightPx)
  }

  ctx.strokeStyle = options.stroke ?? '#111827'
  ctx.lineWidth = options.lineWidth ?? 0.75
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  for (const path of paths) {
    ctx.stroke(pathFromCommands(path.commands))
  }
}
