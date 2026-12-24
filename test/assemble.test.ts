import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SINGLE_PAGE, assemblePages, clipToPage } from '../client/assemble'
import type { Layout } from '../client/assemble'
import type { ExtractedPath, PathCommand } from '../client/outline'
import type { PageOutline } from '../client/pdf'

/**
 * Putting a tiled pattern back together.
 *
 * The fixture pages are synthetic on purpose: known sizes, known offsets and known lines mean the
 * assembled coordinates can be asserted exactly, which a real pattern cannot give. The real PDF is
 * covered by `test/ingest.test.ts`; this is the maths in between.
 */

/** A page at 1 pixel per millimetre, so page pixels and millimetres read the same. */
function page(widthMm: number, heightMm: number, paths: ExtractedPath[] = []): PageOutline {
  return { widthMm, heightMm, widthPx: widthMm, heightPx: heightMm, paths }
}

function line(x1: number, y1: number, x2: number, y2: number): ExtractedPath {
  return {
    paint: 'stroke',
    commands: [
      { op: 'M', x: x1, y: y1 },
      { op: 'L', x: x2, y: y2 }
    ]
  }
}

function layout(overrides: Partial<Layout> = {}): Layout {
  return { columns: 2, rows: 2, order: 'row', overlapMm: 10, align: 'top', ...overrides }
}

/** Every point a path draws, in order. */
function points(commands: readonly PathCommand[]): Array<{ x: number; y: number }> {
  return commands.flatMap((command) => {
    if (command.op === 'M' || command.op === 'L') return [{ x: command.x, y: command.y }]
    if (command.op === 'C') {
      return [
        { x: command.x1, y: command.y1 },
        { x: command.x2, y: command.y2 },
        { x: command.x, y: command.y }
      ]
    }
    if (command.op === 'Q') return [{ x: command.x1, y: command.y1 }, { x: command.x, y: command.y }]
    return []
  })
}

test('a 2 × 2 grid takes the overlap off each seam', () => {
  const assembled = assemblePages(
    [page(100, 100), page(100, 100), page(100, 100), page(100, 100)],
    layout()
  )
  assert.equal(assembled.widthMm, 190)
  assert.equal(assembled.heightMm, 190)
  assert.equal(assembled.widthPx, 190)
  // The buest seam: the second column starts at 100 − 10.
  assert.equal(assembled.widthMm - 2 * 100 + 10, 0)
})

test('an overlap as wide as a seam edge is refused, not placed backwards', () => {
  const pages = [page(100, 100, [line(10, 10, 90, 90)]), page(100, 100, [line(10, 10, 90, 90)])]

  assert.throws(
    () => assemblePages(pages, layout({ columns: 2, rows: 1, overlapMm: 100 })),
    (error: unknown) =>
      error instanceof Error && /too wide for a 100 mm page edge/.test(error.message)
  )
  // A unit mix-up: "10" typed as inches is 254 mm on a 100 mm page.
  assert.throws(
    () => assemblePages(pages, layout({ columns: 2, rows: 1, overlapMm: 254 })),
    (error: unknown) => error instanceof Error && /too wide/.test(error.message)
  )
  // The same overlap down a column is measured against the height.
  assert.throws(
    () => assemblePages(pages, layout({ columns: 1, rows: 2, overlapMm: 100 })),
    (error: unknown) => error instanceof Error && /too wide/.test(error.message)
  )
})

test('a large overlap is harmless where there is no seam to take it from', () => {
  const drawn = [line(10, 10, 90, 90)]
  const single = assemblePages([page(100, 100, drawn)], { ...SINGLE_PAGE, overlapMm: 1000 })
  assert.deepEqual(single.paths[0]?.commands, [
    { op: 'M', x: 10, y: 10 },
    { op: 'L', x: 90, y: 90 }
  ])

  // A grid with room for two but only one page placed has no seam either.
  const oneOfTwo = assemblePages([page(100, 100, drawn)], layout({ columns: 2, rows: 1, overlapMm: 1000 }))
  assert.equal(oneOfTwo.widthMm, 100)
  assert.deepEqual(oneOfTwo.paths[0]?.commands, [
    { op: 'M', x: 10, y: 10 },
    { op: 'L', x: 90, y: 90 }
  ])
})

test('row order fills across, column order fills down', () => {
  const pages = [
    page(100, 100, [line(50, 50, 50, 50)]),
    page(100, 100, [line(50, 50, 50, 50)]),
    page(100, 100, [line(50, 50, 50, 50)]),
    page(100, 100, [line(50, 50, 50, 50)])
  ]

  const across = assemblePages(pages, layout({ order: 'row' }))
  // Page 2 is the top-right page: one column right of page 1.
  const second = across.paths[1]?.commands[0]
  assert.deepEqual(second, { op: 'M', x: 140, y: 50 })

  const down = assemblePages(pages, layout({ order: 'column' }))
  // Page 2 is below page 1.
  const below = down.paths[1]?.commands[0]
  assert.deepEqual(below, { op: 'M', x: 50, y: 140 })
})

test('a 3 × 3 grid is the same maths with more seams', () => {
  const pages = Array.from({ length: 9 }, () => page(100, 100))
  const assembled = assemblePages(pages, layout({ columns: 3, rows: 3 }))
  assert.equal(assembled.widthMm, 280)
  assert.equal(assembled.heightMm, 280)
})

test('a page is clipped to its own box before it is placed', () => {
  // The line starts far off the page and runs past the far edge: only the part on the page survives.
  const assembled = assemblePages([page(100, 100, [line(-50, 50, 150, 50)])], SINGLE_PAGE)
  assert.equal(assembled.paths.length, 1)
  assert.deepEqual(assembled.paths[0]?.commands, [
    { op: 'M', x: 0, y: 50 },
    { op: 'L', x: 100, y: 50 }
  ])
})

test('geometry entirely off the page is dropped, not shifted into the sheet', () => {
  // This is what a clip-style export hands back: the whole sheet from every page. Assembly must not
  // turn it into four shifted copies (docs/spike-tiled-pages.md).
  const laidOut = assemblePages(
    [page(100, 100, [line(500, 500, 600, 600)]), page(100, 100, [line(500, 500, 600, 600)])],
    layout({ columns: 2, rows: 1, overlapMm: 0 })
  )
  assert.deepEqual(laidOut.paths, [])
})

test('a curve that crosses an edge is cut into lines inside the page', () => {
  const curve: ExtractedPath = {
    paint: 'stroke',
    commands: [
      { op: 'M', x: -10, y: 50 },
      { op: 'C', x1: 30, y1: 20, x2: 70, y2: 80, x: 110, y: 50 }
    ]
  }
  const assembled = assemblePages([page(100, 100, [curve])], SINGLE_PAGE)
  const commands = assembled.paths[0]?.commands ?? []
  assert.ok(commands.length > 2, 'the crossing curve is sampled into a polyline')
  assert.ok(
    commands.every((command) => command.op === 'M' || command.op === 'L'),
    'no curve survives a cut it did not fit inside'
  )
  for (const point of points(commands)) {
    assert.ok(point.x >= 0 && point.x <= 100, `${point.x} is outside the page`)
    assert.ok(point.y >= 0 && point.y <= 100, `${point.y} is outside the page`)
  }
})

test('a curve that fits inside stays a curve', () => {
  const curve: ExtractedPath = {
    paint: 'stroke',
    commands: [
      { op: 'M', x: 10, y: 50 },
      { op: 'C', x1: 30, y1: 20, x2: 70, y2: 80, x: 90, y: 50 }
    ]
  }
  const assembled = assemblePages([page(100, 100, [curve])], SINGLE_PAGE)
  assert.deepEqual(assembled.paths[0]?.commands[1], {
    op: 'C',
    x1: 30,
    y1: 20,
    x2: 70,
    y2: 80,
    x: 90,
    y: 50
  })
})

test('a closed outline keeps its close when it fits', () => {
  const square: ExtractedPath = {
    paint: 'fill',
    commands: [
      { op: 'M', x: 10, y: 10 },
      { op: 'L', x: 90, y: 10 },
      { op: 'L', x: 90, y: 90 },
      { op: 'L', x: 10, y: 90 },
      { op: 'Z' }
    ]
  }
  const assembled = assemblePages([page(100, 100, [square])], SINGLE_PAGE)
  assert.equal(assembled.paths[0]?.commands.at(-1)?.op, 'Z')
})

test('mixed paper sizes align at the top or the centre of the row', () => {
  const small = page(100, 50, [line(50, 10, 50, 10)])
  const top = assemblePages([page(100, 100), small], layout({ columns: 2, rows: 1 }))
  assert.deepEqual(top.paths[0]?.commands[0], { op: 'M', x: 140, y: 10 })

  const centred = assemblePages(
    [page(100, 100), small],
    layout({ columns: 2, rows: 1, align: 'centre' })
  )
  // The row is 100 tall and the page is 50, so it sits 25 down.
  assert.deepEqual(centred.paths[0]?.commands[0], { op: 'M', x: 140, y: 35 })
})

test('an empty slot at the end of the last row does not stretch the sheet', () => {
  const assembled = assemblePages(
    [page(100, 100), page(100, 100), page(100, 100)],
    layout({ columns: 2, rows: 2 })
  )
  assert.equal(assembled.widthMm, 190)
  assert.equal(assembled.heightMm, 190)
})

test('the sharpest page sets the resolution, and the rest are scaled to it', () => {
  const coarse = page(100, 100, [line(50, 50, 50, 50)])
  const fine: PageOutline = {
    widthMm: 100,
    heightMm: 100,
    widthPx: 200,
    heightPx: 200,
    paths: [line(50, 50, 50, 50)]
  }
  const assembled = assemblePages([coarse, fine], layout({ columns: 2, rows: 1 }))
  assert.equal(assembled.widthPx, 380, '190 mm at 2 px/mm')
  // The coarse page's point is doubled: 50 px of a 100 px page is 50 mm, which is 100 px at 2 px/mm.
  assert.deepEqual(assembled.paths[0]?.commands[0], { op: 'M', x: 100, y: 100 })
})

test('more pages than slots is refused rather than silently truncated', () => {
  assert.throws(
    () => assemblePages([page(100, 100), page(100, 100), page(100, 100)], layout({ columns: 1, rows: 2 })),
    /holds 2/
  )
})

test('a single page comes back through the same path untouched', () => {
  const one = page(100, 100, [line(10, 10, 90, 90)])
  const assembled = assemblePages([one], SINGLE_PAGE)
  assert.deepEqual(assembled.paths[0]?.commands, one.paths[0]?.commands)
  assert.equal(assembled.widthMm, 100)
  assert.equal(assembled.heightMm, 100)
})

test('clipping a page leaves a path that fits exactly as it was', () => {
  const paths = [line(0, 0, 100, 100)]
  const clipped = clipToPage(paths, { left: 0, top: 0, right: 100, bottom: 100 })
  assert.deepEqual(clipped, paths)
})

test('a segment that re-enters the page starts its own clipped run', () => {
  const path: ExtractedPath = {
    paint: 'stroke',
    commands: [
      { op: 'M', x: 10, y: 20 },
      { op: 'L', x: 150, y: 20 },
      { op: 'L', x: 50, y: 50 }
    ]
  }
  const clipped = clipToPage([path], { left: 0, top: 0, right: 100, bottom: 100 })
  assert.deepEqual(clipped, [
    {
      paint: 'stroke',
      commands: [
        { op: 'M', x: 10, y: 20 },
        { op: 'L', x: 100, y: 20 },
        { op: 'M', x: 100, y: 35 },
        { op: 'L', x: 50, y: 50 }
      ]
    }
  ])
})

test('a curve that ends outside does not merge the next re-entering run', () => {
  const path: ExtractedPath = {
    paint: 'stroke',
    commands: [
      { op: 'M', x: 50, y: 50 },
      { op: 'C', x1: 60, y1: 50, x2: 90, y2: 50, x: 150, y: 20 },
      { op: 'L', x: 20, y: 80 }
    ]
  }
  const commands = clipToPage([path], { left: 0, top: 0, right: 100, bottom: 100 })[0]?.commands ?? []
  const moves = commands.filter((command) => command.op === 'M')
  assert.equal(moves.length, 2)
  const reentry = moves[1]
  assert.ok(reentry && reentry.op === 'M')
  assert.ok(Math.abs(reentry.x - 100) < 1e-6)
  assert.ok(Math.abs(reentry.y - 560 / 13) < 1e-6)
  assert.deepEqual(commands[commands.length - 1], { op: 'L', x: 20, y: 80 })
})

test('a closed path crossing a page edge keeps its closing edge inside the page', () => {
  const closed: ExtractedPath = {
    paint: 'stroke',
    commands: [
      { op: 'M', x: 10, y: 10 },
      { op: 'L', x: 200, y: 10 },
      { op: 'L', x: 200, y: 90 },
      { op: 'L', x: 10, y: 90 },
      { op: 'Z' }
    ]
  }
  const clipped = clipToPage([closed], { left: 0, top: 0, right: 100, bottom: 100 })
  assert.deepEqual(clipped[0]?.commands, [
    { op: 'M', x: 10, y: 10 },
    { op: 'L', x: 100, y: 10 },
    { op: 'M', x: 100, y: 90 },
    { op: 'L', x: 10, y: 90 },
    { op: 'L', x: 10, y: 10 }
  ])
})

test('a closed path that fits inside the page keeps its Z', () => {
  const closed: ExtractedPath = {
    paint: 'stroke',
    commands: [
      { op: 'M', x: 10, y: 10 },
      { op: 'L', x: 100, y: 10 },
      { op: 'L', x: 100, y: 90 },
      { op: 'L', x: 10, y: 90 },
      { op: 'Z' }
    ]
  }
  const clipped = clipToPage([closed], { left: 0, top: 0, right: 100, bottom: 100 })
  assert.equal(clipped[0]?.commands.at(-1)?.op, 'Z')
})
