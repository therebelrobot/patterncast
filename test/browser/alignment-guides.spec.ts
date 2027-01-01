import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'


const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })
const guides = (page: Page) => page.getByRole('group', { name: 'Alignment guides' })

async function openToolsTab(page: Page, tab: string): Promise<void> {
  if (await page.getByRole('dialog', { name: 'Tools' }).count() === 0) {
    await page.getByRole('button', { name: 'Tools', exact: true }).click()
  }
  await page.getByRole('tab', { name: tab, exact: true }).click()
}

async function overlayInk(page: Page): Promise<number> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.overlay')
    if (!canvas) return -1
    const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
    if (!data) return -1
    let count = 0
    for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) count += 1
    return count
  })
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
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()
}

async function openCast(page: Page): Promise<void> {
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
}

test('the guides toggle on the cast canvas, and wrong side follows the mirror', async ({ page }) => {
  await openPattern(page)
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await page.getByRole('button', { name: 'No printer', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()
  await openCast(page)
  await openToolsTab(page, 'Guides')

  const grid = guides(page).getByLabel('Grid')
  const border = guides(page).getByLabel('Pattern border')
  const paper = guides(page).getByLabel('Paper sheet')
  const wrongSide = guides(page).getByLabel('Wrong side')
  for (const toggle of [grid, border, paper, wrongSide]) {
    await expect(toggle).not.toBeChecked()
  }
  await expect(guides(page).getByRole('combobox', { name: 'Paper' })).toHaveCount(0)

  await expect.poll(() => overlayInk(page)).toBeGreaterThan(0)
  const before = await overlayInk(page)
  await shoot(page, 'guides-before')

  await grid.check()
  await border.check()
  await paper.check()
  await expect(guides(page).getByRole('combobox', { name: 'Paper' })).toBeVisible()
  await expect.poll(() => overlayInk(page)).toBeGreaterThan(before)
  const withGeometry = await overlayInk(page)
  await shoot(page, 'guides-geometry')

  // Mirroring the piece is what arms the wrong-side mark.
  await openToolsTab(page, 'Adjust')
  await page.getByRole('group', { name: 'Pattern transform' }).getByRole('button', { name: 'Mirror horizontally' }).click()
  await openToolsTab(page, 'Guides')
  await wrongSide.check()
  await guides(page).getByRole('combobox', { name: 'Paper' }).selectOption('a4')
  await expect.poll(() => overlayInk(page)).toBeGreaterThan(withGeometry)
  const withWrongSide = await overlayInk(page)
  await shoot(page, 'guides-after')

  for (const toggle of [grid, border, paper, wrongSide]) await toggle.uncheck()
  await expect.poll(() => overlayInk(page)).toBeLessThan(withWrongSide)
})
