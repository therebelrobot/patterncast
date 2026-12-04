import { test, expect, type Page } from '@playwright/test'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'

/**
 * A tiled pattern, assembled in the real app.
 *
 * The unit tests check the grid maths; this checks the whole path a person actually takes: pick a
 * four-page PDF, get the squarest grid, assemble, and see one drawing with its bounds. The fixture
 * is generated in the test rather than stored, so the repo still carries no binary pattern
 * (`scripts/spike/tiled-pattern.ts`).
 */

const SHOTS_DIR = process.env.SHOTS_DIR

async function openTiled(page: Page): Promise<void> {
  await page.goto('/app/')
  await page.getByRole('button', { name: 'Pattern', exact: true }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'tiled.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(buildTiledPatternPdf())
  })
  await expect(page.getByText('4 pages in the file.')).toBeVisible()
}

/** How much ink the preview actually has, sampled coarsely so it stays cheap. */
async function painted(page: Page): Promise<{ width: number; height: number; dark: number } | null> {
  return page.evaluate(() => {
    const canvas = document.querySelector('.sheet canvas')
    if (!(canvas instanceof HTMLCanvasElement)) return null
    const context = canvas.getContext('2d')
    if (!context) return null
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let dark = 0
    for (let i = 0; i < data.length; i += 4 * 97) if ((data[i] ?? 255) < 140) dark += 1
    return { width: canvas.width, height: canvas.height, dark }
  })
}

test('a four-page tiled pattern becomes one drawing', async ({ page }) => {
  await openTiled(page)

  // The squarest grid for four pages, and the file's own count, before anything is assembled.
  await expect(page.getByLabel('Columns')).toHaveValue('2')
  await expect(page.getByLabel('Rows')).toHaveValue('2')

  await page.getByRole('button', { name: 'Assemble 4 pages' }).click()

  const summary = page.locator('section.ingest p.note').filter({ hasText: 'Casting' })
  await expect(summary).toContainText('pages 1–4 in 2 × 2')
  // Imperial is the default, so the assembled bounds read in inches.
  await expect(summary).toContainText(/\d+\.\d+ in × \d+\.\d+ in/)
  await expect(summary).toContainText(/\d+ lines/)

  // Two A4 pages less the 3/8 in overlap: 16.16 in across.
  await expect(summary).toContainText('16.16 in ×')

  const ink = await painted(page)
  expect(ink).not.toBeNull()
  expect(ink?.width ?? 0).toBeGreaterThan(0)
  expect(ink?.dark ?? 0).toBeGreaterThan(50)

  if (SHOTS_DIR) {
    await page.screenshot({ path: `${SHOTS_DIR}/50-assembled-2x2.png`, fullPage: true })
  }
})

test('the arrangement can be corrected before casting', async ({ page }) => {
  await openTiled(page)

  // One column: the app lays the pages down instead of across.
  await page.getByLabel('Columns').fill('1')
  await expect(page.getByLabel('Rows')).toHaveValue('4')
  await page.getByLabel('Fill').selectOption('column')
  await page.getByRole('button', { name: 'Assemble 4 pages' }).click()

  const summary = page.locator('section.ingest p.note').filter({ hasText: 'Casting' })
  await expect(summary).toContainText('pages 1–4 in 1 × 4')

  // Four A4 pages in a column are tall: the preview has to be taller than it is wide.
  const box = await page.locator('.sheet canvas').boundingBox()
  expect(box).not.toBeNull()
  expect((box?.height ?? 0) > (box?.width ?? 0)).toBe(true)

  if (SHOTS_DIR) {
    await page.screenshot({ path: `${SHOTS_DIR}/50-assembled-1x4.png`, fullPage: true })
  }
})
