import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DRAW_OP,
  IDENTITY,
  PDF_OPS,
  applyMatrix,
  commandBounds,
  commandsFromBuffer,
  extractOutline,
  multiply,
  optionalContentIds,
  type Matrix,
  type PathCommand
} from '../client/outline'

const construct = (paintOp: number, coords: readonly number[]): unknown[] => [
  paintOp,
  [new Float32Array(coords)],
  null
]

test('multiply applies the right-hand matrix first', () => {
  const scale: Matrix = [2, 0, 0, 2, 0, 0]
  const move: Matrix = [1, 0, 0, 1, 10, 5]

  // scale ∘ move: move first, then scale — so the translation is scaled too.
  assert.deepEqual(multiply(scale, move), [2, 0, 0, 2, 20, 10])
  // move ∘ scale: scale first, then move — the translation is added after.
  assert.deepEqual(multiply(move, scale), [2, 0, 0, 2, 10, 5])

  assert.deepEqual(applyMatrix(multiply(scale, move), 1, 1), [22, 12])
  assert.deepEqual(applyMatrix(multiply(move, scale), 1, 1), [12, 7])
  assert.deepEqual(multiply(IDENTITY, move), move)
})

test('commandsFromBuffer reads a line and applies the matrix', () => {
  const buffer = new Float32Array([DRAW_OP.moveTo, 0, 0, DRAW_OP.lineTo, 10, 0, DRAW_OP.closePath])
  const commands = commandsFromBuffer(buffer, [1, 0, 0, 1, 5, 5])
  assert.deepEqual(commands, [
    { op: 'M', x: 5, y: 5 },
    { op: 'L', x: 15, y: 5 },
    { op: 'Z' }
  ])
})

test('commandsFromBuffer reads a cubic curve', () => {
  const buffer = new Float32Array([DRAW_OP.moveTo, 0, 0, DRAW_OP.curveTo, 1, 2, 3, 4, 5, 6])
  assert.deepEqual(commandsFromBuffer(buffer, IDENTITY), [
    { op: 'M', x: 0, y: 0 },
    { op: 'C', x1: 1, y1: 2, x2: 3, y2: 4, x: 5, y: 6 }
  ])
})

test('an unrecognised draw code stops the walk rather than guessing', () => {
  const buffer = new Float32Array([DRAW_OP.moveTo, 0, 0, 99, 1, 1])
  assert.deepEqual(commandsFromBuffer(buffer, IDENTITY), [{ op: 'M', x: 0, y: 0 }])
})

test('a stroked path is kept as a stroke', () => {
  const paths = extractOutline(
    [PDF_OPS.constructPath],
    [construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0, DRAW_OP.lineTo, 10, 0])],
    IDENTITY
  )
  assert.equal(paths.length, 1)
  assert.equal(paths[0]?.paint, 'stroke')
  assert.deepEqual(paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 10, y: 0 }
  ])
})

test('a filled path is outlined by default, and dropped when fills are off', () => {
  const fn = [PDF_OPS.constructPath]
  const args = [
    construct(PDF_OPS.fill, [
      DRAW_OP.moveTo, 0, 0,
      DRAW_OP.lineTo, 4, 0,
      DRAW_OP.lineTo, 4, 4,
      DRAW_OP.closePath
    ])
  ]
  const outlined = extractOutline(fn, args, IDENTITY)
  assert.equal(outlined.length, 1)
  assert.equal(outlined[0]?.paint, 'fill')
  assert.equal(extractOutline(fn, args, IDENTITY, { strokeFills: false }).length, 0)
})

test('a clip-only path (endPath) is not drawn', () => {
  const paths = extractOutline(
    [PDF_OPS.constructPath],
    [construct(PDF_OPS.endPath, [DRAW_OP.moveTo, 0, 0, DRAW_OP.lineTo, 10, 0])],
    IDENTITY
  )
  assert.equal(paths.length, 0)
})

test('save, transform and restore move the path and put it back', () => {
  const fn = [PDF_OPS.save, PDF_OPS.transform, PDF_OPS.constructPath, PDF_OPS.restore, PDF_OPS.constructPath]
  const args = [
    [],
    [2, 0, 0, 2, 10, 20],
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0, DRAW_OP.lineTo, 1, 0]),
    [],
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0, DRAW_OP.lineTo, 1, 0])
  ]
  const paths = extractOutline(fn, args, IDENTITY)
  assert.equal(paths.length, 2)
  assert.deepEqual(paths[0]?.commands, [
    { op: 'M', x: 10, y: 20 },
    { op: 'L', x: 12, y: 20 }
  ])
  assert.deepEqual(paths[1]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 1, y: 0 }
  ])
})

test('a form XObject matrix is applied and then undone', () => {
  const fn = [
    PDF_OPS.paintFormXObjectBegin,
    PDF_OPS.constructPath,
    PDF_OPS.paintFormXObjectEnd,
    PDF_OPS.constructPath
  ]
  const args = [
    [[1, 0, 0, 1, 3, 4], null],
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0]),
    [],
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0])
  ]
  const paths = extractOutline(fn, args, IDENTITY)
  assert.deepEqual(paths[0]?.commands, [{ op: 'M', x: 3, y: 4 }])
  assert.deepEqual(paths[1]?.commands, [{ op: 'M', x: 0, y: 0 }])
})

test('a full-page background rectangle is dropped', () => {
  const fn = [PDF_OPS.constructPath]
  const args = [
    construct(PDF_OPS.fill, [
      DRAW_OP.moveTo, 0, 0,
      DRAW_OP.lineTo, 100, 0,
      DRAW_OP.lineTo, 100, 100,
      DRAW_OP.lineTo, 0, 100,
      DRAW_OP.closePath
    ])
  ]
  assert.equal(extractOutline(fn, args, IDENTITY, { pageWidthPx: 100, pageHeightPx: 100 }).length, 0)
  assert.equal(extractOutline(fn, args, IDENTITY, { pageWidthPx: 400, pageHeightPx: 400 }).length, 1)
})

test('a large stroked rectangle is a pattern piece, not a background', () => {
  const fn = [PDF_OPS.constructPath]
  const args = [
    construct(PDF_OPS.stroke, [
      DRAW_OP.moveTo, 10, 10,
      DRAW_OP.lineTo, 95, 10,
      DRAW_OP.lineTo, 95, 95,
      DRAW_OP.lineTo, 10, 95,
      DRAW_OP.closePath
    ])
  ]
  const paths = extractOutline(fn, args, IDENTITY, { pageWidthPx: 100, pageHeightPx: 100 })
  assert.equal(paths.length, 1)
  assert.equal(paths[0]?.paint, 'stroke')
})

test('a diagonal line spanning the page is not a background', () => {
  const fn = [PDF_OPS.constructPath]
  const args = [
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 5, 5, DRAW_OP.lineTo, 95, 95])
  ]
  const paths = extractOutline(fn, args, IDENTITY, { pageWidthPx: 100, pageHeightPx: 100 })
  assert.equal(paths.length, 1)
  assert.equal(paths[0]?.paint, 'stroke')
})

test('a large filled triangle is not a background rectangle', () => {
  const fn = [PDF_OPS.constructPath]
  const args = [
    construct(PDF_OPS.fill, [
      DRAW_OP.moveTo, 0, 0,
      DRAW_OP.lineTo, 100, 0,
      DRAW_OP.lineTo, 0, 100,
      DRAW_OP.closePath
    ])
  ]
  const paths = extractOutline(fn, args, IDENTITY, { pageWidthPx: 100, pageHeightPx: 100 })
  assert.equal(paths.length, 1)
  assert.equal(paths[0]?.paint, 'fill')
})

test('commandBounds uses the curve extrema, not the cubic control points', () => {
  const bulge: PathCommand[] = [
    { op: 'M', x: 10, y: 0 },
    { op: 'C', x1: 10, y1: 50, x2: 90, y2: 50, x: 90, y: 0 }
  ]
  // The cubic peaks at 0.75 × 50 = 37.5 at t = 0.5; its control points reach 50.
  assert.deepEqual(commandBounds(bulge), { minX: 10, minY: 0, maxX: 90, maxY: 37.5 })

  // A sideways bulge where the x extremum is interior.
  const sideways: PathCommand[] = [
    { op: 'M', x: 0, y: 0 },
    { op: 'C', x1: 100, y1: 0, x2: 100, y2: 100, x: 0, y: 100 }
  ]
  assert.deepEqual(commandBounds(sideways), { minX: 0, minY: 0, maxX: 75, maxY: 100 })
})

test('commandBounds uses the quadratic extremum, not its control point', () => {
  const arch: PathCommand[] = [
    { op: 'M', x: 0, y: 0 },
    { op: 'Q', x1: 50, y1: 100, x: 100, y: 0 }
  ]
  assert.deepEqual(commandBounds(arch), { minX: 0, minY: 0, maxX: 100, maxY: 50 })

  const sideways: PathCommand[] = [
    { op: 'M', x: 0, y: 0 },
    { op: 'Q', x1: 100, y1: 0, x: 0, y: 100 }
  ]
  assert.deepEqual(commandBounds(sideways), { minX: 0, minY: 0, maxX: 50, maxY: 100 })
})

test('commandBounds keeps endpoint-only extremes and straight segments unchanged', () => {
  const rising: PathCommand[] = [
    { op: 'M', x: 0, y: 0 },
    { op: 'C', x1: 10, y1: 20, x2: 20, y2: 30, x: 30, y: 40 }
  ]
  assert.deepEqual(commandBounds(rising), { minX: 0, minY: 0, maxX: 30, maxY: 40 })

  const line: PathCommand[] = [
    { op: 'M', x: 10, y: 20 },
    { op: 'L', x: 200, y: 90 }
  ]
  assert.deepEqual(commandBounds(line), { minX: 10, minY: 20, maxX: 200, maxY: 90 })
})

test('the pinned OPS codes match pdfjs-dist', async (t) => {
  let ops: Record<string, number>
  try {
    const module = (await import('pdfjs-dist')) as unknown as { OPS: Record<string, number> }
    ops = module.OPS
  } catch {
    t.skip('pdfjs-dist is not importable in this environment')
    return
  }
  for (const [name, value] of Object.entries(PDF_OPS)) {
    assert.equal(ops[name], value, `OPS.${name}`)
  }
})

test('paths inside an optional-content block carry that layer, and outside carry none', () => {
  const fn = [
    PDF_OPS.beginMarkedContentProps,
    PDF_OPS.constructPath,
    PDF_OPS.endMarkedContent,
    PDF_OPS.constructPath
  ]
  const args = [
    ['OC', { type: 'OCG', id: '6R' }],
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0, DRAW_OP.lineTo, 10, 0]),
    [],
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0, DRAW_OP.lineTo, 20, 0])
  ]
  const paths = extractOutline(fn, args, IDENTITY)
  assert.deepEqual(paths[0]?.oc, { type: 'OCG', id: '6R' })
  assert.equal(paths[1]?.oc, undefined)
})

test('a nested marked-content block keeps the outer layer until it ends', () => {
  const fn = [
    PDF_OPS.beginMarkedContentProps,
    PDF_OPS.beginMarkedContent,
    PDF_OPS.endMarkedContent,
    PDF_OPS.constructPath,
    PDF_OPS.endMarkedContent,
    PDF_OPS.constructPath
  ]
  const args = [
    ['OC', { type: 'OCG', id: '6R' }],
    ['Span', null],
    [],
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0]),
    [],
    construct(PDF_OPS.stroke, [DRAW_OP.moveTo, 0, 0])
  ]
  const paths = extractOutline(fn, args, IDENTITY)
  assert.deepEqual(paths[0]?.oc, { type: 'OCG', id: '6R' })
  assert.equal(paths[1]?.oc, undefined)
})

test('optionalContentIds lists every group an OCG or OCMD membership depends on', () => {
  assert.deepEqual(optionalContentIds({ type: 'OCG', id: '6R' }), ['6R'])
  assert.deepEqual(optionalContentIds({ type: 'OCMD', ids: ['6R', '7R'] }), ['6R', '7R'])
  assert.deepEqual(
    optionalContentIds({ type: 'OCMD', expression: ['And', '6R', ['Or', '7R', '8R']] }),
    ['6R', '7R', '8R']
  )
  assert.deepEqual(optionalContentIds({ type: 'OCMD', id: '9R' }), ['9R'])
})
