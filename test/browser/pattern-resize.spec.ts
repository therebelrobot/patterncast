import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The deliberate pattern resize (#58). The geometry is tested in `patternTransform.test.ts`; this
 * checks that the control at the cloth stays separate from the calibration nudge, that the value
 * is always readable, and that the accuracy copy says when the cast is no longer 1:1.
 *
 * `SHOTS_DIR` writes the screenshots that go on the PR.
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

const size = (page: Page) => page.getByRole('group', { name: 'Pattern size' })

async function openCast(page: Page): Promise<void> {
  await page.goto('/app/')
  await loadPattern(page)
  await page
    .getByRole('navigation', { name: 'Steps' })
    .getByRole('button', { name: 'Cast', exact: true })
    .click()
}

test('the resize control is separate from the calibration nudge', async ({ page }) => {
  await openCast(page)

  const input = size(page).getByLabel('Pattern size')
  const output = size(page).locator('output')
  const back = size(page).getByRole('button', { name: 'Back to 100%' })
  const notOneToOne = page.locator('.not-one-to-one')

  await expect(input).toHaveValue('100')
  await expect(output).toHaveText('100%')
  await expect(back).toHaveCount(0)
  await expect(notOneToOne).toHaveCount(0)

  await shoot(page, 'pattern-resize-before')

  await size(page).getByRole('button', { name: 'Larger pattern' }).click()
  await expect(input).toHaveValue('110')
  await expect(output).toHaveText('110%')
  await expect(size(page).locator('.not-one-to-one-badge')).toBeVisible()
  await expect(notOneToOne).toContainText('not 1:1')

  await shoot(page, 'pattern-resize-after')

  // The calibration sliders are untouched: a deliberate resize is not a correction to the solve.
  await expect(page.getByLabel('Scale')).toHaveValue('1')

  await back.click()
  await expect(input).toHaveValue('100')
  await expect(notOneToOne).toHaveCount(0)
})

test('typed sizes are guarded and a reset returns to true size', async ({ page }) => {
  await openCast(page)

  const input = size(page).getByLabel('Pattern size')
  await input.fill('85')
  await expect(size(page).locator('output')).toHaveText('85%')

  await input.fill('500')
  await expect(input).toHaveValue('500')
  await input.press('Enter')
  await expect(input).toHaveValue('200')

  await input.fill('10')
  await input.press('Enter')
  await expect(input).toHaveValue('50')

  await size(page).getByRole('button', { name: 'Back to 100%' }).click()
  await expect(input).toHaveValue('100')
})

test('a multi-digit size can be typed one character at a time', async ({ page }) => {
  await openCast(page)

  const input = size(page).getByLabel('Pattern size')
  const output = size(page).locator('output')

  await input.click()
  await input.press('Control+A')
  await input.pressSequentially('120')
  await expect(input).toHaveValue('120')
  await expect(output).toHaveText('120%')
  await expect(size(page).locator('.not-one-to-one-badge')).toBeVisible()

  await input.press('Control+A')
  await input.press('Backspace')
  await expect(input).toHaveValue('')
  await input.pressSequentially('85')
  await expect(input).toHaveValue('85')
  await expect(output).toHaveText('85%')

  await input.press('Control+A')
  await input.press('Backspace')
  await input.press('Enter')
  await expect(input).toHaveValue('100')
  await expect(output).toHaveText('100%')
})
