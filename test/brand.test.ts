import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  UNIT,
  MARK_BOX,
  GAP,
  CLEAR,
  XHEIGHT_RATIO,
  WORDMARK_GEOMETRY,
  family
} from '../scripts/build-brand'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

const mark = read('brand/patterncast-mark.svg')
const mark16 = read('brand/patterncast-mark-16.svg')

test('the mark is a 32-unit box whose stroke is the internal unit', () => {
  assert.match(
    mark,
    new RegExp(`viewBox="0 0 ${MARK_BOX} ${MARK_BOX}"`),
    'Every lockup gap and clear space is derived from the mark box, so it has to stay square and ' +
      'the size the build script assumes.'
  )
  assert.ok(
    mark.includes(`stroke-width="${UNIT}"`),
    `The mark's stroke IS the internal unit u (${UNIT}). Change one and scripts/build-brand.ts ` +
      'has to change with it, or every gap in the family drifts.'
  )
})

test('the 16 px drawing is a redraw, not the mark scaled down', () => {
  const units = Number(mark16.match(/viewBox="0 0 (\d+)/)?.[1])
  assert.equal(
    units,
    16,
    'The 16 px variant is its own drawing on a 16-unit grid. Scaling the 32-unit mark to 16 px ' +
      'fuses its four crosses into a hash — that is what this file exists to prevent.'
  )
  assert.ok(
    mark16.includes('<path d="M2.2 6.2V2.2H6.2"'),
    'The 16 px drawing uses corner brackets rather than crosses. If that changed, the reasoning ' +
      'in the file comment and docs/brand.md is stale.'
  )
})

test('the family geometry is derived from the unit, not eyeballed', () => {
  assert.equal(CLEAR, 3 * UNIT, 'Clear space is published as 3u.')
  assert.equal(GAP, 4 * UNIT, 'The lockup gap is 4u.')
  assert.equal(
    XHEIGHT_RATIO,
    0.44,
    'The wordmark x-height is 0.44 of the icon box. That ratio is what makes the lockup read as ' +
      'one thing rather than two shapes next to each other.'
  )
})

test('the lockup viewBox is the arithmetic, not a hand-written number', () => {
  const scale = (XHEIGHT_RATIO * MARK_BOX) / WORDMARK_GEOMETRY.xHeight
  const expected = MARK_BOX + GAP + WORDMARK_GEOMETRY.width * scale
  const lockup = read('brand/patterncast-lockup.svg')
  const width = Number(lockup.match(/viewBox="0 0 ([\d.]+)/)?.[1])
  assert.ok(
    Math.abs(width - expected) < 0.15,
    `The horizontal lockup should be ${expected.toFixed(1)} units wide, was ${width}. ` +
      'Re-run `node scripts/build-brand.ts`.'
  )
})

test('every derived file on disk matches a fresh build', () => {
  for (const [rel, contents] of family()) {
    assert.ok(existsSync(join(ROOT, rel)), `${rel} is missing — run \`node scripts/build-brand.ts\`.`)
    assert.equal(
      read(rel),
      contents,
      `${rel} is out of date. It is built from brand/patterncast-*.svg — run ` +
        '`node scripts/build-brand.ts`, never edit it by hand.'
    )
  }
})

test('every mark carries no live text, gradient, filter or bitmap', () => {
  const files = ['brand/patterncast-mark.svg', 'brand/patterncast-mark-16.svg', 'client/public/favicon.svg']
  for (const rel of files) {
    const svg = read(rel)
    assert.ok(!/<text[\s>]/.test(svg), `${rel}: outline the wordmark; live text reflows when a font fails.`)
    assert.ok(!/<(linear|radial)Gradient/.test(svg), `${rel}: a gradient cannot be one colour or embroidered.`)
    assert.ok(!/<filter[\s>]/.test(svg), `${rel}: a filter renders differently per engine and vanishes in print.`)
    assert.ok(!/<image[\s>]/.test(svg), `${rel}: that is a bitmap, not a vector mark.`)
  }
})

test('the favicon stays legible on a dark tab', () => {
  const favicon = read('client/public/favicon.svg')
  assert.ok(
    favicon.includes('prefers-color-scheme:dark'),
    'A bare ink mark is invisible on a dark browser tab. The favicon carries a colour pair; the ' +
      'legacy .ico falls back to the ink tile for the same reason.'
  )
})

test('the wordmark licence is carried, not just claimed', () => {
  assert.ok(
    existsSync(join(ROOT, 'brand/OFL-WorkSans.txt')),
    'docs/brand.md says the wordmark is drawn under the SIL OFL 1.1. Keep the licence in the repo ' +
      'so the claim is checkable.'
  )
  assert.match(read('brand/OFL-WorkSans.txt'), /SIL Open Font License/)
})
