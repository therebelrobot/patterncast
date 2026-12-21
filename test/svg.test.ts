import { test } from 'node:test'
import assert from 'node:assert/strict'
import { outlineSvg, SvgError } from '../client/svg'
import type { PathCommand } from '../client/outline'

function point(command: PathCommand | undefined): { readonly x: number; readonly y: number } {
  assert.ok(command && (command.op === 'M' || command.op === 'L'))
  return command
}

const mm100 = '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">'

test('a path casts at its true physical size in device pixels', () => {
  const outline = outlineSvg(`${mm100}<path d="M 0 0 L 100 50 Z" /></svg>`)

  assert.equal(outline.widthMm, 100)
  assert.equal(outline.heightMm, 100)
  assert.equal(outline.widthPx, 1600)
  assert.equal(outline.heightPx, 1600)
  assert.equal(outline.unitless, false)
  assert.equal(outline.paths.length, 1)
  assert.deepEqual(outline.paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 1600, y: 800 },
    { op: 'Z' }
  ])
})

test('a viewBox offset is mapped to the origin', () => {
  const outline = outlineSvg(
    '<svg width="100mm" height="50mm" viewBox="10 20 100 50"><path d="M10 20 L110 70" /></svg>'
  )

  assert.equal(outline.widthMm, 100)
  assert.equal(outline.heightMm, 50)
  assert.deepEqual(outline.paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 1600, y: 800 }
  ])
})

test('a unitless document can be sized by choosing a DPI', () => {
  const svg = '<svg width="96" height="48"><rect x="0" y="0" width="96" height="48" /></svg>'

  const at96 = outlineSvg(svg)
  assert.equal(at96.unitless, true)
  assert.equal(at96.usedDpi, 96)
  assert.ok(Math.abs(at96.widthMm - 25.4) < 1e-9)
  assert.ok(Math.abs(at96.heightMm - 12.7) < 1e-9)

  const at200 = outlineSvg(svg, { dpi: 200 })
  assert.equal(at200.usedDpi, 200)
  assert.ok(Math.abs(at200.widthMm - 12.192) < 1e-9)
})

test('physical units other than mm convert', () => {
  const inDocument = '<svg width="1in" height="72pt"><path d="M0 0 L1 1" /></svg>'
  const outline = outlineSvg(inDocument)
  assert.ok(Math.abs(outline.widthMm - 25.4) < 1e-9)
  assert.ok(Math.abs(outline.heightMm - 25.4) < 1e-9)
})

test('a single physical dimension derives the other from the viewBox', () => {
  const widthOnly = outlineSvg(
    '<svg width="100mm" viewBox="0 0 100 50"><path d="M0 0 L100 50" /></svg>'
  )
  assert.equal(widthOnly.widthMm, 100)
  assert.equal(widthOnly.heightMm, 50)
  assert.equal(widthOnly.widthPx, 1600)
  assert.equal(widthOnly.heightPx, 800)
  assert.equal(widthOnly.unitless, false)
  assert.deepEqual(widthOnly.paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 1600, y: 800 }
  ])

  const heightOnly = outlineSvg(
    '<svg height="50mm" viewBox="0 0 100 50"><path d="M0 0 L100 50" /></svg>'
  )
  assert.equal(heightOnly.widthMm, 100)
  assert.equal(heightOnly.heightMm, 50)
  assert.equal(heightOnly.widthPx, 1600)
  assert.equal(heightOnly.heightPx, 800)
  assert.equal(heightOnly.unitless, false)
  assert.deepEqual(heightOnly.paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 1600, y: 800 }
  ])

  // The declared side may be any physical unit; the derived side follows the same scale.
  const inches = outlineSvg(
    '<svg width="2in" viewBox="10 20 80 40"><path d="M10 20 L90 60" /></svg>'
  )
  assert.ok(Math.abs(inches.widthMm - 50.8) < 1e-9)
  assert.ok(Math.abs(inches.heightMm - 25.4) < 1e-9)
  assert.equal(inches.unitless, false)
  assert.deepEqual(inches.paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 1600, y: 800 }
  ])
})

test('nested group transforms apply in order and display:none is respected', () => {
  const svg = `${mm100}
    <g transform="translate(10,0) scale(2)">
      <line x1="0" y1="0" x2="5" y2="0" />
    </g>
    <g display="none"><line x1="0" y1="0" x2="99" y2="99" /></g>
    <line x1="0" y1="5" x2="10" y2="5" style="display:none" />
  </svg>`

  const outline = outlineSvg(svg)
  assert.equal(outline.paths.length, 1)
  assert.deepEqual(outline.paths[0]?.commands, [
    { op: 'M', x: 160, y: 0 },
    { op: 'L', x: 320, y: 0 }
  ])
})

test('rotate about a point transforms geometry around that point', () => {
  const svg = `${mm100}<g transform="rotate(90 0 0)"><line x1="10" y1="0" x2="20" y2="0" /></g></svg>`
  const commands = outlineSvg(svg).paths[0]?.commands ?? []
  assert.equal(commands.length, 2)
  assert.ok(Math.abs(point(commands[0]).x) < 1e-9)
  assert.equal(point(commands[0]).y, 160)
  assert.ok(Math.abs(point(commands[1]).x) < 1e-9)
  assert.equal(point(commands[1]).y, 320)
})

test('basic shapes become stroke-only outlines', () => {
  const svg = `${mm100}
    <rect x="10" y="10" width="20" height="30" />
    <circle cx="50" cy="50" r="10" />
    <ellipse cx="50" cy="50" rx="10" ry="5" />
    <line x1="0" y1="0" x2="1" y2="1" />
    <polyline points="0,0 1,1 2,2" />
    <polygon points="0,0 1,1 2,2" />
  </svg>`
  const outline = outlineSvg(svg)

  assert.equal(outline.paths.length, 6)
  assert.ok(outline.paths.every((path) => path.paint === 'stroke'))
  assert.deepEqual(outline.paths[0]?.commands, [
    { op: 'M', x: 160, y: 160 },
    { op: 'L', x: 480, y: 160 },
    { op: 'L', x: 480, y: 640 },
    { op: 'L', x: 160, y: 640 },
    { op: 'Z' }
  ])
  assert.equal(outline.paths[1]?.commands.at(-1)?.op, 'Z')
  assert.equal(outline.paths[5]?.commands.at(-1)?.op, 'Z')
})

test('horizontal, vertical, relative and repeated path commands are read', () => {
  const absolute = outlineSvg(`${mm100}<path d="M0 0 H10 V10 L0 10 Z" /></svg>`)
  assert.deepEqual(absolute.paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 160, y: 0 },
    { op: 'L', x: 160, y: 160 },
    { op: 'L', x: 0, y: 160 },
    { op: 'Z' }
  ])

  const relative = outlineSvg(`${mm100}<path d="m10 10 l10 0 0 10 -10 0 z" /></svg>`)
  assert.deepEqual(relative.paths[0]?.commands, [
    { op: 'M', x: 160, y: 160 },
    { op: 'L', x: 320, y: 160 },
    { op: 'L', x: 320, y: 320 },
    { op: 'L', x: 160, y: 320 },
    { op: 'Z' }
  ])
})

test('basic shapes accept lengths with units and place them at the right size', () => {
  const page = '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm">'
  const size = outlineSvg(
    `${page}<rect x="10mm" y="5mm" width="20mm" height="10mm" />` +
      '<line x1="0" y1="0" x2="50mm" y2="0" />' +
      '<circle cx="25mm" cy="50mm" r="5mm" />' +
      '<ellipse cx="25mm" cy="50mm" rx="1cm" ry="5mm" />' +
      '<line x1="0" y1="0" x2="72pt" y2="6pc" /></svg>'
  )

  assert.equal(size.paths.length, 5)
  // A 100 mm page renders at 1600 px, so 1 mm is 16 px.
  const rect = size.paths[0]?.commands ?? []
  assert.equal(rect.length, 5)
  const corners = [[10, 5], [30, 5], [30, 15], [10, 15]] as const
  corners.forEach(([mmX, mmY], index) => {
    const corner = point(rect[index])
    assert.ok(Math.abs(corner.x - mmX * 16) < 1e-6, `rect corner ${index} x`)
    assert.ok(Math.abs(corner.y - mmY * 16) < 1e-6, `rect corner ${index} y`)
  })
  assert.equal(rect[4]?.op, 'Z')

  assert.deepEqual(size.paths[1]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 800, y: 0 }
  ])

  const circle = point(size.paths[2]?.commands[0])
  assert.ok(Math.abs(circle.x - 480) < 1e-6)
  assert.ok(Math.abs(circle.y - 800) < 1e-6)

  const ellipse = point(size.paths[3]?.commands[0])
  assert.ok(Math.abs(ellipse.x - 560) < 1e-6)
  assert.ok(Math.abs(ellipse.y - 800) < 1e-6)

  // 72 pt and 6 pc both equal one inch = 25.4 mm = 406.4 px at this page scale.
  const end = point(size.paths[4]?.commands[1])
  assert.ok(Math.abs(end.x - 406.4) < 1e-6)
  assert.ok(Math.abs(end.y - 406.4) < 1e-6)
})

test('percentage and unparseable shape lengths keep the fallback and are not guessed', () => {
  const page = '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm">'
  assert.throws(
    () => outlineSvg(`${page}<rect x="0" y="0" width="50%" height="50%" /></svg>`),
    (error: unknown) => error instanceof SvgError && error.reason === 'no-geometry'
  )
  assert.throws(
    () => outlineSvg(`${page}<circle cx="nope" cy="nope" r="nope" /></svg>`),
    (error: unknown) => error instanceof SvgError && error.reason === 'no-geometry'
  )
})

test('smooth curves and arcs produce geometry that ends where requested', () => {
  const curves = outlineSvg(
    `${mm100}<path d="M0 0 C1 1 2 2 3 3 S4 4 5 5 Q6 6 7 7 T8 8" /></svg>`
  )
  assert.ok(curves.paths[0]?.commands.length === 5)
  assert.deepEqual(curves.paths[0]?.commands.at(-1), { op: 'Q', x1: 128, y1: 128, x: 128, y: 128 })

  const arc = outlineSvg(`${mm100}<path d="M0 0 A10 10 0 0 1 20 0" /></svg>`)
  const commands = arc.paths[0]?.commands ?? []
  assert.ok(commands.length > 2)
  assert.equal(commands.at(-1)?.op, 'L')
  assert.equal(point(commands.at(-1)).x, 320)
  assert.ok(Math.abs(point(commands.at(-1)).y) < 1e-9)
})

test('arc flags written without separators are read one character at a time', () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ['00', 'M0 0 A30 50 0 0 0 100 100', 'M0 0 A30 50 0 00100 100'],
    ['01', 'M0 0 A30 50 0 0 1 100 100', 'M0 0 A30 50 0 01100 100'],
    ['10', 'M0 0 A30 50 0 1 0 100 100', 'M0 0 A30 50 0 10 100 100'],
    ['11', 'M0 0 A30 50 0 1 1 100 100', 'M0 0 A30 50 0 11100 100']
  ]

  for (const [flags, spaced, compact] of cases) {
    const expected = outlineSvg(`${mm100}<path d="${spaced}" /></svg>`).paths[0]?.commands
    const actual = outlineSvg(`${mm100}<path d="${compact}" /></svg>`).paths[0]?.commands
    assert.deepEqual(actual, expected, `flags ${flags} differ from the spaced spelling`)
    assert.ok((actual?.length ?? 0) > 2, `flags ${flags} drew an arc`)
    const end = point(actual?.at(-1))
    assert.ok(Math.abs(end.x - 1600) < 1e-6, `flags ${flags} ended at the right x`)
    assert.ok(Math.abs(end.y - 1600) < 1e-6, `flags ${flags} ended at the right y`)
  }
})

test('entities, comments and definitions are handled', () => {
  const svg = `${mm100}
    <!-- a comment -->
    <defs><rect id="hidden" x="0" y="0" width="90" height="90" /></defs>
    <path d="M0 0 L1 1" />
  </svg>`
  assert.equal(outlineSvg(svg).paths.length, 1)
})

test('a raster-only document is refused with a readable message', () => {
  assert.throws(
    () => outlineSvg(`${mm100}<image href="data:image/png;base64,AAAA" width="100" height="100" /></svg>`),
    (error: unknown) => {
      assert.ok(error instanceof SvgError)
      assert.equal(error.reason, 'raster-only')
      assert.match(error.message, /vector outlines/)
      return true
    }
  )
})

test('a picture alongside real outlines is ignored, not refused', () => {
  const svg = `${mm100}<image href="data:image/png;base64,AAAA" /><path d="M0 0 L1 1" /></svg>`
  assert.equal(outlineSvg(svg).paths.length, 1)
})

test('a document with no lines is refused', () => {
  assert.throws(
    () => outlineSvg(`${mm100}<title>empty</title></svg>`),
    (error: unknown) => error instanceof SvgError && error.reason === 'no-geometry'
  )
})

test('malformed XML is refused rather than rendered as nonsense', () => {
  assert.throws(
    () => outlineSvg('<svg width="10mm"><path d="M0 0"></svg>'),
    (error: unknown) => error instanceof SvgError && error.reason === 'malformed'
  )
  assert.throws(
    () => outlineSvg(`${mm100}<path d="M0 0"><path d="M1 1" /></svg>`),
    (error: unknown) => error instanceof SvgError && error.reason === 'malformed'
  )
})

test('a mismatched viewBox keeps the physical page and centres with the default meet', () => {
  const outline = outlineSvg(
    '<svg width="100mm" height="50mm" viewBox="0 0 100 100"><path d="M0 0 L100 0" /></svg>'
  )

  assert.equal(outline.widthMm, 100)
  assert.equal(outline.heightMm, 50)
  assert.equal(outline.widthPx, 1600)
  assert.equal(outline.heightPx, 800)
  // 50 mm × 50 mm content centred horizontally in a 100 mm page: 25 mm inset = 400 px.
  assert.deepEqual(outline.paths[0]?.commands, [
    { op: 'M', x: 400, y: 0 },
    { op: 'L', x: 1200, y: 0 }
  ])
})

test('preserveAspectRatio none stretches the viewBox to the physical page', () => {
  const outline = outlineSvg(
    '<svg width="100mm" height="50mm" viewBox="0 0 100 100" preserveAspectRatio="none">' +
      '<path d="M0 0 L100 0 L100 100" /></svg>'
  )

  assert.equal(outline.widthMm, 100)
  assert.equal(outline.heightMm, 50)
  assert.deepEqual(outline.paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 1600, y: 0 },
    { op: 'L', x: 1600, y: 800 }
  ])
})

test('preserveAspectRatio alignment places the content at the named edge', () => {
  const atMin = outlineSvg(
    '<svg width="100mm" height="50mm" viewBox="0 0 100 100" preserveAspectRatio="xMinYMin meet">' +
      '<path d="M0 0 L100 0" /></svg>'
  )
  assert.deepEqual(atMin.paths[0]?.commands, [
    { op: 'M', x: 0, y: 0 },
    { op: 'L', x: 800, y: 0 }
  ])

  const atMax = outlineSvg(
    '<svg width="100mm" height="50mm" viewBox="0 0 100 100" preserveAspectRatio="xMaxYMax meet">' +
      '<path d="M0 0 L100 0" /></svg>'
  )
  assert.deepEqual(atMax.paths[0]?.commands, [
    { op: 'M', x: 800, y: 0 },
    { op: 'L', x: 1600, y: 0 }
  ])
})

test('preserveAspectRatio slice fills the page and clips the overflow', () => {
  const outline = outlineSvg(
    '<svg width="100mm" height="50mm" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">' +
      '<path d="M50 0 L50 100" /></svg>'
  )

  assert.equal(outline.widthMm, 100)
  assert.equal(outline.heightMm, 50)
  // A full-height vertical line is cropped to the 50 mm page height.
  assert.deepEqual(outline.paths[0]?.commands, [
    { op: 'M', x: 800, y: 0 },
    { op: 'L', x: 800, y: 800 }
  ])
})
