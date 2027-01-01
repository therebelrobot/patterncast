import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'

/**
 * Returning to the Pattern step keeps the assembled layout in the form.
 *
 * The file and assembled pattern survive a trip to Calibrate, but the layout form used to remount
 * at the default grid, so re-assembling silently replaced the chosen grid, order and overlap.
 */

const SHOTS_DIR = process.env.SHOTS_DIR
const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

test('the layout form remembers the assembled grid, order and overlap', async ({ page }) => {
  await page.goto('/app/')
  await page.getByLabel('Choose file').setInputFiles({
    name: 'tiled.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(buildTiledPatternPdf())
  })
  await page.getByLabel('Columns').fill('3')
  await page.getByLabel('Fill order').selectOption('column')
  await page.getByLabel('Overlap').fill('1/2')
  await page.getByRole('button', { name: 'Assemble 4 pages' }).click()

  const summary = page.locator('.pattern-summary')
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()
  await expect(summary).toContainText('4 pages · 3 × 2 grid · 1/2 in overlap')

  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await steps(page).getByRole('button', { name: 'Pattern', exact: true }).click()
  await expect(summary).toContainText('4 pages · 3 × 2 grid · 1/2 in overlap')

  await page.getByRole('button', { name: /Pages & layout/ }).click()
  const panel = page.locator('#pattern-pages-panel')
  await expect(panel).toBeVisible()
  await shoot(page, 'ingest-layout-restore-after-390x844')

  await expect(panel.getByLabel('Columns')).toHaveValue('3')
  await expect(panel.getByLabel('Rows')).toHaveValue('2')
  await expect(panel.getByLabel('Fill order')).toHaveValue('column')
  await expect(panel.getByLabel('Overlap')).toHaveValue('1/2')

  // Re-assembling without changes keeps the chosen layout instead of reverting to 2 × 2.
  await panel.getByRole('button', { name: 'Assemble 4 pages' }).click()
  await expect(summary).toContainText('4 pages · 3 × 2 grid · 1/2 in overlap')
})
