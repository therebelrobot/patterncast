import { test, expect, type Page } from '@playwright/test'
import { buildLayeredPatternPdf, buildSamplePatternPdf } from '../../scripts/sample-pdf'

/**
 * PDF optional-content layers: the document's own visible state is cast, and toggling a layer
 * re-extracts the same bytes without asking for the file again.
 */

async function pick(page: Page, name: string, bytes: Uint8Array): Promise<void> {
  await page.goto('/app/')
  await page.getByRole('button', { name: 'Pattern', exact: true }).click()
  await expect(page.getByText('Start with your pattern.')).toBeVisible()
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: 'application/pdf',
    buffer: Buffer.from(bytes)
  })
}

function summary(page: Page) {
  return page.locator('.pattern-summary')
}

test('a layered PDF lists its layers, casts the default ones, and toggles them', async ({ page }) => {
  await pick(page, 'layered.pdf', buildLayeredPatternPdf())

  await expect(summary(page)).toContainText('1 line')
  await page.getByRole('button', { name: /^Layers/ }).click()
  const layerForm = page.locator('form.layer-form')
  await expect(layerForm).toBeVisible()
  await expect(layerForm.getByLabel('Size 40')).toBeChecked()
  await expect(layerForm.getByLabel('Size 44')).not.toBeChecked()
  await expect(layerForm.getByRole('status')).toContainText('1 of 2 layers on')

  await layerForm.getByLabel('Size 44').check()
  await expect(summary(page)).toContainText('2 lines')
  await expect(layerForm.getByRole('status')).toContainText('2 of 2 layers on')

  await layerForm.getByRole('button', { name: 'All off' }).click()
  await expect(summary(page)).toContainText('0 lines')
  await expect(layerForm.getByRole('status')).toContainText('0 of 2 layers on')

  await layerForm.getByRole('button', { name: 'All on' }).click()
  await expect(summary(page)).toContainText('2 lines')

  await layerForm.getByLabel('Size 40').uncheck()
  await expect(summary(page)).toContainText('1 line')
  await expect(layerForm.getByRole('status')).toContainText('1 of 2 layers on')
})

test('a PDF with no optional-content layers shows no Layers control', async ({ page }) => {
  await pick(page, 'plain.pdf', buildSamplePatternPdf())

  await expect(summary(page)).toContainText('3 lines')
  await expect(page.locator('form.layer-form')).toHaveCount(0)
})
