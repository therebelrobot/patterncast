import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The cast's exact pattern transforms (#53). The geometry is tested in `patternTransform.test.ts`;
 * this checks that the buttons at the cloth and their keys reach the same state, and that reset
 * clears only the pattern pose.
 *
 * `SHOTS_DIR` writes the screenshot that goes on the PR.
 */

const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

const SHAPE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
  <path d="M0 0 H100 V100 H0 Z" />
</svg>`

async function loadPattern(page: Page): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles({
    name: 'square.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(SHAPE_SVG)
  })
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()
}

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })
const controls = (page: Page) => page.getByRole('group', { name: 'Pattern transform' })

async function openCast(page: Page): Promise<void> {
  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Tools', exact: true }).click()
}

async function openTools(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Tools' })
  if ((await dialog.count()) === 0) {
    await page.getByRole('button', { name: 'Tools', exact: true }).click()
  }
  await expect(dialog).toBeVisible()
}

test('the cast buttons mirror, turn and reset the pattern', async ({ page }) => {
  await openCast(page)
  await openTools(page)

  const mirrorH = controls(page).getByRole('button', { name: 'Mirror horizontally' })
  const reset = controls(page).getByRole('button', { name: 'Reset pattern transform' })
  await expect(mirrorH).toHaveAttribute('aria-pressed', 'false')
  await expect(reset).toHaveCount(0)

  await mirrorH.click()
  await expect(mirrorH).toHaveAttribute('aria-pressed', 'true')
  await expect(reset).toBeVisible()

  await shoot(page, 'pattern-transform-after')

  await reset.click()
  await expect(mirrorH).toHaveAttribute('aria-pressed', 'false')
  await expect(reset).toHaveCount(0)
})

test('the keyboard does the same actions, without touching a focused slider', async ({ page }) => {
  await openCast(page)

  await page.keyboard.press('v')
  await openTools(page)

  const mirrorV = controls(page).getByRole('button', { name: 'Mirror vertically' })
  const reset = controls(page).getByRole('button', { name: 'Reset pattern transform' })
  await expect(mirrorV).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.press('r')
  await expect(reset).toBeVisible()

  await page.keyboard.press('0')
  await expect(mirrorV).toHaveAttribute('aria-pressed', 'false')
  await expect(reset).toHaveCount(0)

  // A slider keeps its own arrow keys; they must not move the pattern out from under the solve.
  await page.getByRole('button', { name: 'Calibration nudge' }).click()
  await page.getByLabel('Rotation').focus()
  await page.keyboard.press('v')
  await expect(mirrorV).toHaveAttribute('aria-pressed', 'false')
})
