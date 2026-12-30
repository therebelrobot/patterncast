import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'

/**
 * Cloth advance on the cast (#160). The transform composition is tested in
 * `test/clothAdvance.test.ts`; this drives the real stage at 390 × 844 through apply → overlay
 * moves → reset, the off-frame warning, and the metric unit.
 *
 * `SHOTS_DIR` writes the PR screenshots.
 */

const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })
const clothAdvance = (page: Page) => page.getByRole('group', { name: 'Cloth advance' })

interface InkStats {
  readonly count: number
  readonly cx: number
  readonly cy: number
  readonly footprint: string
  readonly width: number
  readonly height: number
}

async function inkStats(page: Page): Promise<InkStats> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.overlay')
    if (!canvas) throw new Error('no overlay canvas')
    const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
    if (!data) throw new Error('no image data')
    let count = 0
    let sx = 0
    let sy = 0
    let footprint = 0
    const width = canvas.width
    for (let i = 0; i < data.length; i += 4) {
      if ((data[i + 3] ?? 0) === 0) continue
      const pixel = i / 4
      count += 1
      sx += pixel % width
      sy += Math.floor(pixel / width)
      footprint = (footprint * 31 + i) >>> 0
    }
    return {
      count,
      cx: count > 0 ? sx / count : 0,
      cy: count > 0 ? sy / count : 0,
      footprint: String(footprint),
      width,
      height: canvas.height
    }
  })
}

async function openCast(page: Page, metric = false): Promise<void> {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Pattern', exact: true }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'tiled.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(buildTiledPatternPdf())
  })
  await page.getByRole('button', { name: 'Assemble 4 pages' }).click()

  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  if (metric) await page.getByRole('button', { name: 'Metric', exact: true }).click()
  await page.getByRole('button', { name: 'No printer', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await page.getByLabel('Rectangle width').fill(metric ? '457.2' : '18')
  await page.getByLabel('Rectangle height').fill(metric ? '609.6' : '24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()

  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await expect(page.locator('.stage-status')).toHaveCount(0)
}

async function openTools(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Tools', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Tools' })).toBeVisible()
}

test('a measured cloth advance moves the overlay and Reset returns it', async ({ page }) => {
  await openCast(page)
  await expect.poll(async () => (await inkStats(page)).count).toBeGreaterThan(0)
  const before = await inkStats(page)

  await openTools(page)
  const control = clothAdvance(page)
  await expect(control).toBeVisible()
  await expect(control.getByLabel('Advance distance')).toHaveAttribute('placeholder', '3 in')
  await expect(control).not.toContainText(/\bmm\b/)
  await control.scrollIntoViewIfNeeded()
  await shoot(page, '160-cloth-advance-before-390x844')

  await control.getByLabel('Advance distance').fill('3')
  await expect(control.getByRole('combobox', { name: 'Pull direction' })).toHaveValue('down')
  await control.getByRole('button', { name: 'Apply advance' }).click()
  await expect(control.getByLabel('Accumulated advance')).toHaveText('Down 3 in')
  await control.scrollIntoViewIfNeeded()
  await shoot(page, '160-cloth-advance-after-390x844')

  // The 24 in reference spans half the frame; 3 in is a quarter of that height in image pixels.
  const expectedShift = before.height * 0.0625
  await expect
    .poll(async () => (await inkStats(page)).cy - before.cy)
    .toBeGreaterThan(expectedShift - 2)
  const moved = await inkStats(page)
  expect(moved.cy - before.cy).toBeLessThan(expectedShift + 2)
  expect(Math.abs(moved.cx - before.cx)).toBeLessThan(1.5)
  expect(moved.count).toBeGreaterThan(0)

  const dialog = page.getByRole('dialog', { name: 'Tools' })
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toHaveCount(0)
  await shoot(page, '160-cloth-advance-moved-390x844')

  await openTools(page)
  const reopened = clothAdvance(page)
  await expect(reopened.getByLabel('Accumulated advance')).toHaveText('Down 3 in')
  await reopened.getByRole('button', { name: 'Reset advance' }).click()
  await expect(reopened.getByLabel('Accumulated advance')).toHaveCount(0)
  await expect.poll(async () => (await inkStats(page)).footprint).toBe(before.footprint)
  const reset = await inkStats(page)
  expect(Math.abs(reset.cx - before.cx)).toBeLessThan(0.5)
  expect(Math.abs(reset.cy - before.cy)).toBeLessThan(0.5)
})

test('an advance past the view keeps its value and warns with a reset', async ({ page }) => {
  await openCast(page)
  await expect.poll(async () => (await inkStats(page)).count).toBeGreaterThan(0)

  await openTools(page)
  const control = clothAdvance(page)
  await control.getByLabel('Advance distance').fill('100')
  await control.getByRole('button', { name: 'Apply advance' }).click()

  await expect(control.getByLabel('Accumulated advance')).toHaveText('Down 100 in')
  await expect(control.getByLabel('Advance distance')).toHaveValue('100')
  await expect(control.locator('.cloth-advance-outside')).toContainText(
    'outside the camera view'
  )
  await expect.poll(async () => (await inkStats(page)).count).toBe(0)

  await control.getByRole('button', { name: 'Reset advance' }).click()
  await expect(control.getByLabel('Accumulated advance')).toHaveCount(0)
  await expect(control.locator('.cloth-advance-outside')).toHaveCount(0)
  await expect(control.getByLabel('Advance distance')).toHaveValue('100')
  await expect.poll(async () => (await inkStats(page)).count).toBeGreaterThan(0)
})

test('the advance control follows the metric setting without a stale unit label', async ({
  page
}) => {
  await openCast(page, true)
  await openTools(page)
  const control = clothAdvance(page)
  await expect(control.getByLabel('Advance distance')).toHaveAttribute('placeholder', '76.2 mm')

  await control.getByLabel('Advance distance').fill('25')
  await control.getByRole('combobox', { name: 'Pull direction' }).selectOption('right')
  await control.getByRole('button', { name: 'Apply advance' }).click()
  await expect(control.getByLabel('Accumulated advance')).toHaveText('Right 25 mm')
})
