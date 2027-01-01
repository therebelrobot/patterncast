import { test, expect, type Page } from '@playwright/test'
import type { WebSocketRoute } from '@playwright/test'
import { generateCode } from '../../shared/ticket'

/**
 * A peer that leaves after the cast is live ends the session cleanly.
 *
 * The room reports `peer-left` when the other device disconnects. The rig must release the camera
 * it was streaming, close its peer connection and room socket, and clear the streams instead of
 * leaving them running behind an "ended" message.
 */

const FINGERPRINT = Array(32).fill('AA').join(':')
const SDP = `v=0\r\na=fingerprint:sha-256 ${FINGERPRINT}\r\n`

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

async function installFakePeerConnection(page: Page): Promise<void> {
  await page.addInitScript(
    ({ fingerprint, sdp }) => {
      const state = window as unknown as { __pcs: Array<{ closed: boolean }> }
      state.__pcs = []
      class FakePeerConnection {
        connectionState = 'new'
        closed = false
        private listeners: Record<string, Array<() => void>> = {}

        static async generateCertificate() {
          return { getFingerprints: () => [{ algorithm: 'sha-256', value: fingerprint }] }
        }

        constructor() {
          state.__pcs.push(this)
        }

        addEventListener(type: string, fn: () => void) {
          ;(this.listeners[type] ??= []).push(fn)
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
          for (const fn of this.listeners.connectionstatechange ?? []) fn()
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
      ;(window as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection = FakePeerConnection
    },
    { fingerprint: FINGERPRINT, sdp: SDP }
  )

  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const patched = async (constraints: MediaStreamConstraints) => {
      const stream = await original(constraints)
      const holder = window as unknown as { __stream?: MediaStream; __streams?: MediaStream[] }
      holder.__stream = stream
      holder.__streams ??= []
      holder.__streams.push(stream)
      return stream
    }
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: patched,
      configurable: true,
      writable: true
    })
  })
}

test('a handheld leaving a live cast stops the rig camera and closes the room', async ({ page }) => {
  await installFakePeerConnection(page)
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )

  const sockets: WebSocketRoute[] = []
  let closedSockets = 0
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      sockets.push(ws)
      ws.onMessage(() => undefined)
      ws.onClose(() => {
        closedSockets += 1
      })
      await new Promise((resolve) => setTimeout(resolve, 100))
      ws.send(JSON.stringify({ type: 'hello', role: 'handheld', fingerprint: FINGERPRINT }))
    }
  )

  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.locator('.pair-state')).toContainText('Streaming to the handheld.')
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()

  const streamIndex = await page.evaluate(() => {
    const streams = (window as unknown as { __streams?: MediaStream[] }).__streams ?? []
    return streams.length - 1
  })
  const before = await page.evaluate((index) => {
    const stream = (window as unknown as { __streams?: MediaStream[] }).__streams?.[index]
    return stream?.getTracks().map((track) => track.readyState)
  }, streamIndex)
  expect(before).toEqual(['live'])

  await sockets[0]?.send(JSON.stringify({ type: 'peer-left' }))
  await expect(page.locator('.pair-state')).toContainText('The handheld left.')
  await expect(page.getByRole('button', { name: 'Pair again' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()

  await expect
    .poll(() =>
      page.evaluate((index) => {
        const stream = (window as unknown as { __streams?: MediaStream[] }).__streams?.[index]
        return stream?.getTracks().map((track) => track.readyState)
      }, streamIndex)
    )
    .toEqual(['ended'])
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __pcs: Array<{ closed: boolean }> }).__pcs[0]?.closed))
    .toBe(true)
  await expect.poll(() => closedSockets).toBe(1)
})

test('a rig leaving a live cast closes the handheld link and room', async ({ page }) => {
  await installFakePeerConnection(page)
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )

  const sockets: WebSocketRoute[] = []
  let closedSockets = 0
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      sockets.push(ws)
      ws.onMessage(() => undefined)
      ws.onClose(() => {
        closedSockets += 1
      })
      await new Promise((resolve) => setTimeout(resolve, 100))
      ws.send(JSON.stringify({ type: 'hello', role: 'rig', fingerprint: FINGERPRINT }))
      ws.send(JSON.stringify({ type: 'signal', payload: { kind: 'offer', sdp: SDP } }))
    }
  )

  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'They match — connect' }).click()
  await expect(page.locator('.pair-state')).toContainText('Paired. You confirmed the rig')

  await sockets[0]?.send(JSON.stringify({ type: 'peer-left' }))
  await expect(page.locator('.pair-state')).toContainText('The rig left. Pair again to reconnect.')

  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __pcs: Array<{ closed: boolean }> }).__pcs[0]?.closed))
    .toBe(true)
  await expect.poll(() => closedSockets).toBe(1)
  await expect(page.getByRole('button', { name: 'They match — connect' })).toHaveCount(0)
})
