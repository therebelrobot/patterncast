import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'

/**
 * Calibrating from a measured rectangle (#49).
 *
 * The fake camera has no printed marker in it, which is the point: the printed path sees
 * "no marker" while the printerless path tracks its own corners and casts from them.
 * `SHOTS_DIR` writes the screenshots that go on the PR.
 */

const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

async function openManual(page: Page): Promise<void> {
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await page.getByRole('button', { name: 'No printer', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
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

test('the printed sheet is still the default calibration', async ({ page }) => {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Printed sheet' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('Rectangle width')).toHaveCount(0)
  await shoot(page, '49-before-printed')
})

test('a measured rectangle can be placed, nudged and accepted', async ({ page }) => {
  await page.goto('/app/')
  await openManual(page)
  await expect(page.getByRole('button', { name: 'Use this calibration' })).toBeDisabled()

  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await expect(page.getByRole('button', { name: 'Use this calibration' })).toBeEnabled()
  await shoot(page, '49-form')

  // Keyboard placement: one arrow nudge moves the selected corner, and Next corner moves on.
  const first = page.getByRole('button', { name: 'Corner 1: Top left' })
  await first.focus()
  const before = await first.getAttribute('style')
  await page.keyboard.press('ArrowRight')
  const after = await first.getAttribute('style')
  expect(after).not.toEqual(before)
  await page.getByRole('button', { name: 'Next corner' }).click()
  await expect(page.getByRole('button', { name: 'Corner 2: Top right' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )

  await page.getByRole('button', { name: 'Use this calibration' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Manual calibration is active' })).toBeVisible()
  await shoot(page, '49-accepted')
})

test('the cast tracks its own corners with no marker in frame', async ({ page }) => {
  await page.goto('/app/')
  await openManual(page)
  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()

  await openCast(page)
  await expect(page.locator('.stage-status')).toHaveCount(0)
  await expect(page.locator('.accuracy-headline')).toContainText('at the first corner')
  await page.locator('.cast-chip-accuracy').click()
  const sheet = page.getByRole('dialog', { name: /Accuracy at the first corner/i })
  await expect(sheet).toContainText('at the first corner')
  await expect(sheet).toContainText('rectangle was measured true')
  await shoot(page, '49-cast')
})

test('a pattern draws through the manual homography', async ({ page }) => {
  await openPattern(page)
  await openManual(page)
  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()

  await openCast(page)
  await expect(page.locator('.stage-status')).toHaveCount(0)
  // Count the overlay's coloured pixels: a drawn pattern, not just a live camera picture.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('canvas.overlay')
        if (!canvas) return -1
        const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
        if (!data) return -1
        let count = 0
        for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) count += 1
        return count
      })
    )
    .toBeGreaterThan(0)
  await shoot(page, '49-cast-pattern')
})
