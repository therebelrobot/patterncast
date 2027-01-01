import { test, expect, type Page } from '@playwright/test'
import type { WebSocketRoute } from '@playwright/test'
import { generateCode } from '../../shared/ticket'

/**
 * The typed-code path parks the session in `confirm` until the person compares fingerprints. The
 * rig can disappear in that window — a closed tab, a dropped phone. The Worker relays that as a
 * bare `peer-left` frame; this test stands in for the rig over the room socket and checks that the
 * handheld leaves the compare screen instead of waiting on a rig that is already gone.
 */

const FINGERPRINT = Array(32).fill('AA').join(':')

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

test('a rig that leaves during fingerprint comparison ends the pairing', async ({ page }) => {
  const rigSockets: WebSocketRoute[] = []
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      rigSockets.push(ws)
      ws.onMessage(() => undefined)
      // Give the page a moment to attach its message listener before the rig speaks.
      await new Promise((resolve) => setTimeout(resolve, 100))
      ws.send(JSON.stringify({ type: 'hello', role: 'rig', fingerprint: FINGERPRINT }))
    }
  )

  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()

  await expect(page.getByRole('button', { name: 'They match — connect' })).toBeVisible()

  // The rig is gone before the person could confirm, so the compare screen must close.
  await rigSockets[0]?.send(JSON.stringify({ type: 'peer-left' }))
  await expect(page.getByRole('button', { name: 'They match — connect' })).toHaveCount(0)
  await expect(page.locator('.pair-state')).toContainText('The rig left')
})

test('a handheld that leaves before the rig is live ends the rig pairing', async ({ page }) => {
  const rigSockets: WebSocketRoute[] = []
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      rigSockets.push(ws)
      ws.onMessage(() => undefined)
    }
  )

  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.locator('.pair-state')).toContainText('Waiting for the handheld')

  await rigSockets[0]?.send(JSON.stringify({ type: 'peer-left' }))
  await expect(page.locator('.pair-state')).toContainText('The handheld left before the cast was ready')
})
