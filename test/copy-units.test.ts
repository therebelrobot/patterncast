import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SOCIAL_LINKS } from '../client/social'

/**
 * The landing page is a public artifact, so its copy is checked like one.
 *
 * **Imperial is the default.** Sewing still works in inches, the ruler on the wall is usually an
 * imperial one, and the calibration sheet is printed on Letter. A page that talks in millimetres
 * while the tool defaults to inches is the same defect as a surface printing "mm" while the app
 * is set to inches — see https://github.com/therebelrobot/patterncast/issues/46. This test is the
 * executable form of that rule: it was written after a landing mockup used "1.5 cm" and
 * "±0.4 mm" throughout (2026-12-03).
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8')

const landing = read('client/index.html')

test('the landing page does not talk in millimetres or centimetres', () => {
  const metric = [...landing.matchAll(/\b\d[\d.,/ ]*\s?(?:mm|cm)\b/gi)].map((m) => m[0])
  assert.deepEqual(
    metric,
    [],
    `Found ${JSON.stringify(metric)}. The landing speaks inches and Letter, like the app does. ` +
      'If a metric figure ships, pair it with the inch figure and extend this test to require the ' +
      'pair rather than deleting the check.'
  )
})

test('the landing page names Letter paper, not A4, as the sheet', () => {
  assert.match(
    landing,
    /Letter/,
    'The calibration sheet is printed on Letter by default (test/sheet.test.ts holds the default); ' +
      'the landing page says so on the "print the sheet" step.'
  )
  assert.doesNotMatch(
    landing,
    /\bA4\b/,
    'A4 is offered, never presented as the default. Do not name it on the landing page.'
  )
})

test('metadata points at this origin with an absolute URL', () => {
  assert.match(landing, /<link rel="canonical" href="https:\/\/patterncast\.net\/" \/>/)
  assert.match(landing, /<meta property="og:url" content="https:\/\/patterncast\.net\/" \/>/)
  assert.match(landing, /<meta property="og:image" content="https:\/\/patterncast\.net\/og\.png" \/>/)
  assert.match(landing, /name="twitter:card" content="summary_large_image"/)
  // The CTA is the app, which now lives one route deeper than the landing page.
  assert.match(landing, /href="\/app\/"/, 'The primary CTA opens the tool at /app/.')
})

test('the social preview image is the size the meta tags claim', () => {
  const file = join(ROOT, 'client/public/og.png')
  assert.ok(existsSync(file), 'client/public/og.png is referenced by the Open Graph tags.')
  const png = readFileSync(file)
  // IHDR: 8-byte signature, 4-byte length, "IHDR", then width and height as big-endian uint32.
  assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG')
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  assert.deepEqual(
    [width, height],
    [1200, 630],
    'brand/og-card.html is rendered at 1200×630; the og:image:width/height tags say so.'
  )
})

test('the footer links the same accounts as the app', () => {
  for (const link of SOCIAL_LINKS) {
    assert.ok(
      landing.includes(`href="${link.href}"`),
      `${link.label} is in client/social.ts but missing from the landing footer; the two surfaces ` +
        'must not disagree about where the project lives.'
    )
  }
})

/**
 * Who the page is for (#69). A visitor who owns a projector is the most likely person to search for
 * this, and the most likely to be in the wrong place. The page has to say so before they commit to
 * a rig, recommend the tool that does fit, and make no claim of affiliation with it.
 */
test('the landing page says who it is for, and points projector owners elsewhere', () => {
  assert.match(landing, /no projector needed/i, 'The hero says it above the fold.')
  assert.match(landing, /Pattern Projector/, 'Name the recommended tool, not only its URL.')
  assert.match(
    landing,
    /href="https:\/\/www\.patternprojector\.com\/en"[^>]*rel="noopener noreferrer"/,
    'The outbound link opens in a new tab and cannot reach back into this page.'
  )
  assert.match(
    landing,
    /independently made/i,
    'A recommendation is not an affiliation; the page says the other project is separate.'
  )
})

test('the landing page states the deal in its own voice', () => {
  for (const [claim, pattern] of [
    ['free', /\bfree\b/i],
    ['no account', /no account/i],
    ['nothing stored', /nothing stored/i],
    ['open source', /open source/i]
  ] as const) {
    assert.match(landing, pattern, `The page has to say "${claim}" itself, not only link to it.`)
  }
  // The licence link goes to the licence, not to the repository root.
  assert.match(
    landing,
    /href="https:\/\/github\.com\/therebelrobot\/patterncast\/blob\/main\/LICENSE"/,
    'The licence is linked where it can be read.'
  )
})

test('the landing page sells nothing', () => {
  assert.doesNotMatch(landing, /<form\b/i, 'There is no email capture and nothing to submit.')
  assert.doesNotMatch(
    landing,
    /\b(?:pricing|plans|free trial|subscribe|newsletter|sign up|testimonials?)\b/i,
    'This is one person’s tool, given away: no commercial framing belongs on the page.'
  )
})

test('the field notes keep the honesty about accuracy', () => {
  assert.match(landing, /1\/64 in at the marker/, 'The measured error stays on the page.')
  assert.match(
    landing,
    /draped cloth breaks the\s+maths/i,
    'Camera casting is not the same as an overhead projector; the caveat stays.'
  )
})

/**
 * The landing page's accessibility and performance claim is measured here rather than asserted in
 * a PR description. Lighthouse itself is not installed on this machine, so these are the parts of
 * its audit that can be checked offline and deterministically: no JavaScript to parse, no request
 * beyond the page's own files, and text contrast computed from the tokens.
 */

const tokens = read('client/tokens.css')

const tokenValue = (name: string, scheme: 'light' | 'dark'): string => {
  const block = scheme === 'light' ? tokens : tokens.slice(tokens.indexOf('prefers-color-scheme'))
  const match = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(block)
  assert.ok(match?.[1], `client/tokens.css has no ${name} in the ${scheme} scheme`)
  return match[1]
}

/** WCAG 2.x relative luminance. */
const luminance = (hex: string): number => {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

const contrast = (a: string, b: string): number => {
  const first = luminance(a)
  const second = luminance(b)
  const light = Math.max(first, second)
  const dark = Math.min(first, second)
  return (light + 0.05) / (dark + 0.05)
}

test('the landing page ships no JavaScript', () => {
  assert.doesNotMatch(
    landing,
    /<script\b/i,
    'The landing is static HTML. Adding a script would put parsing between the person and the ' +
      'first line, and there is nothing on the page that needs one.'
  )
  assert.doesNotMatch(
    landing,
    /<(?:img|iframe|video|audio)\b/i,
    'Everything drawn is SVG or the wordmark mask; a binary would be a request and a payload.'
  )
})

test('the landing page makes no request it does not own', () => {
  // Metadata URLs are not fetched (canonical, og:*, twitter:*), and a link to another project is a
  // navigation, not a request: nothing loads from patternprojector.com until someone clicks. Any
  // other absolute reference would be an asset served by someone else's server.
  const references = [...landing.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]!)
  const allowed = new Set([
    'https://patterncast.net/',
    'https://patterncast.net/og.png',
    'https://github.com/therebelrobot/patterncast',
    'https://github.com/therebelrobot/patterncast/blob/main/LICENSE',
    // Recommended, not embedded: a link is not a request (see #69).
    'https://www.patternprojector.com/en',
    'https://www.instagram.com/patterncastnet/',
    'https://www.tiktok.com/@patterncastnet'
  ])
  assert.deepEqual(
    references.filter((url) => !allowed.has(url)),
    [],
    'A link is fine; an asset from another origin is a network request the page promised not to make.'
  )
})

test('landing text clears 4.5:1 contrast in both schemes', () => {
  for (const scheme of ['light', 'dark'] as const) {
    const ink = tokenValue('--ink', scheme)
    const paper = tokenValue('--paper', scheme)
    const muted = tokenValue('--muted', scheme)
    // Body copy and the field notes are muted; headings and the hero are ink.
    assert.ok(contrast(ink, paper) >= 4.5, `ink on paper is ${contrast(ink, paper).toFixed(1)}:1 in ${scheme}`)
    assert.ok(
      contrast(muted, paper) >= 4.5,
      `muted on paper is ${contrast(muted, paper).toFixed(1)}:1 in ${scheme}; small label text needs 4.5:1`
    )
  }
})
