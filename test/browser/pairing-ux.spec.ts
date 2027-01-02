import { test, expect, type Locator, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { generateCode, shortFingerprint } from '../../shared/ticket'

/**
 * Pairing screens aligned with the UX pass (#145).
 *
 * The rig ticket carries the QR, grouped code, countdown, fingerprint and copy action; the typed
 * code path asks the person to compare the eight-character short fingerprint by eye before
 * connecting. The security copy and the selectable-link fallback stay in place.
 */

const SHOTS_DIR = process.env.SHOTS_DIR
const FINGERPRINT = Array(32).fill('AA').join(':')
const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

async function openSource(page: Page): Promise<void> {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement
    return root.scrollWidth - root.clientWidth
  })
  expect(overflow).toBeLessThanOrEqual(0)
}

async function expectPairingChrome(page: Page): Promise<void> {
  await expect(page.locator('.shell > header')).toBeHidden()
  await expect(page.getByRole('navigation', { name: 'Steps' })).toBeHidden()
  await expect(page.locator('.shell > .footer')).toBeHidden()
  await expect(page.locator('.cast-source')).toHaveCount(0)
}

async function expectInViewport(page: Page, locator: Locator): Promise<void> {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height).toBeLessThanOrEqual(844)
}

test('rig ticket matches the UX pass and copy link keeps a fallback field', async ({ page }) => {
  await page.addInitScript(() => {
    const holder = window as unknown as { __copied?: string }
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          holder.__copied = text
        }
      }
    })
  })
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )
  await page.routeWebSocket((url) => url.pathname.startsWith('/room/'), (ws) => {
    ws.onMessage(() => undefined)
  })

  await openSource(page)
  await page.getByRole('button', { name: 'This device has the camera' }).click()

  await expect(page.locator('.pair-chip')).toHaveText('RIG')
  await expect(page.getByText('Cast · Two devices')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Point the handheld at this code.' })).toBeVisible()
  await expect(
    page.getByText('It holds the camera. You keep the live view and tools in your hand.')
  ).toBeVisible()
  await expect(page.getByText('Or type this code')).toBeVisible()
  await expect(page.locator('.pair-code strong')).toHaveText(/^[0-9A-Z]{3}-[0-9A-Z]{3}-[0-9A-Z]{3}-[0-9A-Z]{3}$/)
  await expect(page.locator('.pair-expiry')).toContainText('Expires in')
  await expect(page.locator('.pair-fingerprint strong')).toHaveText(
    /^[0-9A-Z]{4}-[0-9A-Z]{4}$/
  )
  await expect(page.locator('.qr svg')).toBeVisible()
  await expect(page.locator('.pair-state')).toContainText('Waiting for the handheld')
  await expectPairingChrome(page)
  await expectInViewport(page, page.getByRole('button', { name: 'Use this device alone' }))

  const targets = page.locator(
    '.pair-back, .pair-new-code, .pair-copy, .pair-link-more summary, .pair-stop'
  )
  for (const button of await targets.all()) {
    const box = await button.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  }
  await expectNoHorizontalScroll(page)
  await shoot(page, '145-rig-ticket-after-390x844')

  await page.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  const link = await page.getByLabel('Pairing link').inputValue()
  expect(link).toContain('code=')
  expect(link).toContain('fp=')
  expect(await page.evaluate(() => (window as unknown as { __copied?: string }).__copied)).toBe(link)
})

test('copy failure opens the selectable link field', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error('clipboard blocked')
        }
      }
    })
  })
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )
  await page.routeWebSocket((url) => url.pathname.startsWith('/room/'), (ws) => {
    ws.onMessage(() => undefined)
  })

  await openSource(page)
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.locator('.pair-state')).toContainText('Waiting for the handheld')

  await page.getByRole('button', { name: 'Copy link' }).click()
  const field = page.getByLabel('Pairing link')
  await expect(field).toBeVisible()
  expect(await field.inputValue()).toContain('code=')
})

test('typed handheld confirmation matches the UX pass and rejecting returns to code entry', async ({
  page
}) => {
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )
  await page.routeWebSocket((url) => url.pathname.startsWith('/room/'), async (ws) => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    ws.send(JSON.stringify({ type: 'hello', role: 'rig', fingerprint: FINGERPRINT }))
    ws.onMessage(() => undefined)
  })

  await openSource(page)
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await expect(page.getByRole('heading', { name: 'Pair with the rig' })).toBeVisible()
  await expect(page.locator('.pair-chip')).toHaveText('HANDHELD')
  await expect(page.getByText('Cast · Pairing')).toBeVisible()
  await expectPairingChrome(page)
  await shoot(page, '145-handheld-entry-after-390x844')

  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()

  await expect(
    page.getByRole('heading', { name: 'Do these eight characters match?' })
  ).toBeVisible()
  await expect(
    page.getByText('The code got you into the room. This check proves which device you’re talking to.')
  ).toBeVisible()
  await expect(page.getByText('The rig’s screen should show')).toBeVisible()
  const short = (shortFingerprint(FINGERPRINT) ?? '').replace('-', '')
  const spaced = short.match(/.{1,2}/g)?.join(' ') ?? short
  await expect(page.locator('.pair-compare strong')).toHaveText(spaced)
  await expect(
    page.getByText('Eight characters are the rig’s fingerprint. They travel by eye — never through the server.')
  ).toBeVisible()
  await expect(page.getByText('Typed code path')).toBeVisible()
  await expect(
    page.getByText('After this, video is encrypted between the two devices.')
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'They match — connect' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'That is not the rig' })).toBeVisible()
  await expect(
    page.getByText('Rejecting closes the connection and returns to the code screen.')
  ).toBeVisible()
  await expect(page.locator('.pair-state')).toContainText('Waiting for you to compare the fingerprints')
  await expectPairingChrome(page)
  await expectInViewport(page, page.getByRole('button', { name: 'They match — connect' }))
  await expectInViewport(page, page.getByRole('button', { name: 'That is not the rig' }))

  for (const name of ['They match — connect', 'That is not the rig', 'Back']) {
    const box = await page.getByRole('button', { name, exact: true }).boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  }
  await expectNoHorizontalScroll(page)
  await shoot(page, '145-handheld-confirm-after-390x844')

  await page.getByRole('button', { name: 'That is not the rig' }).click()
  await expect(page.getByLabel('Pairing code from the rig')).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Do these eight characters match?' })
  ).toHaveCount(0)
})

test('leaving pairing restores the shell and the local cast source bar', async ({ page }) => {
  await page.routeWebSocket(/\/room\//, (ws) => {
    ws.onMessage(() => undefined)
  })

  await page.goto('/app/')
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await expect(page.getByLabel('Pairing code from the rig')).toBeVisible()
  await expectPairingChrome(page)

  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('.shell > header')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Steps' })).toBeVisible()
  await expect(page.locator('.shell > .footer')).toBeVisible()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')
})
