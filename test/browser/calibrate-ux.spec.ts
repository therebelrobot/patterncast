import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Calibrate's numbered steps and named readiness state (#140).
 *
 * The printed path keeps its two actions and ruler check, now framed as Print and Check cards
 * with a readiness card that never calls an unverified sheet verified. The no-printer path keeps
 * its rectangle fields and live corner placement, and catches a changed camera before a stale
 * solve is reused.
 */

const SHOTS_DIR = process.env.SHOTS_DIR
const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

async function openCalibrate(page: Page): Promise<void> {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
}

async function openManual(page: Page): Promise<void> {
  await openCalibrate(page)
  await page.getByRole('button', { name: 'No printer', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
}

test('printed sheet leads with numbered steps and an unverified readiness state', async ({ page }) => {
  await openCalibrate(page)
  await expect(page.getByRole('heading', { name: 'Make 1:1 true.' })).toBeVisible()
  await expect(page.getByText('Give the camera one known length.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Printed sheet' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Letter' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Inches' })).toHaveAttribute('aria-pressed', 'true')

  await expect(page.getByText('Step 1 · Print')).toBeVisible()
  await expect(page.getByText('Step 2 · Check')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeVisible()
  await expect(page.locator('.mini-sheet')).toBeVisible()
  const printStep = page.locator('.calibration-card').first()
  await expect(printStep.getByText('Print at 100%')).toBeVisible()
  await expect(printStep.getByText('never “fit to page”')).toBeVisible()

  const ready = page.locator('.calibration-ready')
  await expect(ready).toContainText('Printed sheet ready')
  await expect(ready).toContainText('Not yet checked with a ruler')
  await expect(ready).not.toContainText('Verified')
  const continueButton = page.getByRole('button', { name: 'Continue to cast →' })
  await expect(ready).toBeInViewport({ ratio: 1 })
  await expect(continueButton).toBeInViewport({ ratio: 1 })

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const verifyCard = page.locator('.calibration-card.verify')
  const bottomBar = page.locator('.calibration-bottom')
  const verifyBox = await verifyCard.boundingBox()
  const barBox = await bottomBar.boundingBox()
  expect(verifyBox?.y).toBeDefined()
  expect(barBox?.y).toBeDefined()
  if (verifyBox && barBox) {
    expect(verifyBox.y + verifyBox.height).toBeLessThanOrEqual(barBox.y + 1)
  }
  await expect(continueButton).toBeInViewport({ ratio: 1 })
  await page.evaluate(() => window.scrollTo(0, 0))

  const targets = page.locator('.calibration-method button, .calibration-params button')
  for (const button of await targets.all()) {
    const box = await button.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  }
  await shoot(page, '140-calibrate-after-printed-390x844')

  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.sheet-scroll')).toBeVisible()
  await expect(page.locator('header')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })

  await page.getByRole('button', { name: 'Continue to cast →' }).click()
  await expect(steps(page).getByRole('button', { name: 'Cast', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})

test('a ruler check distinguishes true size, off-scale and compensated sheets', async ({ page }) => {
  await openCalibrate(page)
  const ready = page.locator('.calibration-ready')
  const measured = page.locator('#measured-ruler')

  await measured.fill('6')
  await expect(page.locator('.verify .scale-result')).toContainText('100.0%')
  await expect(page.locator('.calibration-true')).toHaveText('✓ True size')
  await expect(ready).toContainText('Verified at true size')
  await shoot(page, '140-calibrate-after-verified-390x844')

  await measured.fill('5 5/8')
  await expect(page.locator('.verify .scale-result')).toContainText('93.8%')
  await expect(ready).toContainText('Printer not at true size')
  await expect(ready).not.toContainText('Verified at true size')

  await page.getByRole('button', { name: 'Compensate' }).click()
  await expect(measured).toHaveValue('')
  await expect(page.getByText('Compensating ×1.067')).toBeVisible()
  await expect(ready).toContainText('Calibration ready')
  await expect(ready).toContainText('Compensated ×1.067')
  await shoot(page, '140-calibrate-after-compensated-390x844')

  await page.getByRole('button', { name: 'Reset' }).click()
  await expect(ready).toContainText('Printed sheet ready')
  await expect(ready).toContainText('Not yet checked with a ruler')
})

test('a compensated sheet becomes verified when it is re-measured at true size', async ({ page }) => {
  await openCalibrate(page)
  const ready = page.locator('.calibration-ready')
  const measured = page.locator('#measured-ruler')

  await measured.fill('5 5/8')
  await page.getByRole('button', { name: 'Compensate' }).click()
  await expect(page.getByText('Compensating ×1.067')).toBeVisible()
  await expect(ready).toContainText('Compensated ×1.067')

  // Print the corrected sheet and measure its ruler: 6 in means it is now true size.
  await measured.fill('6')
  await expect(page.locator('.verify .scale-result').first()).toContainText('reads true size at ×1.067')
  await expect(page.locator('.calibration-true')).toHaveText('✓ True size')
  await expect(ready).toContainText('Verified at true size')
  await expect(ready).toContainText('compensated ×1.067')
  await expect(page.getByText('Compensating ×1.067')).toHaveCount(0)
  await expect(page.getByText('The next sheet is drawn')).toHaveCount(0)
  await shoot(page, '154-calibrate-compensated-verified-390x844')

  // A corrected sheet that still measures short stays off-scale and offers the residual factor.
  await measured.fill('5 5/8')
  await expect(page.locator('.verify .scale-result').first()).toContainText('87.9%')
  await expect(ready).toContainText('Printer not at true size')
  await expect(ready).not.toContainText('Verified at true size')

  // Resetting the correction also drops the measurement from the compensated sheet.
  await page.getByRole('button', { name: 'Reset' }).click()
  await expect(measured).toHaveValue('')
  await expect(ready).toContainText('Printed sheet ready')
  await expect(ready).toContainText('Not yet checked with a ruler')
})

test('no printer shows measure and place-corners steps with a path to Cast', async ({ page }) => {
  await openManual(page)
  await expect(page.getByRole('heading', { name: 'No printer? Use what’s on the table.' })).toBeVisible()
  await expect(page.getByText('Step 1 · Measure')).toBeVisible()
  await expect(page.getByText('Step 2 · Place corners')).toBeVisible()
  await expect(page.locator('.manual-live-badge')).toContainText('LIVE CAMERA')
  await expect(page.getByRole('button', { name: 'Corner 1: Top left' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  const useButton = page.getByRole('button', { name: 'Use this calibration' })
  await expect(useButton).toBeDisabled()
  await expect(useButton).toBeInViewport({ ratio: 1 })

  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await expect(page.locator('.manual-accuracy')).toContainText('at the first corner')
  await shoot(page, '140-calibrate-after-manual-390x844')
  await page.getByRole('button', { name: 'Next corner →' }).click()
  await expect(page.getByRole('button', { name: 'Corner 2: Top right' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )

  await useButton.click()
  const ready = page.locator('.calibration-ready').first()
  await expect(ready).toContainText('Manual calibration is active')
  await expect(ready).toContainText('18 in × 24 in')
  const continueButton = page.getByRole('button', { name: 'Continue to cast →' })
  await expect(continueButton).toBeVisible()
  await expect(continueButton).toBeInViewport({ ratio: 1 })
  await expect(ready).toBeInViewport({ ratio: 1 })

  await page.getByRole('button', { name: 'Printed sheet', exact: true }).click()
  await expect(page.getByText('Manual calibration is active')).toHaveCount(0)
  await expect(page.locator('.calibration-ready')).toContainText('Printed sheet ready')
})

test('a changed camera asks to re-place the corners on this device', async ({ page }) => {
  await page.addInitScript(() => {
    const testWindow = window as unknown as { __testCameraId: string }
    testWindow.__testCameraId = 'camera-a'
    const media = navigator.mediaDevices
    if (!media) return
    const original = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints) => {
      const stream = await original(constraints)
      const deviceId = testWindow.__testCameraId
      for (const track of stream.getVideoTracks()) {
        const getSettings = track.getSettings.bind(track)
        Object.defineProperty(track, 'getSettings', {
          configurable: true,
          value: () => ({ ...getSettings(), deviceId })
        })
      }
      return stream
    }
  })

  await openManual(page)
  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()
  await page.evaluate(() => {
    ;(window as unknown as { __testCameraId: string }).__testCameraId = 'camera-b'
  })

  await steps(page).getByRole('button', { name: 'Pattern', exact: true }).click()
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })

  const alert = page.getByRole('alert').filter({ hasText: 'Camera changed' })
  await expect(alert).toBeVisible()
  await expect(alert).toContainText('Re-place the corners on this device')
  await expect(page.getByRole('button', { name: 'Printed sheet', exact: true })).toBeVisible()

  await alert.getByRole('button', { name: 'Re-place corners on this device' }).click()
  await expect(alert).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Corner 1: Top left' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})
