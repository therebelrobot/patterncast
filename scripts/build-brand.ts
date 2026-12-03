#!/usr/bin/env node
/**
 * build-brand.ts — compose the patterncast logo family from its three sources.
 *
 * Sources (hand-made, committed):
 *   brand/patterncast-mark.svg        the mark, on a 32-unit grid
 *   brand/patterncast-mark-16.svg     the 16 px drawing, on a 16-unit grid
 *   brand/patterncast-wordmark.svg    the wordmark, outlined (see docs/brand.md)
 *
 * Derived (written by this script — never edit by hand):
 *   brand/patterncast-wordmark-reverse.svg
 *   brand/patterncast-lockup.svg            + -reverse
 *   brand/patterncast-lockup-stacked.svg    + -reverse
 *   brand/patterncast-appicon.svg           + -maskable
 *   brand/patterncast-avatar.svg
 *   client/public/favicon.svg
 *
 * The lockup is geometry, not taste: every gap comes from the mark's internal
 * unit u (its 3.2-unit stroke on the 32-unit box), so the family scales as one
 * thing. Change the source art, re-run `node scripts/build-brand.ts`, and the
 * whole family follows. `test/brand.test.ts` asserts the sources still match
 * the numbers this file assumes, and that the committed family is not stale.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BRAND = join(ROOT, 'brand')
const PUBLIC = join(ROOT, 'client', 'public')

export const INK = '#16161a'
export const PAPER = '#fbfaf7'

/** The mark's internal unit: its stroke, 3.2 on the 32-unit box. */
export const UNIT = 3.2
export const MARK_BOX = 32
/** Lockup gap, and the clear space the usage sheet publishes. */
export const GAP = 4 * UNIT
export const CLEAR = 3 * UNIT

/**
 * Wordmark geometry, fixed when the face was outlined: a 1000-unit em, a
 * 500-unit x-height, and a baseline 647 units down the artboard. `xHeightOf`
 * is the ratio the direction sheet used — the wordmark's x-height is 0.44 of
 * the icon box, which is what makes the two sit together.
 */
export const WORDMARK_GEOMETRY = { width: 5523.1, height: 857, xHeight: 500, baseline: 647 }
export const XHEIGHT_RATIO = 0.44

const read = (file: string) => readFileSync(join(BRAND, file), 'utf8')

function inner(svg: string): string {
  const body = svg.match(/<svg[^>]*>([\s\S]*)<\/svg>\s*$/)?.[1]
  if (body === undefined) throw new Error('no <svg> body')
  return body.trim()
}

function attrs(svg: string, name: string): string {
  const value = svg.match(new RegExp(`${name}="([^"]+)"`))?.[1]
  if (value === undefined) throw new Error(`no ${name}`)
  return value
}

const MARK = read('patterncast-mark.svg')
const MARK_16 = read('patterncast-mark-16.svg')
const WORDMARK_SVG = read('patterncast-wordmark.svg')

if (attrs(MARK, 'viewBox') !== `0 0 ${MARK_BOX} ${MARK_BOX}`) {
  throw new Error(`patterncast-mark.svg must be a ${MARK_BOX}-unit square`)
}

const markBody = inner(MARK)
const mark16Body = inner(MARK_16)
const wordmarkBody = inner(WORDMARK_SVG)

/** An SVG root. `color` unset leaves currentColor to the context; set it to pin a colourway. */
const svg = (viewBox: string, body: string, color: string | null, title = 'patterncast') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" focusable="false"` +
  `${color ? ` style="color:${color}"` : ''}>\n  <title>${title}</title>\n${body}\n</svg>\n`

const scale = (XHEIGHT_RATIO * MARK_BOX) / WORDMARK_GEOMETRY.xHeight
const wmWidth = WORDMARK_GEOMETRY.width * scale
const wmHeight = WORDMARK_GEOMETRY.height * scale
/** Where the wordmark's artboard must sit so its x-height centres on the icon box. */
const wmBaselineCentre = (WORDMARK_GEOMETRY.baseline - WORDMARK_GEOMETRY.xHeight / 2) * scale
const wmDy = MARK_BOX / 2 - wmBaselineCentre

const wordmarkGroup = (x: number, y: number) =>
  `  <g transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(5)})">\n` +
  `${wordmarkBody.replace(/^/gm, '  ')}\n  </g>`

const markGroup = (x: number, y: number, s = 1) =>
  `  <g transform="translate(${x} ${y})${s === 1 ? '' : ` scale(${s})`}">\n` +
  `${markBody.replace(/^/gm, '  ')}\n  </g>`

// --- lockups ---------------------------------------------------------------
const lockupW = MARK_BOX + GAP + wmWidth
const lockupBody = `${markGroup(0, 0)}\n${wordmarkGroup(MARK_BOX + GAP, wmDy)}`
const lockupViewBox = `0 0 ${lockupW.toFixed(1)} ${MARK_BOX}`

/**
 * The stacked lockup draws the mark at 1.5x, not at the horizontal lockup's 32 units.
 * A 32-unit mark sitting above a 155-unit wordmark reads as a stray dot; the fix is a
 * redraw at a larger size, which is the reason a stacked lockup exists as its own
 * drawing rather than as the horizontal one reflowed.
 */
const STACKED_MARK = MARK_BOX * 1.5
const stackedW = Math.max(STACKED_MARK, wmWidth)
const stackedH = STACKED_MARK + GAP + wmHeight
const stackedBody =
  `${markGroup((stackedW - STACKED_MARK) / 2, 0, 1.5)}\n` +
  `${wordmarkGroup((stackedW - wmWidth) / 2, STACKED_MARK + GAP)}`
const stackedViewBox = `0 0 ${stackedW.toFixed(1)} ${stackedH.toFixed(1)}`

// --- app icon: the mark reversed on the ink tile ---------------------------
const TILE = 512
const markScalePrimary = 0.6
const markScaleMaskable = 0.46
const tile = (markScale: number) => {
  const offset = ((TILE - TILE * markScale) / 2).toFixed(1)
  return (
    `  <!-- A solid ink tile, because an app icon is placed on surfaces nobody\n` +
    `       controls and the mark is line art. Never pre-rounded: every host masks it. -->\n` +
    `  <rect width="${TILE}" height="${TILE}" fill="${INK}"/>\n` +
    `  <g transform="translate(${offset} ${offset}) scale(${(TILE * markScale / MARK_BOX).toFixed(4)})" style="color:${PAPER}">\n` +
    `${markBody.replace(/^/gm, '  ')}\n  </g>`
  )
}

// --- social avatar: the one place the mark is not one colour --------------
/**
 * A pastel field, a gradient corner to corner, and the mark burned into it.
 * `color-burn` divides by the ink, so the field shows through the mark as hue:
 * magenta where the field is rose, blue where it is sky. That is the whole
 * point of the effect and the reason this file is not one colour.
 *
 * The exception is deliberate and scoped — docs/brand.md, "Social media
 * avatars". Everything else in the family stays ink or paper.
 *
 * 80% of the tile is as large as the mark can sit and still keep its corner
 * crosses inside a circular crop. The same file is the master for both masks:
 * a square shows it with a 10% margin, a circle cuts only the field, and the
 * cross tips stay inside the radius either way.
 *
 * Two drawings ship. The avatar insets the mark to 80%, so a 32 px tile carries
 * only a 25.6 px mark and the four crosses fuse into a hash. The 16-unit bracket
 * drawing is therefore used from 48 px down, not from 16 px down as it is for
 * the bare mark.
 */
export const AVATAR = {
  tile: 512,
  markScale: 0.8,
  field: ['#f8d2d8', '#cfe2f4'],
  ink: '#2a2430',
  burn: 0.84
} as const

const avatar = (body: string, unit: number) => {
  const size = AVATAR.tile
  const offset = ((size - size * AVATAR.markScale) / 2).toFixed(1)
  const scaleFactor = ((size * AVATAR.markScale) / unit).toFixed(4)
  return (
    `  <!-- Riso: the mark is burned into the field, not laid on top of it. -->\n` +
    `  <defs>\n` +
    `    <linearGradient id="avatar-field" x1="0" y1="0" x2="1" y2="1">\n` +
    `      <stop offset="0" stop-color="${AVATAR.field[0]}"/>\n` +
    `      <stop offset="1" stop-color="${AVATAR.field[1]}"/>\n` +
    `    </linearGradient>\n` +
    `  </defs>\n` +
    `  <g style="isolation:isolate">\n` +
    `    <rect width="${size}" height="${size}" fill="url(#avatar-field)"/>\n` +
    `    <g transform="translate(${offset} ${offset}) scale(${scaleFactor})"` +
    ` opacity="${AVATAR.burn}" style="mix-blend-mode:color-burn;color:${AVATAR.ink}">\n` +
    `${body.replace(/^/gm, '  ')}\n` +
    `    </g>\n` +
    `  </g>`
  )
}

// --- the favicon: one file, legible on a light and a dark tab --------------
const favicon =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MARK_BOX} ${MARK_BOX}" role="img" focusable="false">\n` +
  `  <title>patterncast</title>\n` +
  `  <style>svg{color:${INK}}@media (prefers-color-scheme:dark){svg{color:${PAPER}}}</style>\n` +
  `${markBody}\n</svg>\n`

/**
 * Every derived file, as `[path relative to the repo root, contents]`.
 *
 * Pure: it reads the three sources and returns strings, writing nothing. `build()`
 * writes them. `test/brand.test.ts` compares the committed files against this, so a
 * source edit that was not followed by a build fails instead of shipping a stale family.
 */
export function family(): Array<[string, string]> {
  const files: Array<[string, string]> = [
    ['patterncast-wordmark-reverse.svg', svg(attrs(WORDMARK_SVG, 'viewBox'), wordmarkBody, PAPER)],
    ['patterncast-lockup.svg', svg(lockupViewBox, lockupBody, null)],
    ['patterncast-lockup-reverse.svg', svg(lockupViewBox, lockupBody, PAPER)],
    ['patterncast-lockup-stacked.svg', svg(stackedViewBox, stackedBody, null)],
    ['patterncast-lockup-stacked-reverse.svg', svg(stackedViewBox, stackedBody, PAPER)],
    ['patterncast-appicon.svg', svg(`0 0 ${TILE} ${TILE}`, tile(markScalePrimary), null)],
    ['patterncast-appicon-maskable.svg', svg(`0 0 ${TILE} ${TILE}`, tile(markScaleMaskable), null)],
    ['patterncast-avatar.svg', svg(`0 0 ${AVATAR.tile} ${AVATAR.tile}`, avatar(markBody, MARK_BOX), null)],
    ['patterncast-avatar-16.svg', svg(`0 0 ${AVATAR.tile} ${AVATAR.tile}`, avatar(mark16Body, 16), null)],
    ['patterncast-mark-reverse.svg', svg(attrs(MARK, 'viewBox'), markBody, PAPER)],
    ['patterncast-mark-16-reverse.svg', svg(attrs(MARK_16, 'viewBox'), mark16Body, PAPER)]
  ]
  return [
    ...files.map(([file, body]) => [`brand/${file}`, body] as [string, string]),
    ['client/public/favicon.svg', favicon],
    // The landing hero draws the wordmark as a mask so it inherits currentColor and cannot
    // reflow when a font fails to load. It is a copy of the brand source, not a second drawing.
    ['client/public/patterncast-wordmark.svg', svg(attrs(WORDMARK_SVG, 'viewBox'), wordmarkBody, null)]
  ]
}

export function build(): string[] {
  const written = family().map(([rel, body]) => {
    writeFileSync(join(ROOT, rel), body, 'utf8')
    return rel
  })
  return written
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const rel of build()) console.log(`  ${rel}`)
  console.log(`\nunit u=${UNIT}  gap=${GAP} (4u)  clear space=${CLEAR} (3u)`)
  console.log(`lockup ${lockupViewBox}   stacked ${stackedViewBox}`)
}
