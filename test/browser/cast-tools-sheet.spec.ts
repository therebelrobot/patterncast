import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'

/**
 * The tabbed Tools sheet (#142). Every cast control moves off the inline stack below the stage
 * into one bottom sheet, grouped by what it changes, without losing behaviour or session state.
 */

const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

async function openCast(page: Page): Promise<void> {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Pattern', exact: true }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'tiled.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(buildTiledPatternPdf())
  })
  await page.getByRole('button', { name: 'Assemble 4 pages' }).click()

  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await page.getByRole('button', { name: 'No printer', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()

  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await expect(page.locator('.stage-status')).toHaveCount(0)
}

async function openTools(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Tools', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Tools' })).toBeVisible()
}

test('Tools opens one tabbed sheet with every cast control and keeps state', async ({ page }) => {
  await openCast(page)

  // The old inline stack is gone: none of the controls sit below the stage until Tools opens.
  await expect(
    page.locator('.pattern-controls, .line-controls, .resize-controls, .guide-controls, .nudge')
  ).toHaveCount(0)

  await openTools(page)
  const dialog = page.getByRole('dialog', { name: 'Tools' })
  await expect(dialog.getByRole('heading', { name: 'Tools' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible()
  await expect(dialog.getByRole('tab')).toHaveText(['Adjust', 'Lines', 'Guides', 'Display'])
  await expect(dialog.getByRole('tab', { name: 'Adjust' })).toHaveAttribute('aria-selected', 'true')

  // Adjust: transforms, resize and a collapsed calibration nudge.
  await expect(dialog.getByRole('group', { name: 'Pattern transform' })).toBeVisible()
  await expect(dialog.getByRole('group', { name: 'Pattern size' })).toBeVisible()
  await expect(dialog.getByLabel('Scale')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Calibration nudge' }).click()
  for (const name of ['Scale', 'Rotation', 'Shift X', 'Shift Y']) {
    await expect(dialog.getByLabel(name)).toBeVisible()
  }
  await expect(dialog.getByRole('button', { name: 'Reset nudge' })).toBeVisible()
  await shoot(page, '142-cast-tools-adjust-after-390x844')

  await dialog.getByRole('button', { name: 'Mirror horizontally' }).click()
  await expect(dialog.getByRole('button', { name: 'Mirror horizontally' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await dialog.getByRole('button', { name: 'Larger pattern' }).click()
  await expect(dialog.getByRole('group', { name: 'Pattern size' }).locator('output')).toHaveText(
    '110%'
  )

  // Lines: the complete line tool.
  await dialog.getByRole('tab', { name: 'Lines' }).click()
  await expect(dialog.getByRole('tab', { name: 'Lines' })).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.getByRole('group', { name: 'Cast line' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Draw a line' })).toBeVisible()
  await expect(dialog.getByRole('status').filter({ hasText: '0 lines' })).toBeVisible()
  await shoot(page, '142-cast-tools-lines-after-390x844')

  // Guides: the four toggles and the Paper selector when paper is on.
  await dialog.getByRole('tab', { name: 'Guides' }).click()
  await expect(dialog.getByRole('group', { name: 'Alignment guides' })).toBeVisible()
  await dialog.getByLabel('Grid').check()
  await dialog.getByLabel('Paper sheet').check()
  await expect(dialog.getByRole('combobox', { name: 'Paper' })).toBeVisible()
  await shoot(page, '142-cast-tools-guides-after-390x844')

  // Display: colour presets and thickness.
  await dialog.getByRole('tab', { name: 'Display' }).click()
  await expect(dialog.getByRole('group', { name: 'Overlay colour' })).toBeVisible()
  await expect(dialog.getByLabel('Line thickness')).toBeVisible()
  await dialog.getByRole('button', { name: 'Light' }).click()
  await expect(dialog.getByRole('button', { name: 'Light' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await shoot(page, '142-cast-tools-display-after-390x844')

  // Done closes, returns focus to Tools and keeps every choice for the session.
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('dialog', { name: 'Tools' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Tools', exact: true })).toBeFocused()

  await openTools(page)
  await expect(dialog.getByRole('button', { name: 'Mirror horizontally' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(dialog.getByRole('group', { name: 'Pattern size' }).locator('output')).toHaveText(
    '110%'
  )
  await dialog.getByRole('tab', { name: 'Display' }).click()
  await expect(dialog.getByRole('button', { name: 'Light' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await dialog.getByRole('tab', { name: 'Guides' }).click()
  await expect(dialog.getByLabel('Grid')).toBeChecked()

  const doneBox = await dialog.getByRole('button', { name: 'Done', exact: true }).boundingBox()
  expect(doneBox?.height ?? 0).toBeGreaterThanOrEqual(44)
  for (const name of ['Adjust', 'Lines', 'Guides', 'Display']) {
    const box = await dialog.getByRole('tab', { name, exact: true }).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  }
})

test('the sheet scrolls inside itself without moving the page behind it', async ({ page }) => {
  await openCast(page)
  await openTools(page)
  const sheet = page.locator('.cast-tools-sheet')

  await page.getByRole('button', { name: 'Calibration nudge' }).click()
  await page.getByRole('button', { name: 'Larger pattern' }).click()

  const metrics = await sheet.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    overflowY: getComputedStyle(element).overflowY,
    bodyOverflow: document.body.style.overflow
  }))
  expect(metrics.overflowY).toBe('auto')
  expect(metrics.bodyOverflow).toBe('hidden')
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight)

  await sheet.hover()
  await page.mouse.wheel(0, 400)
  await expect.poll(() => sheet.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Tools' })).toHaveCount(0)
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('')
})

test('Tools still opens and shows every control over the fullscreen cast', async ({ page }) => {
  await openCast(page)
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click()
  await expect(page.locator('section.cast')).toHaveClass(/immersive/)

  await openTools(page)
  const dialog = page.getByRole('dialog', { name: 'Tools' })
  await expect(dialog.getByRole('group', { name: 'Pattern size' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Calibration nudge' }).click()
  await expect(dialog.getByLabel('Scale')).toBeVisible()
  await dialog.getByRole('tab', { name: 'Lines' }).click()
  await expect(dialog.getByRole('group', { name: 'Cast line' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('section.cast')).toHaveClass(/immersive/)
})
