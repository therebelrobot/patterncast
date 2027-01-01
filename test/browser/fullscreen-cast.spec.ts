import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The chrome-free cast (#57).
 *
 * The mode must not depend on the Fullscreen API: iOS Safari will not fullscreen an arbitrary
 * element, so what is tested here is the app's own behaviour — the shell's chrome leaves, the
 * cast takes the viewport, the controls step aside after a tap and come back, and Esc always
 * returns the chrome. Chromium may or may not also go fullscreen; the assertions do not care.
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

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })
const cast = (page: Page) => page.locator('section.cast')

async function openCast(page: Page): Promise<void> {
  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  // The fake camera is live: wait for a decoded frame, not just an attached element, or the
  // screenshots capture the moment before the picture exists.
  await page.waitForFunction(() => {
    const video = document.querySelector('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
}

async function enterImmersive(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click()
  await expect(cast(page)).toHaveClass(/immersive/)
}

test('the cast takes the screen and its controls step aside', async ({ page }) => {
  await openCast(page)
  await shoot(page, '57-cast-normal')

  await enterImmersive(page)

  // The app's chrome is gone, and the picture is the viewport.
  await expect(page.getByRole('heading', { name: 'patterncast' })).toBeHidden()
  await expect(steps(page)).toBeHidden()
  await expect(page.locator('footer.footer')).toBeHidden()
  const box = await cast(page).boundingBox()
  expect(box?.width).toBe(390)
  expect(box?.height).toBe(844)
  await shoot(page, '57-cast-immersive')

  // A tap goes stale: everything but the way out leaves the picture.
  await expect(cast(page)).toHaveClass(/idle/, { timeout: 6_000 })
  await expect(page.locator('.stage-status')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible()
  await shoot(page, '57-cast-idle')

  // The next tap brings them back.
  await page.mouse.click(195, 420)
  await expect(cast(page)).not.toHaveClass(/idle/)
  await expect(page.locator('.stage-status')).toBeVisible()

  // Esc is the way out that always works, whether or not the browser went fullscreen.
  await page.keyboard.press('Escape')
  await expect(cast(page)).not.toHaveClass(/immersive/)
  await expect(page.getByRole('heading', { name: 'patterncast' })).toBeVisible()
  await expect(steps(page)).toBeVisible()
})

test('the exit control leaves the mode, and the entry point is offered again', async ({ page }) => {
  await openCast(page)
  await enterImmersive(page)

  await page.getByRole('button', { name: 'Exit fullscreen', exact: true }).click()
  await expect(cast(page)).not.toHaveClass(/immersive/)
  await expect(page.getByRole('heading', { name: 'patterncast' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Fullscreen', exact: true })).toBeVisible()
})

test('a desktop viewport gets the same chrome-free cast', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openCast(page)
  await enterImmersive(page)

  await expect(steps(page)).toBeHidden()
  const box = await cast(page).boundingBox()
  expect(box?.width).toBe(1280)
  expect(box?.height).toBe(800)
  await shoot(page, '57-cast-desktop')
})

test('a landscape phone fits the whole picture rather than cropping it', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await openCast(page)
  await enterImmersive(page)

  // The fake camera is 16:9. The picture takes the height it has and keeps its shape, so the
  // overlay can never drift from the cloth the way a cropped fill would make it.
  const picture = await page.locator('.stage-content').boundingBox()
  expect(picture).not.toBeNull()
  if (!picture) return
  expect(picture.height).toBeLessThanOrEqual(390)
  expect(Math.abs(picture.width / picture.height - 16 / 9)).toBeLessThan(0.05)
  await shoot(page, '57-cast-landscape')
})
