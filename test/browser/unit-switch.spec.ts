import { test, expect } from '@playwright/test'

/**
 * Calibrate's length fields must not be handed to a new parser with the same digits still in them
 * when the ruler changes ([#84](https://github.com/therebelrobot/patterncast/issues/84)).
 * The sheet's ruler is 6 in in imperial and 100 mm in metric, so a typed ruler measurement is
 * dropped on a switch; a taped rectangle is the same physical rectangle either way, so its two
 * fields are converted.
 */

const steps = (page: import('@playwright/test').Page) =>
  page.getByRole('navigation', { name: 'Steps' })

test('switching ruler units clears the stale measurement instead of reparsing it', async ({ page }) => {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await page.locator('#measured-ruler').fill('5 5/8')
  await expect(page.locator('.verify .scale-result')).toContainText('93.8%')

  await page.getByRole('button', { name: 'Inches', exact: true }).click()
  await expect(page.locator('#measured-ruler')).toHaveValue('5 5/8')
  await expect(page.locator('.verify .scale-result')).toContainText('93.8%')

  await page.getByRole('button', { name: 'Metric', exact: true }).click()
  await expect(page.locator('#measured-ruler')).toHaveValue('')
  await expect(page.locator('.verify .scale-result')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Compensate' })).toBeDisabled()
})

test('switching units converts an accepted manual rectangle without losing it', async ({ page }) => {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await page.getByRole('button', { name: 'No printer', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()
  await expect(page.locator('section.calibration .scale-result').first()).toContainText('18 in × 24 in')

  await page.getByRole('button', { name: 'Metric', exact: true }).click()
  await expect(page.getByLabel('Rectangle width')).toHaveValue('457.2')
  await expect(page.getByLabel('Rectangle height')).toHaveValue('609.6')
  await expect(page.locator('section.calibration .scale-result').first()).toContainText(
    '457.2 mm × 609.6 mm'
  )
})
