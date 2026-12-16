import { commandBounds, type ExtractedPath, type PathCommand } from './outline'
import { PAPER_SIZES, type PaperId } from './sheet'
import { INCH_MM, type UnitSystem } from './units'

export type GuideId = 'grid' | 'border' | 'paper' | 'wrongSide'

export const GUIDE_IDS: readonly GuideId[] = ['grid', 'border', 'paper', 'wrongSide']

export const GUIDE_LABELS: Readonly<Record<GuideId, string>> = {
  grid: 'Grid',
  border: 'Pattern border',
  paper: 'Paper sheet',
  wrongSide: 'Wrong side'
}

export function gridSpacingMm(unit: UnitSystem): number {
  return unit === 'metric' ? 10 : INCH_MM
}

export function wrongSideSpacingMm(unit: UnitSystem): number {
  return gridSpacingMm(unit) / 2
}

export interface GuideOptions {
  readonly grid: boolean
  readonly border: boolean
  readonly paper: boolean
  readonly wrongSide: boolean
  readonly unit: UnitSystem
  readonly paperId: PaperId
  readonly widthPx: number
  readonly heightPx: number
  readonly mmPerPx: number
  readonly paths: readonly ExtractedPath[]
  readonly mirrored: boolean
}

export interface GuidePaths {
  readonly grid: readonly PathCommand[]
  readonly border: readonly PathCommand[]
  readonly paper: readonly PathCommand[]
  readonly wrongSide: readonly PathCommand[]
}

const EMPTY: GuidePaths = { grid: [], border: [], paper: [], wrongSide: [] }

function rectangle(minX: number, minY: number, maxX: number, maxY: number): PathCommand[] {
  return [
    { op: 'M', x: minX, y: minY },
    { op: 'L', x: maxX, y: minY },
    { op: 'L', x: maxX, y: maxY },
    { op: 'L', x: minX, y: maxY },
    { op: 'Z' }
  ]
}

export function patternBounds(paths: readonly ExtractedPath[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let any = false
  for (const path of paths) {
    const bounds = commandBounds(path.commands)
    if (!bounds) continue
    any = true
    minX = Math.min(minX, bounds.minX)
    minY = Math.min(minY, bounds.minY)
    maxX = Math.max(maxX, bounds.maxX)
    maxY = Math.max(maxY, bounds.maxY)
  }
  return any ? { minX, minY, maxX, maxY } : null
}

export function buildGuides(options: GuideOptions): GuidePaths {
  const { widthPx, heightPx, mmPerPx, paths } = options
  if (!Number.isFinite(widthPx) || !Number.isFinite(heightPx) || widthPx <= 0 || heightPx <= 0) {
    return EMPTY
  }
  if (!Number.isFinite(mmPerPx) || mmPerPx <= 0) return EMPTY

  const pxPerMm = 1 / mmPerPx
  const guides: Record<GuideId, PathCommand[]> = {
    grid: [],
    border: [],
    paper: [],
    wrongSide: []
  }

  if (options.grid) {
    const spacing = gridSpacingMm(options.unit) * pxPerMm
    if (Number.isFinite(spacing) && spacing > 0) {
      for (let x = spacing; x < widthPx; x += spacing) {
        guides.grid.push({ op: 'M', x, y: 0 }, { op: 'L', x, y: heightPx })
      }
      for (let y = spacing; y < heightPx; y += spacing) {
        guides.grid.push({ op: 'M', x: 0, y }, { op: 'L', x: widthPx, y })
      }
    }
  }

  const bounds = patternBounds(paths)
  if (options.border && bounds) {
    guides.border = rectangle(bounds.minX, bounds.minY, bounds.maxX, bounds.maxY)
  }

  if (options.paper) {
    const size = PAPER_SIZES[options.paperId]
    guides.paper = rectangle(0, 0, size.widthMm * pxPerMm, size.heightMm * pxPerMm)
  }

  if (options.wrongSide && options.mirrored && bounds) {
    const spacing = wrongSideSpacingMm(options.unit) * pxPerMm
    if (Number.isFinite(spacing) && spacing > 0) {
      for (let x = bounds.minX + spacing / 2; x < bounds.maxX; x += spacing) {
        for (let y = bounds.minY + spacing / 2; y < bounds.maxY; y += spacing) {
          guides.wrongSide.push({ op: 'M', x, y }, { op: 'L', x: x + 0.001, y })
        }
      }
    }
  }

  return guides
}
