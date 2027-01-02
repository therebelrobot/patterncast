import { test, expect, type Page } from '@playwright/test'
import type { WebSocketRoute } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { generateCode } from '../../shared/ticket'
import { SILENT_SIGNAL_URL } from './settings'

/**
 * The single-device fallback and recovery states ([#144]).
 *
 * Every active two-device state keeps `Use this device alone` one tap away, and a live cast that
 * drops gets a recovery card over Cast with both `Pair again` and `Use this device alone`.
 *
 * `SHOTS_DIR` writes the phone-sized before/after screenshots for the PR; nothing is written
 * otherwise.
 */

const SHOTS_DIR = process.env.SHOTS_DIR
const FINGERPRINT = Array(32).fill('AA').join(':')
const SDP = `v=0\r\na=fingerprint:sha-256 ${FINGERPRINT}\r\n`

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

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

async function trackStreams(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const media = navigator.mediaDevices
    const original = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints: MediaStreamConstraints) => {
      const stream = await original(constraints)
      const holder = window as unknown as { __streams?: MediaStream[] }
      holder.__streams ??= []
      holder.__streams.push(stream)
      return stream
    }
  })
}

function streamStates(page: Page): Promise<Array<Array<string>>> {
  return page.evaluate(() =>
    ((window as unknown as { __streams?: MediaStream[] }).__streams ?? []).map((stream) =>
      stream.getTracks().map((track) => track.readyState)
    )
  )
}

async function installFakePeerConnection(page: Page): Promise<void> {
  await page.addInitScript(
    ({ fingerprint, sdp }) => {
      class FakePeerConnection {
        connectionState = 'new'
        closed = false
        private listeners: Record<string, Array<() => void>> = {}

        static async generateCertificate() {
          return { getFingerprints: () => [{ algorithm: 'sha-256', value: fingerprint }] }
        }

        constructor() {
          ;(window as unknown as { __pc: unknown }).__pc = this
        }

        addEventListener(type: string, fn: () => void) {
          ;(this.listeners[type] ??= []).push(fn)
        }

        fire(type: string) {
          for (const fn of this.listeners[type] ?? []) fn()
        }

        addTrack() {
          return { getParameters: () => ({}), setParameters: async () => undefined }
        }

        async createOffer() {
          return { type: 'offer', sdp }
        }

        async createAnswer() {
          return { type: 'answer', sdp }
        }

        async setLocalDescription() {
          this.connectionState = 'connected'
          this.fire('connectionstatechange')
        }

        async setRemoteDescription() {}

        async addIceCandidate() {}

        async getStats() {
          return new Map()
        }

        close() {
          this.closed = true
        }
      }
      ;(window as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection =
        FakePeerConnection
    },
    { fingerprint: FINGERPRINT, sdp: SDP }
  )
}

async function openLiveHandheld(
  page: Page
): Promise<{ sockets: WebSocketRoute[]; closedSockets: () => number }> {
  await installFakePeerConnection(page)
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )

  const sockets: WebSocketRoute[] = []
  let closed = 0
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      sockets.push(ws)
      ws.onMessage(() => undefined)
      ws.onClose(() => {
        closed += 1
      })
      await new Promise((resolve) => setTimeout(resolve, 100))
      ws.send(JSON.stringify({ type: 'hello', role: 'rig', fingerprint: FINGERPRINT }))
      ws.send(JSON.stringify({ type: 'signal', payload: { kind: 'offer', sdp: SDP } }))
    }
  )

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'They match — connect' }).click()
  await expect(page.locator('.pair-state')).toContainText('Paired. You confirmed the rig')
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()

  return { sockets, closedSockets: () => closed }
}

test('the rig waiting state keeps Use this device alone one tap away', async ({ page }) => {
  await trackStreams(page)
  await page.routeWebSocket(/\/room\//, (ws) => {
    ws.onMessage(() => undefined)
  })

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.locator('.pair-state')).toContainText('Waiting for the handheld')
  await shoot(page, '144-rig-waiting-390x844')

  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()
  await page.getByRole('button', { name: 'Use this device alone' }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')
  await expect(page.getByText('Waiting for the handheld.')).toHaveCount(0)
  await expect(page.locator('video.camera')).toBeVisible()

  await expect.poll(async () => (await streamStates(page)).at(-1)).toEqual(['live'])
  const streams = await streamStates(page)
  expect(streams.length).toBeGreaterThanOrEqual(2)
  expect(streams[0]).toEqual(['ended'])
})

test('handheld code entry and confirmation keep Use this device alone', async ({ page }) => {
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      ws.onMessage(() => undefined)
      await new Promise((resolve) => setTimeout(resolve, 100))
      ws.send(JSON.stringify({ type: 'hello', role: 'rig', fingerprint: FINGERPRINT }))
    }
  )

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()

  await expect(page.getByLabel('Pairing code from the rig')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()

  await expect(page.getByRole('button', { name: 'They match — connect' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()
  await shoot(page, '144-handheld-confirm-390x844')

  await page.getByRole('button', { name: 'Use this device alone' }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')
  await expect(page.getByRole('button', { name: 'They match — connect' })).toHaveCount(0)
  await expect(page.locator('video.camera')).toBeVisible()
})

test('a refused handheld pairing offers Pair again and Use this device alone', async ({ page }) => {
  await page.route(`${SILENT_SIGNAL_URL}/health`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, relay: 'enabled' })
    })
  )

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()

  await expect(page.locator('.pair-state')).toContainText(
    'Could not reach the pairing room. The code may have expired, or already be in use.'
  )
  await expect(page.getByRole('button', { name: 'Pair again' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()
  await shoot(page, '144-handheld-failed-390x844')

  await page.getByRole('button', { name: 'Pair again' }).click()
  await expect(page.getByLabel('Pairing code from the rig')).toBeVisible()
  await expect(page.locator('.pair-state')).toContainText('Type the code')
  await page.getByRole('button', { name: 'Use this device alone' }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')
  await expect(page.locator('video.camera')).toBeVisible()
})

test('a dropped live cast shows the recovery card and Pair again returns to pairing', async ({
  page
}) => {
  const { sockets } = await openLiveHandheld(page)

  await sockets[0]?.send(JSON.stringify({ type: 'peer-left' }))
  await expect(page.locator('.cast-lost')).toBeVisible()
  await expect(page.locator('.shell > header')).toBeHidden()
  await expect(page.getByRole('navigation', { name: 'Steps' })).toBeHidden()
  await expect(page.locator('.shell > .footer')).toBeHidden()
  await expect(page.locator('.cast-source')).toHaveCount(0)
  await expect(page.locator('.pair-topbar')).toContainText('Cast · Two devices')
  await expect(page.locator('.pair-chip')).toHaveText('HANDHELD')
  await expect(page.getByRole('heading', { name: 'The rig’s camera dropped.' })).toBeVisible()
  await expect(page.locator('.cast-lost')).toContainText(
    'Your pattern and calibration are still here.'
  )
  await expect(page.getByRole('button', { name: 'Pair again' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()
  const viewport = await page.locator('.cast').boundingBox()
  expect(viewport).toEqual({ x: 0, y: 0, width: 390, height: 844 })
  await shoot(page, '144-cast-lost-390x844')

  await page.getByRole('button', { name: 'Pair again' }).click()
  await expect(page.getByLabel('Pairing code from the rig')).toBeVisible()
  await expect(page.locator('.cast-lost')).toHaveCount(0)
  await expect(page.locator('.cast-source')).toHaveCount(0)
})

test('Use this device alone from the lost card switches to the local camera', async ({ page }) => {
  const { closedSockets } = await openLiveHandheld(page)

  await page.evaluate(() => {
    const pc = (window as unknown as { __pc: { connectionState: string; fire: (type: string) => void } })
      .__pc
    pc.connectionState = 'failed'
    pc.fire('connectionstatechange')
  })

  await expect(page.locator('.cast-lost')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pair again' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()

  await page.getByRole('button', { name: 'Use this device alone' }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')
  await expect(page.locator('.cast-lost')).toHaveCount(0)
  await expect(page.locator('video.camera')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __pc: { closed: boolean } }).__pc.closed))
    .toBe(true)
  await expect.poll(closedSockets).toBe(1)
})
