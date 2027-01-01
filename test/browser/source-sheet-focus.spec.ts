import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The source sheet's focus trap belongs to one open/close, not to every parent render (#162).
 *
 * In fullscreen the immersive controls go idle after a few seconds, which re-renders CameraScreen.
 * The sheet must keep focus on the control the person tabbed to instead of sending it back to Done.
 */

const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

const SHAPE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
  <path d="M0 0 H100 V100 H0 Z" />
</svg>`

test('focus stays on the chosen source when the immersive controls go idle', async ({ page }) => {
  await page.goto('/app/')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'square.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(SHAPE_SVG)
  })
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click()
  const cast = page.locator('section.cast')
  await expect(cast).toHaveClass(/immersive/)

  const source = page.getByRole('button', { name: 'Source', exact: true })
  await source.click()
  const dialog = page.getByRole('dialog', { name: 'Cast from' })
  await expect(dialog).toBeVisible()

  const done = dialog.getByRole('button', { name: 'Done', exact: true })
  const rig = dialog.getByRole('button', { name: 'This device has the camera' })
  await expect(done).toBeFocused()

  await page.keyboard.press('Tab')
  await expect(rig).toBeFocused()

  // The idle flip re-renders CameraScreen with a fresh onClose callback.
  await expect(cast).toHaveClass(/idle/, { timeout: 6_000 })
  await expect(rig).toBeFocused()
  await shoot(page, '162-source-sheet-focus-after-390x844')

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(source).toBeFocused()
})
