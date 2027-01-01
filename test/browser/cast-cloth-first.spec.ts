import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The cloth-first cast stage (#141).
 *
 * With a stream on Cast the picture takes the viewport, the source and accuracy chips sit over the
 * cloth, and the accuracy story opens in a plain-language sheet instead of an inline caveat block.
 * The leftover controls stay reachable from the temporary Tools sheet until #142 gives them tabs.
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

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

async function loadPattern(page: Page): Promise<void> {
  await steps(page).getByRole('button', { name: 'Pattern', exact: true }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'square.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(SHAPE_SVG)
  })
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()
}

async function openManualCast(page: Page): Promise<void> {
  await page.goto('/app/')
  await loadPattern(page)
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
  await expect(page.locator('.accuracy-headline')).toContainText('at the first corner')
}

test('a live cast fills the phone, puts the chips over the picture and opens the accuracy sheet', async ({
  page
}) => {
  await openManualCast(page)

  // The app chrome steps out of the picture by default, not only after Fullscreen.
  await expect(page.getByRole('heading', { name: 'patterncast' })).toBeHidden()
  await expect(steps(page)).toBeHidden()
  await expect(page.locator('footer.footer')).toBeHidden()
  const cast = page.locator('section.cast')
  await expect(cast).toHaveClass(/full/)
  const box = await cast.boundingBox()
  expect(box?.width).toBe(390)
  expect(box?.height).toBe(844)

  // Floating top chrome: back/exit, source pill with live dot, and the source sheet action.
  const source = page.locator('.cast-source-pill')
  await expect(source).toHaveText('This device’s camera')
  await expect(source.locator('.cast-live-dot')).toBeVisible()
  const exit = page.getByRole('button', { name: 'Exit full-screen cast' })
  await expect(exit).toBeVisible()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  const sourceSheet = page.getByRole('dialog', { name: 'Cast from' })
  await expect(sourceSheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sourceSheet).toHaveCount(0)

  // Status chips over the stage.
  await expect(page.locator('.cast-chip-scale')).toHaveText('1:1')
  const accuracyChip = page.locator('.cast-chip-accuracy')
  await expect(accuracyChip).toContainText('±')
  await expect(accuracyChip).toContainText('at the first corner')
  await expect(page.locator('.cast-chip-flat')).toHaveText('Flat cloth only')
  await expect(page.locator('.cast .accuracy')).toHaveCount(0)
  await shoot(page, '141-cast-live-after-390x844')

  // Every toolbar target is at least 44 px and Fullscreen keeps its label.
  for (const name of ['Tools', 'Fullscreen', 'Accuracy']) {
    const target = page.getByRole('button', { name, exact: true })
    await expect(target).toBeVisible()
    const targetBox = await target.boundingBox()
    expect(targetBox?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect(targetBox?.width ?? 0).toBeGreaterThanOrEqual(44)
  }

  // Tapping the accuracy chip opens the plain-language detail sheet.
  await accuracyChip.click()
  const sheet = page.getByRole('dialog', { name: /Accuracy at the first corner/i })
  await expect(sheet).toBeVisible()
  await expect(sheet).toContainText('measured at the first corner')
  await expect(sheet).toContainText('At the first corner')
  await expect(sheet).toContainText('Away from the first corner')
  await expect(sheet).toContainText('Flat cloth only')
  await expect(sheet).toContainText('draped or curved cloth breaks it outright')
  await expect(sheet).toContainText('rectangle was measured true')
  await expect(sheet).toContainText(
    'Where the overlay is off, measure. Lines are a guide to cut against, not a guarantee.'
  )
  const reading = sheet.locator('.accuracy-sheet-reading')
  await expect(reading).toContainText('±')
  await expect(reading).toContainText('in')
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
  await shoot(page, '141-cast-accuracy-after-390x844')

  await sheet.getByRole('button', { name: 'Got it' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(accuracyChip).toBeFocused()
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden')

  await page.getByRole('button', { name: 'Accuracy', exact: true }).click()
  const viaToolbar = page.getByRole('dialog', { name: /Accuracy at the first corner/i })
  await expect(viaToolbar).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viaToolbar).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Accuracy', exact: true })).toBeFocused()
})

test('the Tools sheet keeps every cast control reachable across its tabs', async ({
  page
}) => {
  await openManualCast(page)

  await page.getByRole('button', { name: 'Tools', exact: true }).click()
  const tools = page.getByRole('dialog', { name: 'Tools' })
  await expect(tools).toBeVisible()
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
  await expect(tools.getByRole('group', { name: 'Pattern transform' })).toBeVisible()
  await expect(tools.getByRole('group', { name: 'Pattern size' })).toBeVisible()
  await tools.getByRole('tab', { name: 'Lines', exact: true }).click()
  await expect(tools.getByRole('group', { name: 'Cast line' })).toBeVisible()
  await tools.getByRole('tab', { name: 'Guides', exact: true }).click()
  await expect(tools.getByRole('group', { name: 'Alignment guides' })).toBeVisible()
  await tools.getByRole('tab', { name: 'Display', exact: true }).click()
  await expect(tools.getByRole('group', { name: 'Overlay colour' })).toBeVisible()
  await tools.getByRole('tab', { name: 'Adjust', exact: true }).click()
  await shoot(page, '141-cast-tools-after-390x844')

  await tools.getByRole('group', { name: 'Pattern size' }).getByRole('button', { name: 'Larger pattern' }).click()
  await tools.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(tools).toHaveCount(0)
  await expect(page.locator('.cast-chip-scale')).toHaveText('NOT 1:1')

  await page.locator('.cast-chip-accuracy').click()
  const sheet = page.getByRole('dialog', { name: /Accuracy at the first corner/i })
  await expect(sheet.locator('.not-one-to-one')).toContainText('not 1:1')
  await expect(sheet.locator('.not-one-to-one')).toContainText('about the solve, not the resize')
  await sheet.getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'Tools', exact: true }).click()
  await tools.getByRole('group', { name: 'Pattern size' }).getByRole('button', { name: 'Back to 100%' }).click()
  await tools.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.locator('.cast-chip-scale')).toHaveText('1:1')
})

test('the exit control steps back to the shell and Fullscreen and Esc still get out', async ({
  page
}) => {
  await openManualCast(page)

  await page.getByRole('button', { name: 'Exit full-screen cast' }).click()
  await expect(page.getByRole('heading', { name: 'patterncast' })).toBeVisible()
  await expect(steps(page)).toBeVisible()
  await expect(page.locator('section.cast')).not.toHaveClass(/full/)

  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click()
  await expect(page.locator('section.cast')).toHaveClass(/immersive/)
  await expect(steps(page)).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(page.locator('section.cast')).not.toHaveClass(/immersive/)
  await expect(steps(page)).toBeVisible()
})
