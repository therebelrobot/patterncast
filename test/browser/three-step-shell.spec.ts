import { test, expect, type Page } from '@playwright/test'
import { buildPairLink, generateCode } from '../../shared/ticket'

/**
 * The three-step shell and camera-source sheet ([#138]).
 *
 * Pattern, Calibrate and Cast are the only steps; pairing lives inside Cast's source sheet. The
 * stepper shows done, active and upcoming states, the sheet dismisses without disturbing the local
 * cast, and a `#/pair` link still joins straight away inside Cast.
 */

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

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

test('the shell shows three steps with done, active and upcoming states', async ({ page }) => {
  await page.goto('/app/')
  const buttons = steps(page).getByRole('button')
  await expect(buttons).toHaveCount(3)
  await expect(buttons.nth(0)).toHaveAccessibleName('Pattern')
  await expect(buttons.nth(1)).toHaveAccessibleName('Calibrate')
  await expect(buttons.nth(2)).toHaveAccessibleName('Cast')
  await expect(page.getByRole('button', { name: 'Pair', exact: true })).toHaveCount(0)

  const pattern = steps(page).getByRole('button', { name: 'Pattern', exact: true })
  const calibrate = steps(page).getByRole('button', { name: 'Calibrate', exact: true })
  const cast = steps(page).getByRole('button', { name: 'Cast', exact: true })
  await expect(pattern).toHaveAttribute('aria-pressed', 'true')
  await expect(pattern).toHaveAttribute('data-state', 'active')
  await expect(pattern.locator('.step-mark')).toHaveText('1')
  await expect(cast).toHaveAttribute('data-state', 'upcoming')
  await expect(cast.locator('.step-mark')).toHaveText('3')

  await loadPattern(page)
  await calibrate.click()
  await expect(calibrate).toHaveAttribute('aria-pressed', 'true')
  await expect(pattern).toHaveAttribute('data-state', 'done')
  await expect(pattern.locator('.step-mark')).toHaveText('✓')
  await expect(cast).toHaveAttribute('data-state', 'upcoming')

  await cast.click()
  await expect(cast).toHaveAttribute('aria-pressed', 'true')
  // The live cast fills the viewport by default (#141); step back to the shell to read the stepper.
  await page.getByRole('button', { name: 'Exit full-screen cast' }).click()
  await expect(pattern).toHaveAttribute('data-state', 'done')
  await expect(calibrate).toHaveAttribute('data-state', 'done')
  await expect(calibrate.locator('.step-mark')).toHaveText('✓')
})

test('the source sheet opens over the local cast and dismisses cleanly', async ({ page }) => {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')

  const source = page.getByRole('button', { name: 'Source', exact: true })
  await source.click()
  const dialog = page.getByRole('dialog', { name: 'Cast from' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('This device’s camera')
  await expect(dialog).toContainText('ACTIVE')
  await expect(dialog).toContainText('OR USE TWO DEVICES')
  await expect(dialog).toContainText('Pair a second device')
  await expect(dialog.getByRole('button', { name: 'This device has the camera' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'This device is in my hand' })).toBeVisible()

  // Escape dismisses while the current cast keeps running.
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')

  await source.click()
  await dialog.getByRole('button', { name: 'Keep casting on this device' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')

  await source.click()
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(dialog).toHaveCount(0)
})

test('choosing a two-device role opens its full-screen pairing state and Back returns to local cast', async ({
  page
}) => {
  await page.routeWebSocket(/\/room\//, (ws) => {
    ws.onMessage(() => undefined)
  })

  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await expect(page.getByLabel('Pairing code from the rig')).toBeVisible()

  // Back leaves the code entry for this device's camera.
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.locator('.pair-state')).toContainText('Waiting for the handheld')

  // Pairing owns the viewport: no shell chrome and no duplicate Source bar above the pair top bar.
  await expect(steps(page)).toBeHidden()
  await expect(page.locator('.shell > header')).toBeHidden()
  await expect(page.locator('.shell > .footer')).toBeHidden()
  await expect(page.locator('.cast-source')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Source', exact: true })).toHaveCount(0)

  // The single back control on the rig ticket stops the pairing and returns to the local cast.
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')
  await expect(page.locator('.shell > header')).toBeVisible()
})

test('a pairing link joins straight away inside Cast and has a back path', async ({ page }) => {
  await page.routeWebSocket(/\/room\//, (ws) => {
    ws.onMessage(() => undefined)
  })
  const ticket = { code: generateCode(), fingerprint: Array(32).fill('AA').join(':') }
  await page.goto(buildPairLink('http://127.0.0.1:4313/app/', ticket))

  await expect(page.getByText('Cast · Pairing')).toBeVisible()
  await expect(page.locator('.pair-chip')).toHaveText('HANDHELD')
  await expect(steps(page)).toBeHidden()
  await expect(page.locator('.shell > header')).toBeHidden()
  await expect(page.locator('.cast-source')).toHaveCount(0)
  await expect(page.locator('.pair-state')).toContainText('Connecting to the rig')
  expect(new URL(page.url()).hash).toBe('')

  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.getByLabel('Pairing code from the rig')).toBeVisible()
  await expect(steps(page)).toBeHidden()
})
