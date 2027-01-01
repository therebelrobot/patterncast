import type { Layout } from './assemble'
import type { ExtractedPath, PaintKind, PathCommand } from './outline'
import type { Pattern } from './pattern'

/**
 * The one-shot pattern handoff from a desktop to the handheld.
 *
 * The message carries the assembled outline and the metadata the cast already uses — dimensions
 * and `mmPerPx` — so geometry stays in millimetres and no unit or locale preference travels with
 * it. It is session-only: sent once over the DTLS-encrypted data channel, acknowledged, and then
 * dropped from the desktop's memory. Nothing here touches storage.
 */

/** A handoff bigger than this is refused rather than risking a fragmented data-channel message. */
export const MAX_HANDOFF_BYTES = 256 * 1024

/** Bounds on the validated shape, so a hostile message cannot make the decoder loop forever. */
export const MAX_HANDOFF_PATHS = 20_000
export const MAX_HANDOFF_COMMANDS = 200_000

export interface HandoffOutline {
  readonly widthPx: number
  readonly heightPx: number
  readonly widthMm: number
  readonly heightMm: number
  readonly mmPerPx: number
  readonly paths: readonly ExtractedPath[]
}

export interface PatternHandoffMessage {
  readonly type: 'pattern'
  readonly pattern: {
    readonly name: string
    readonly pageCount: number
    readonly range: { readonly from: number; readonly to: number }
    readonly layout: Layout
    readonly outline: HandoffOutline
  }
}

export type HandoffResult =
  | { ok: true; pattern: Pattern }
  | { ok: false; reason: string }

export type HandoffReply =
  | { type: 'ack' }
  | { type: 'reject'; reason: string }

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function positive(value: unknown): value is number {
  return finite(value) && value > 0
}

function integerAtLeast(value: unknown, minimum: number): value is number {
  return finite(value) && Number.isInteger(value) && value >= minimum
}

/** Serialises a pattern for the data channel; throws if it is larger than the bound. */
export function encodePatternHandoff(pattern: Pattern): string {
  const message: PatternHandoffMessage = {
    type: 'pattern',
    pattern: {
      name: pattern.name,
      pageCount: pattern.pageCount,
      range: { from: pattern.range.from, to: pattern.range.to },
      layout: {
        columns: pattern.layout.columns,
        rows: pattern.layout.rows,
        order: pattern.layout.order,
        overlapMm: pattern.layout.overlapMm,
        align: pattern.layout.align
      },
      outline: {
        widthPx: pattern.outline.widthPx,
        heightPx: pattern.outline.heightPx,
        widthMm: pattern.outline.widthMm,
        heightMm: pattern.outline.heightMm,
        mmPerPx: pattern.outline.widthMm / pattern.outline.widthPx,
        // Optional-content metadata is not part of the cast and is deliberately dropped.
        paths: pattern.outline.paths.map((path) => ({
          paint: path.paint,
          commands: path.commands
        }))
      }
    }
  }
  const text = JSON.stringify(message)
  if (byteLength(text) > MAX_HANDOFF_BYTES) {
    throw new Error('The pattern is too large to send to the handheld.')
  }
  return text
}

function readCommand(value: unknown): PathCommand | null {
  if (!isRecord(value) || typeof value.op !== 'string') return null
  switch (value.op) {
    case 'M':
    case 'L':
      if (!finite(value.x) || !finite(value.y)) return null
      return { op: value.op, x: value.x, y: value.y }
    case 'C':
      if (
        !finite(value.x1) ||
        !finite(value.y1) ||
        !finite(value.x2) ||
        !finite(value.y2) ||
        !finite(value.x) ||
        !finite(value.y)
      ) {
        return null
      }
      return {
        op: 'C',
        x1: value.x1,
        y1: value.y1,
        x2: value.x2,
        y2: value.y2,
        x: value.x,
        y: value.y
      }
    case 'Q':
      if (!finite(value.x1) || !finite(value.y1) || !finite(value.x) || !finite(value.y)) {
        return null
      }
      return { op: 'Q', x1: value.x1, y1: value.y1, x: value.x, y: value.y }
    case 'Z':
      return { op: 'Z' }
    default:
      return null
  }
}

function readPath(value: unknown, commandBudget: { left: number }): ExtractedPath | null {
  if (!isRecord(value)) return null
  if (value.paint !== 'stroke' && value.paint !== 'fill') return null
  if (!Array.isArray(value.commands)) return null
  if (value.commands.length > commandBudget.left) return null
  commandBudget.left -= value.commands.length
  const commands: PathCommand[] = []
  for (const entry of value.commands) {
    const command = readCommand(entry)
    if (!command) return null
    commands.push(command)
  }
  return { paint: value.paint as PaintKind, commands }
}

function readLayout(value: unknown): Layout | null {
  if (!isRecord(value)) return null
  if (!integerAtLeast(value.columns, 1) || !integerAtLeast(value.rows, 1)) return null
  if (value.order !== 'row' && value.order !== 'column') return null
  if (value.align !== 'top' && value.align !== 'centre') return null
  if (!finite(value.overlapMm) || value.overlapMm < 0) return null
  return {
    columns: value.columns,
    rows: value.rows,
    order: value.order,
    overlapMm: value.overlapMm,
    align: value.align
  }
}

/**
 * Validates an untrusted handoff message. Anything malformed, oversized or inconsistent is
 * refused with a reason fit to show a person; the current pattern is never touched.
 */
export function decodePatternHandoff(raw: unknown): HandoffResult {
  if (typeof raw !== 'string') return { ok: false, reason: 'The message was not text.' }
  if (byteLength(raw) > MAX_HANDOFF_BYTES) {
    return { ok: false, reason: 'The pattern is too large for a handoff.' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'The message was not readable.' }
  }
  if (!isRecord(parsed) || parsed.type !== 'pattern') {
    return { ok: false, reason: 'The message was not a pattern handoff.' }
  }
  const pattern = parsed.pattern
  if (!isRecord(pattern)) return { ok: false, reason: 'The handoff had no pattern.' }
  if (typeof pattern.name !== 'string' || pattern.name.length > 512) {
    return { ok: false, reason: 'The pattern had no usable name.' }
  }
  if (!integerAtLeast(pattern.pageCount, 1)) {
    return { ok: false, reason: 'The pattern page count was not valid.' }
  }
  if (!isRecord(pattern.range)) return { ok: false, reason: 'The pattern page range was missing.' }
  const from = pattern.range.from
  const to = pattern.range.to
  if (!integerAtLeast(from, 1) || !integerAtLeast(to, 1) || from > to || to > pattern.pageCount) {
    return { ok: false, reason: 'The pattern page range was not valid.' }
  }
  const layout = readLayout(pattern.layout)
  if (!layout) return { ok: false, reason: 'The pattern layout was not valid.' }

  if (!isRecord(pattern.outline)) return { ok: false, reason: 'The pattern outline was missing.' }
  const outline = pattern.outline
  if (
    !positive(outline.widthPx) ||
    !positive(outline.heightPx) ||
    !positive(outline.widthMm) ||
    !positive(outline.heightMm) ||
    !positive(outline.mmPerPx)
  ) {
    return { ok: false, reason: 'The pattern dimensions were not valid.' }
  }
  const expectedMmPerPx = outline.widthMm / outline.widthPx
  const tolerance = Math.max(1e-9, expectedMmPerPx * 1e-3)
  if (Math.abs(outline.mmPerPx - expectedMmPerPx) > tolerance) {
    return { ok: false, reason: 'The pattern scale did not match its dimensions.' }
  }
  if (!Array.isArray(outline.paths)) {
    return { ok: false, reason: 'The pattern had no drawing.' }
  }
  if (outline.paths.length > MAX_HANDOFF_PATHS) {
    return { ok: false, reason: 'The pattern had too many paths.' }
  }
  const budget = { left: MAX_HANDOFF_COMMANDS }
  const paths: ExtractedPath[] = []
  for (const entry of outline.paths) {
    const path = readPath(entry, budget)
    if (!path) return { ok: false, reason: 'The pattern drawing was not valid.' }
    paths.push(path)
  }

  return {
    ok: true,
    pattern: {
      name: pattern.name,
      pageCount: pattern.pageCount,
      range: { from, to },
      layout,
      outline: {
        widthPx: outline.widthPx,
        heightPx: outline.heightPx,
        widthMm: outline.widthMm,
        heightMm: outline.heightMm,
        paths
      }
    }
  }
}

export function encodeHandoffAck(): string {
  return JSON.stringify({ type: 'ack' } satisfies HandoffReply)
}

export function encodeHandoffReject(reason: string): string {
  return JSON.stringify({ type: 'reject', reason: reason.slice(0, 200) } satisfies HandoffReply)
}

/** Reads the handheld's reply on the desktop side. Anything else is ignored. */
export function readHandoffReply(raw: unknown): HandoffReply | null {
  if (typeof raw !== 'string') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  if (parsed.type === 'ack') return { type: 'ack' }
  if (parsed.type === 'reject') {
    return {
      type: 'reject',
      reason: typeof parsed.reason === 'string' ? parsed.reason.slice(0, 200) : 'The handheld could not use it.'
    }
  }
  return null
}
