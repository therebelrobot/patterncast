import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'

/**
 * The cast's line-colour presets (#54). Colour is presentation only: this spec proves it by
 * counting the pixels the overlay paints and checking that a single-stroke change repaints them
 * in a new colour without changing which pixels are covered. The high-contrast preset adds a halo.
 *
 * `SHOTS_DIR` writes the before/after pictures that go on the PR.
 */

const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })
const colours = (page: Page) => page.getByRole('group', { name: 'Overlay colour' })

async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  )
}

async function openPattern(page: Page): Promise<void> {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Pattern', exact: true }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'tiled.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(buildTiledPatternPdf())
  })
  await page.getByRole('button', { name: 'Assemble 4 pages' }).click()
}

async function openCast(page: Page): Promise<void> {
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await page.getByRole('button', { name: 'No printer', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()

  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await expect(page.locator('.stage-status')).toHaveCount(0)
  await page.getByRole('button', { name: 'Tools', exact: true }).click()
}

async function openToolsTab(page: Page, tab: string): Promise<void> {
  if (await page.getByRole('dialog', { name: 'Tools' }).count() === 0) {
    await page.getByRole('button', { name: 'Tools', exact: true }).click()
  }
  await page.getByRole('tab', { name: tab, exact: true }).click()
}

interface Ink {
  readonly count: number
  readonly colours: readonly (readonly [number, number, number, number])[]
  readonly footprint: string
}

async function ink(page: Page): Promise<Ink> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.overlay')
    if (!canvas) throw new Error('no overlay canvas')
    const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
    if (!data) throw new Error('no image data')
    const tally = new Map<string, number>()
    let count = 0
    let footprint = 0
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] ?? 0
      if (alpha === 0) continue
      count += 1
      footprint = (footprint * 31 + i) >>> 0
      if (alpha === 255) {
        const key = `${data[i]},${data[i + 1]},${data[i + 2]}`
        tally.set(key, (tally.get(key) ?? 0) + 1)
      }
    }
    const colours = [...tally.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([key, pixels]) => {
        const [r, g, b] = key.split(',').map(Number)
        return [r ?? 0, g ?? 0, b ?? 0, pixels] as const
      })
    return { count, colours, footprint: String(footprint) }
  })
}

test('line colour changes the stroke, not the pattern', async ({ page }) => {
  await openPattern(page)
  await openCast(page)
  await openToolsTab(page, 'Display')

  const control = colours(page)
  await expect(control.getByRole('button', { name: 'Pink' })).toHaveAttribute('aria-pressed', 'true')
  await settle(page)
  const before = await ink(page)
  expect(before.count).toBeGreaterThan(0)
  expect(before.colours[0]?.slice(0, 3)).toEqual([255, 45, 85])
  await shoot(page, 'before-390x844')

  await control.getByRole('button', { name: 'Light' }).click()
  await expect(control.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true')
  await settle(page)
  const light = await ink(page)
  expect(light.colours[0]?.slice(0, 3)).toEqual([255, 253, 247])
  // A single stroke covers exactly the same pixels whatever its colour.
  expect(light.footprint).toEqual(before.footprint)
  expect(light.count).toEqual(before.count)

  await control.getByRole('button', { name: 'Dark' }).click()
  await settle(page)
  const dark = await ink(page)
  expect(dark.colours[0]?.slice(0, 3)).toEqual([22, 22, 26])
  expect(dark.footprint).toEqual(before.footprint)

  await control.getByRole('button', { name: 'High contrast' }).click()
  await expect(control.getByRole('button', { name: 'High contrast' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await settle(page)
  const contrast = await ink(page)
  const dominant = contrast.colours.slice(0, 2).map((c) => c.slice(0, 3))
  expect(dominant).toContainEqual([22, 22, 26])
  expect(dominant).toContainEqual([255, 253, 247])
  // The halo makes the line thicker; the core reads against it.
  expect(contrast.count).toBeGreaterThan(before.count)
  await shoot(page, 'after-390x844')

  // A presentation choice cannot move or resize the pattern.
  await openToolsTab(page, 'Adjust')
  await expect(
    page.getByRole('group', { name: 'Pattern transform' }).locator('button[aria-pressed="true"]')
  ).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Pattern size' }).locator('output')).toHaveText('100%')
})

test('alignment guides share the chosen line colour', async ({ page }) => {
  await openPattern(page)
  await openCast(page)
  await openToolsTab(page, 'Display')

  const control = colours(page)
  await control.getByRole('button', { name: 'Light' }).click()
  await openToolsTab(page, 'Guides')
  await page.getByLabel('Grid').check()
  await settle(page)
  const light = await ink(page)
  expect(light.count).toBeGreaterThan(0)
  expect(light.colours[0]?.slice(0, 3)).toEqual([255, 253, 247])
  // If guides kept the old fixed pink, their full-alpha pixels would still be painted here.
  expect(light.colours.some((c) => c[0] === 255 && c[1] === 45 && c[2] === 85)).toBe(false)

  await openToolsTab(page, 'Display')
  await control.getByRole('button', { name: 'Pink' }).click()
  await settle(page)
  const pink = await ink(page)
  expect(pink.colours[0]?.slice(0, 3)).toEqual([255, 45, 85])
  expect(pink.footprint).toEqual(light.footprint)
})
