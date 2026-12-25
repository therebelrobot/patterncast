import { test, expect, type Page } from '@playwright/test'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'
import { buildLayeredPatternPdf } from '../../scripts/sample-pdf'

/**
 * The Pattern step's empty and ready states (#139).
 *
 * The empty state makes the local-only promise concrete; the ready state names what is assembled,
 * collapses the layout and layer controls, and carries the person to Calibrate. Import and
 * assembly behaviour is covered by the SVG and tiled-pattern specs.
 */

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

const SQUARE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
  <path d="M0 0 H100 V100 H0 Z" />
</svg>`

const RECT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50">
  <path d="M0 0 H100 V50 H0 Z" />
  <line x1="0" y1="0" x2="100" y2="50" />
</svg>`

async function pick(page: Page, name: string, svg: string): Promise<void> {
  await page.getByLabel('Choose file').setInputFiles({
    name,
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(svg)
  })
}

test('the empty state promises local-only use and names the three steps', async ({ page }) => {
  await page.goto('/app/')
  await expect(page.getByRole('heading', { name: 'Start with your pattern.' })).toBeVisible()
  await expect(page.getByText('read on this device')).toBeVisible()
  await expect(page.getByText('nothing is stored')).toBeVisible()
  await expect(page.getByLabel('Choose file')).toHaveAttribute('accept', '.pdf,.svg,application/pdf,image/svg+xml')
  await expect(page.locator('.pattern-drop-title')).toHaveText('Open a pattern')
  await expect(page.getByText('Choose file')).toBeVisible()

  await expect(page.getByText('HOW IT WORKS')).toBeVisible()
  await expect(page.getByText('PDF or SVG · pages assemble on-device')).toBeVisible()
  await expect(page.getByText('Make 1:1 true')).toBeVisible()
  await expect(page.getByText('Cast it on cloth')).toBeVisible()
  await expect(page.getByText('Nothing leaves this device.')).toBeVisible()
})

test('a ready pattern shows the preview, dimensions, lines and the next step', async ({ page }) => {
  await page.goto('/app/')
  await pick(page, 'square.svg', SQUARE_SVG)

  const summary = page.locator('.pattern-summary')
  await expect(summary).toContainText('square.svg')
  await expect(summary).toContainText('1 page')
  await expect(summary).toContainText('3.94 in × 3.94 in')
  await expect(summary).toContainText('1 line · 1 page')
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()
  await expect(page.locator('.pattern-preview .sheet canvas')).toBeVisible()

  const pages = page.getByRole('button', { name: /Pages & layout/ })
  await expect(pages).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('button', { name: /^Layers/ })).toHaveCount(0)
  await expect(page.getByLabel('DPI')).toHaveCount(0)

  await page.getByRole('button', { name: 'Continue to calibrate →' }).click()
  await expect(steps(page).getByRole('button', { name: 'Calibrate', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(steps(page).getByRole('button', { name: 'Pattern', exact: true })).toHaveAttribute(
    'data-state',
    'done'
  )

  await steps(page).getByRole('button', { name: 'Pattern', exact: true }).click()
  await expect(page.locator('.pattern-summary')).toContainText('square.svg')
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()
})

test('Replace swaps the ready pattern for a new file', async ({ page }) => {
  await page.goto('/app/')
  await pick(page, 'square.svg', SQUARE_SVG)
  await expect(page.locator('.pattern-summary')).toContainText('square.svg')

  await page.getByLabel('Replace pattern').setInputFiles({
    name: 'rect.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(RECT_SVG)
  })
  const summary = page.locator('.pattern-summary')
  await expect(summary).toContainText('rect.svg')
  await expect(summary).not.toContainText('square.svg')
  await expect(summary).toContainText('3.94 in × 1.97 in')
  await expect(summary).toContainText('2 lines · 1 page')
})

test('a multi-page PDF assembles, collapses its layout, and re-assembles from the summary', async ({
  page
}) => {
  await page.goto('/app/')
  await page.getByLabel('Choose file').setInputFiles({
    name: 'tiled.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(buildTiledPatternPdf())
  })

  const pages = page.getByRole('button', { name: /Pages & layout/ })
  await expect(page.getByText('4 pages in the file.')).toBeVisible()
  await expect(pages).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByLabel('Columns')).toHaveValue('2')
  await expect(page.getByLabel('Rows')).toHaveValue('2')
  await expect(page.getByLabel('Fill order')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Layers/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Assemble 4 pages' }).click()
  const summary = page.locator('.pattern-summary')
  await expect(summary).toContainText('tiled.pdf')
  await expect(summary).toContainText('4 pages · 2 × 2 grid · 3/8 in overlap')
  await expect(summary).toContainText('16.16 in ×')
  await expect(summary).toContainText('4 pages')
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()
  await expect(pages).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByLabel('Columns')).toHaveCount(0)

  await pages.click()
  await expect(pages).toHaveAttribute('aria-expanded', 'true')
  await expect(pages).toContainText('4 pages · 2 × 2 · 3/8 in')
  await page.getByLabel('Columns').fill('1')
  await expect(page.getByLabel('Rows')).toHaveValue('4')
  await page.getByRole('button', { name: 'Assemble 4 pages' }).click()

  await expect(summary).toContainText('4 pages · 1 × 4 grid · 3/8 in overlap')
  const box = await page.locator('.pattern-preview .sheet canvas').boundingBox()
  expect(box).not.toBeNull()
  expect((box?.height ?? 0) > (box?.width ?? 0)).toBe(true)
})

test('Layers starts collapsed, names how many are on, and expands to the layer controls', async ({
  page
}) => {
  await page.goto('/app/')
  await page.getByLabel('Choose file').setInputFiles({
    name: 'layered.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(buildLayeredPatternPdf())
  })
  await expect(page.locator('.pattern-summary')).toContainText('1 line')

  const layers = page.getByRole('button', { name: /^Layers/ })
  await expect(layers).toHaveAttribute('aria-expanded', 'false')
  await expect(layers).toContainText('1 of 2 on')
  await expect(page.locator('form.layer-form')).toHaveCount(0)

  await layers.click()
  await expect(layers).toHaveAttribute('aria-expanded', 'true')
  const form = page.locator('form.layer-form')
  await expect(form).toBeVisible()
  await expect(form.getByLabel('Size 40')).toBeChecked()
  await form.getByLabel('Size 44').check()
  await expect(page.locator('.pattern-summary')).toContainText('2 lines')
  await expect(layers).toContainText('2 of 2 on')
})
