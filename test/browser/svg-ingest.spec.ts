import { test, expect, type Page } from '@playwright/test'

/**
 * An SVG goes through the same picker and cast as a PDF. These tests drive the real app so the
 * file-type branch, the DPI affordance and the readable refusal are checked together, not just
 * the pure parser.
 */

const MM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50">
  <path d="M0 0 H100 V50 H0 Z" />
  <line x1="0" y1="0" x2="100" y2="50" />
</svg>`

const UNITLESS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48" viewBox="0 0 96 48">
  <path d="M0 0 H96 V48 H0 Z" />
</svg>`

const MISMATCHED_VIEWBOX_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 100">
  <path d="M0 0 H100" />
</svg>`

const RASTER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm">
  <image href="data:image/png;base64,AAAA" width="100" height="50" />
</svg>`

const WIDTH_ONLY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" viewBox="0 0 100 50">
  <path d="M0 0 H100 V50 H0 Z" />
</svg>`

const SHAPE_UNITS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm">
  <rect x="5mm" y="5mm" width="40mm" height="40mm" />
  <circle cx="70mm" cy="25mm" r="20mm" />
  <ellipse cx="25mm" cy="75mm" rx="20mm" ry="15mm" />
</svg>`

async function pick(page: Page, name: string, svg: string): Promise<void> {
  await page.goto('/app/')
  await page.getByRole('button', { name: 'Pattern', exact: true }).click()
  await expect(page.getByText('Start with your pattern.')).toBeVisible()
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(svg)
  })
}

function summary(page: Page) {
  return page.locator('.pattern-summary')
}

test('an SVG with physical units opens at its true size', async ({ page }) => {
  await pick(page, 'pattern.svg', MM_SVG)

  await expect(summary(page)).toContainText('pattern.svg')
  await expect(summary(page)).toContainText('3.94 in × 1.97 in')
  await expect(summary(page)).toContainText('2 lines')
  await expect(page.getByLabel('DPI')).toHaveCount(0)
})

test('a mismatched viewBox keeps the physical page size', async ({ page }) => {
  await pick(page, 'mismatch.svg', MISMATCHED_VIEWBOX_SVG)

  await expect(summary(page)).toContainText('3.94 in × 1.97 in')
  await expect(summary(page)).toContainText('1 line')
})

test('an SVG with one physical dimension derives the other from its viewBox', async ({ page }) => {
  await pick(page, 'width-only.svg', WIDTH_ONLY_SVG)

  await expect(summary(page)).toContainText('3.94 in × 1.97 in')
  await expect(page.getByLabel('DPI')).toHaveCount(0)
})

test('basic shapes with physical units are rendered, not dropped', async ({ page }) => {
  await pick(page, 'shapes.svg', SHAPE_UNITS_SVG)

  await expect(summary(page)).toContainText('3 lines')
  await expect(summary(page)).toContainText('3.94 in × 3.94 in')
  await expect(page.locator('p.note.error')).toHaveCount(0)
})
test('a unitless SVG can be sized by choosing a DPI', async ({ page }) => {
  await pick(page, 'unitless.svg', UNITLESS_SVG)

  await page.getByRole('button', { name: /Pages & layout/ }).click()
  await expect(page.getByLabel('DPI')).toBeVisible()
  await expect(summary(page)).toContainText('1 in × 0.5 in')

  await page.getByLabel('DPI').fill('200')
  await expect(summary(page)).toContainText('0.48 in × 0.24 in')
})

test('a raster-only SVG is refused with a readable message', async ({ page }) => {
  await pick(page, 'scan.svg', RASTER_SVG)

  await expect(page.locator('p.note.error')).toContainText('vector outlines')
  await expect(summary(page)).toHaveCount(0)
})
