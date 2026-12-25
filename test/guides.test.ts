import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildGuides,
  gridSpacingMm,
  GUIDE_IDS,
  patternBounds,
  wrongSideSpacingMm,
  type GuideOptions
} from '../client/guides'
import type { ExtractedPath } from '../client/outline'
import { PAPER_SIZES } from '../client/sheet'
import { INCH_MM } from '../client/units'

const path = (coords: readonly number[]): ExtractedPath => ({
  paint: 'stroke',
  commands: [
    { op: 'M', x: coords[0]!, y: coords[1]! },
    { op: 'L', x: coords[2]!, y: coords[3]! }
  ]
})

const options = (overrides: Partial<GuideOptions> = {}): GuideOptions => ({
  grid: false,
  border: false,
  paper: false,
  wrongSide: false,
  unit: 'imperial',
  paperId: 'letter',
  widthPx: 1000,
  heightPx: 2000,
  mmPerPx: 0.1,
  paths: [],
  mirrored: false,
  ...overrides
})

test('a grid square is an inch in imperial and a centimetre in metric', () => {
  assert.equal(gridSpacingMm('imperial'), INCH_MM)
  assert.equal(gridSpacingMm('metric'), 10)
  assert.equal(wrongSideSpacingMm('imperial'), INCH_MM / 2)
  assert.equal(wrongSideSpacingMm('metric'), 5)
})

test('the grid is laid at a true spacing across the page', () => {
  // 10 px/mm, so a 25.4 mm inch lands every 254 px.
  const guides = buildGuides(options({ grid: true, widthPx: 1000, heightPx: 1000 }))
  const verticals = guides.grid.filter((c) => c.op === 'M' && c.x > 0 && c.y === 0)
  const horizontals = guides.grid.filter((c) => c.op === 'M' && c.x === 0 && c.y > 0)
  assert.deepEqual(
    verticals.map((c) => (c as { x: number }).x),
    [254, 508, 762]
  )
  assert.deepEqual(
    horizontals.map((c) => (c as { y: number }).y),
    [254, 508, 762]
  )
  // Each line is a move and a draw.
  assert.equal(guides.grid.length, 6 * 2)
})

test('the grid follows the unit setting', () => {
  const metric = buildGuides(options({ grid: true, unit: 'metric', widthPx: 1000, heightPx: 1000 }))
  const verticals = metric.grid.filter((c) => c.op === 'M' && c.x > 0 && c.y === 0)
  // 10 mm at 10 px/mm is 100 px.
  assert.deepEqual(
    verticals.map((c) => (c as { x: number }).x),
    [100, 200, 300, 400, 500, 600, 700, 800, 900]
  )
})

test('the border wraps the assembled pattern bounds exactly', () => {
  const paths = [path([10, 20, 200, 90]), path([50, 5, 120, 300])]
  assert.deepEqual(patternBounds(paths), { minX: 10, minY: 5, maxX: 200, maxY: 300 })
  assert.deepEqual(buildGuides(options({ border: true, paths })).border, [
    { op: 'M', x: 10, y: 5 },
    { op: 'L', x: 200, y: 5 },
    { op: 'L', x: 200, y: 300 },
    { op: 'L', x: 10, y: 300 },
    { op: 'Z' }
  ])
})

test('the paper rectangle is Letter or A4 at true size', () => {
  for (const paperId of ['letter', 'a4'] as const) {
    const size = PAPER_SIZES[paperId]
    const guides = buildGuides(options({ paper: true, paperId, mmPerPx: 0.1 }))
    assert.deepEqual(guides.paper, [
      { op: 'M', x: 0, y: 0 },
      { op: 'L', x: size.widthMm * 10, y: 0 },
      { op: 'L', x: size.widthMm * 10, y: size.heightMm * 10 },
      { op: 'L', x: 0, y: size.heightMm * 10 },
      { op: 'Z' }
    ])
  }
})

test('the wrong-side marks appear only when the piece is mirrored', () => {
  const paths = [path([0, 0, 100, 100])]
  assert.deepEqual(buildGuides(options({ wrongSide: true, paths, mirrored: false })).wrongSide, [])
  const mirrored = buildGuides(options({ wrongSide: true, paths, mirrored: true })).wrongSide
  assert.ok(mirrored.length > 0)
  // Every mark is a tiny stroked dot inside the pattern bounds.
  for (let i = 0; i < mirrored.length; i += 2) {
    const start = mirrored[i]!
    const end = mirrored[i + 1]!
    assert.equal(start.op, 'M')
    assert.equal(end.op, 'L')
    assert.ok(start.x > 0 && start.x < 100 && start.y > 0 && start.y < 100)
    assert.ok(end.x > start.x)
  }
})

test('the border and wrong-side marks follow a curved piece, not its control points', () => {
  const curved: ExtractedPath = {
    paint: 'stroke',
    commands: [
      { op: 'M', x: 10, y: 0 },
      { op: 'C', x1: 10, y1: 50, x2: 90, y2: 50, x: 90, y: 0 }
    ]
  }
  const guides = buildGuides(
    options({
      border: true,
      wrongSide: true,
      mirrored: true,
      widthPx: 100,
      heightPx: 100,
      mmPerPx: 1,
      paths: [curved]
    })
  )
  // The cubic peaks at 37.5, not at its control points' y = 50.
  assert.deepEqual(guides.border, [
    { op: 'M', x: 10, y: 0 },
    { op: 'L', x: 90, y: 0 },
    { op: 'L', x: 90, y: 37.5 },
    { op: 'L', x: 10, y: 37.5 },
    { op: 'Z' }
  ])
  for (const command of guides.wrongSide) {
    if (command.op === 'M' || command.op === 'L') {
      assert.ok(command.y <= 37.5, `${command.y} is below the drawn curve`)
      assert.ok(command.y >= 0, `${command.y} is above the drawn curve`)
    }
  }
})

test('a path with no geometry frames nothing and marks nothing', () => {
  const guides = buildGuides(options({ border: true, wrongSide: true, mirrored: true, paths: [] }))
  assert.deepEqual(guides.border, [])
  assert.deepEqual(guides.wrongSide, [])
})

test('bad page geometry produces no guides rather than nonsense', () => {
  for (const bad of [{ widthPx: 0 }, { heightPx: -1 }, { mmPerPx: 0 }]) {
    const guides = buildGuides(options({ grid: true, paper: true, ...bad }))
    for (const id of GUIDE_IDS) assert.deepEqual(guides[id], [])
  }
})

test('drawing coordinates stay plain commands the overlay can warp', () => {
  const guides = buildGuides(options({ border: true, paths: [path([0, 0, 10, 10])] }))
  assert.equal(guides.border[0]?.op, 'M')
  assert.equal(typeof (guides.border[0] as { x: number }).x, 'number')
})
