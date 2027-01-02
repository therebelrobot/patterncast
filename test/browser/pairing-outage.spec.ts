import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { generateCode } from '../../shared/ticket'
import { SILENT_SIGNAL_URL } from './settings'

/**
 * What the app says when the signalling Worker is not there.
 *
 * A failed WebSocket upgrade is opaque, so the app asks `/health`. These tests stand in for both
 * answers — the closed port is the outage, and a routed healthy reply is the room refusing a code —
 * and check that the person is never told their code is wrong when the service is down
 * ([#68](https://github.com/therebelrobot/patterncast/issues/68)).
 *
 * `SHOTS_DIR` writes the phone-sized screenshots that go on the PR; nothing is written otherwise.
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

async function openPair(page: Page): Promise<void> {
  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
}

async function joinAsHandheld(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
}

test('an outage says so, and offers the local camera instead of the code', async ({ page }) => {
  await openPair(page)
  await joinAsHandheld(page)

  // The health probe goes to the closed port too, so nothing answers: this is an outage.
  await expect(page.locator('.pair-state')).toContainText(
    'The pairing server is unavailable right now. You can still use this device alone.'
  )
  // The code was never the problem, so the app must not ask for it again.
  await expect(page.getByLabel('Pairing code from the rig')).toHaveCount(0)
  await shoot(page, '68-handheld-unavailable')

  // The exit is real: the failed pairing is cleared so Cast opens this device's own camera.
  await page.getByRole('button', { name: 'Use this device alone' }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')
  await expect(page.locator('.pair-state')).toHaveCount(0)
  await expect(page.locator('video.camera')).toBeVisible()
})

test('a healthy Worker means the room refused the code, and the retry stays', async ({ page }) => {
  await page.route(`${SILENT_SIGNAL_URL}/health`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, relay: 'enabled' })
    })
  )

  await openPair(page)
  await joinAsHandheld(page)

  await expect(page.locator('.pair-state')).toContainText(
    'Could not reach the pairing room. The code may have expired, or already be in use.'
  )
  // A refused code is the person's to fix, so it is offered again, with the single-device
  // fallback still one tap away.
  await expect(page.getByLabel('Pairing code from the rig')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pair again' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()
  await shoot(page, '68-handheld-rejected')
})

test('the rig is offered the same way out, without a new code to fail again', async ({ page }) => {
  await openPair(page)
  await page.getByRole('button', { name: 'This device has the camera' }).click()

  await expect(page.locator('.pair-state')).toContainText(
    'The pairing server is unavailable right now. You can still use this device alone.'
  )
  await expect(page.getByRole('button', { name: 'New code', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()
  await shoot(page, '68-rig-unavailable')
})
