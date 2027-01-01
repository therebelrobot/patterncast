import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildTiledPatternPdf } from '../../scripts/spike/tiled-pattern'

/**
 * The cast line tool (#56). The geometry is tested in `castLine.test.ts`; this drives the real
 * stage with a pattern and a manual homography, so drawing, reading and the three edits are checked
 * together at the phone viewport. `SHOTS_DIR` writes the PR screenshots.
 */

const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })
const controls = (page: Page) => page.getByRole('group', { name: 'Cast line' })

async function openLineCast(page: Page): Promise<void> {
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
  await page.getByRole('button', { name: 'Tools', exact: true }).click()
}

async function openToolsTab(page: Page, tab: string): Promise<void> {
  if (await page.getByRole('dialog', { name: 'Tools' }).count() === 0) {
    await page.getByRole('button', { name: 'Tools', exact: true }).click()
  }
  await page.getByRole('tab', { name: tab, exact: true }).click()
}

async function closeTools(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Done', exact: true }).click()
}

async function drawLine(page: Page): Promise<void> {
  await openToolsTab(page, 'Lines')
  const draw = controls(page).getByRole('button', { name: 'Draw a line' })
  await draw.click()
  await expect(draw).toHaveAttribute('aria-pressed', 'true')
  await closeTools(page)
  const box = await page.locator('canvas.overlay').boundingBox()
  if (!box) throw new Error('overlay canvas has no box')
  await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.34)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.66, box.y + box.height * 0.56, { steps: 8 })
  await page.mouse.up()
}

test('a drawn line reads its length and drives the three edits', async ({ page }) => {
  await openLineCast(page)
  await openToolsTab(page, 'Lines')
  await expect(controls(page).getByRole('status').filter({ hasText: '0 lines' })).toBeVisible()
  await expect(controls(page).getByRole('button', { name: 'Align grain to line' })).toHaveCount(0)
  await closeTools(page)
  await shoot(page, '56-before')

  await drawLine(page)
  await openToolsTab(page, 'Lines')
  await expect(controls(page).getByRole('status').filter({ hasText: '1 line' })).toBeVisible()
  await expect(controls(page).getByRole('button', { name: 'Align grain to line' })).toBeVisible()
  await expect(controls(page).getByRole('button', { name: 'Flip along line' })).toBeVisible()
  await expect(controls(page).getByRole('button', { name: 'Move by line length' })).toBeVisible()
  await expect(controls(page).getByRole('status').last()).toContainText('in')
  await shoot(page, '56-after')

  await controls(page).getByRole('button', { name: 'Align grain to line' }).click()
  await controls(page).getByRole('button', { name: 'Flip along line' }).click()
  await controls(page).getByRole('button', { name: 'Move by line length' }).click()
  await expect(controls(page).getByRole('button', { name: 'Reset line edits' })).toBeVisible()
  await controls(page).getByRole('button', { name: 'Reset line edits' }).click()
  await expect(controls(page).getByRole('button', { name: 'Reset line edits' })).toHaveCount(0)
})

test('numeric entry sets the line and the line can be stepped and deleted', async ({ page }) => {
  await openLineCast(page)
  await drawLine(page)
  await openToolsTab(page, 'Lines')

  await page.getByRole('textbox', { name: 'Line length', exact: true }).fill('2')
  await page.getByRole('spinbutton', { name: 'Line angle', exact: true }).fill('0')
  await controls(page).getByRole('button', { name: 'Set line by numbers' }).click()
  await expect(controls(page).getByRole('status').filter({ hasText: '2 in' })).toBeVisible()

  await expect(controls(page).getByRole('button', { name: 'Line 1' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await controls(page).getByRole('button', { name: 'Next line' }).click()
  await expect(controls(page).getByRole('button', { name: 'Line 1' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )

  await controls(page).getByRole('button', { name: 'Delete line' }).click()
  await expect(controls(page).getByRole('status').filter({ hasText: '0 lines' })).toBeVisible()
  await expect(controls(page).getByRole('button', { name: 'Align grain to line' })).toHaveCount(0)
})
