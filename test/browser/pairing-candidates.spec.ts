import { test, expect, type Page } from '@playwright/test'
import { generateCode } from '../../shared/ticket'
import { SILENT_SIGNAL_URL } from './settings'

/**
 * A typed code cannot carry the rig's fingerprint, so the handheld asks the person to compare the
 * short fingerprint before it answers. ICE candidates from the rig arrive during that wait. This
 * test stands in for the rig over the room socket and checks that its candidates survive the wait
 * instead of being thrown away before the peer connection exists (the finding in issue #93).
 */

const FINGERPRINT = Array(32).fill('AA').join(':')
const SDP = `v=0\r\na=fingerprint:sha-256 ${FINGERPRINT}\r\n`

const steps = (page: Page) => page.getByRole('navigation', { name: 'Steps' })

async function installFakePeerConnection(page: Page): Promise<void> {
  await page.addInitScript(
    ({ fingerprint, sdp }) => {
      const added: unknown[] = []
      ;(window as unknown as { __candidates: unknown[] }).__candidates = added
      class FakePeerConnection {
        connectionState = 'new'
        private listeners: Record<string, Array<() => void>> = {}
        static async generateCertificate() {
          return { getFingerprints: () => [{ algorithm: 'sha-256', value: fingerprint }] }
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
        async setLocalDescription() {}
        async setRemoteDescription() {}
        async addIceCandidate(candidate: unknown) {
          added.push(candidate)
        }
        async getStats() {
          return new Map()
        }
        close() {}
      }
      ;(window as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection = FakePeerConnection
    },
    { fingerprint: FINGERPRINT, sdp: SDP }
  )
}

test('candidates from the rig survive the fingerprint confirmation wait', async ({ page }) => {
  await installFakePeerConnection(page)

  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )

  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      // Give the page time to attach its message listener before the rig speaks.
      await new Promise((resolve) => setTimeout(resolve, 100))
      ws.send(JSON.stringify({ type: 'hello', role: 'rig', fingerprint: FINGERPRINT }))
      ws.send(JSON.stringify({ type: 'signal', payload: { kind: 'offer', sdp: SDP } }))
      ws.send(
        JSON.stringify({
          type: 'signal',
          payload: { kind: 'candidate', candidate: { candidate: 'candidate:1 udp 1 192.0.2.1 5000' } }
        })
      )
      ws.send(
        JSON.stringify({
          type: 'signal',
          payload: { kind: 'candidate', candidate: { candidate: 'candidate:2 udp 1 192.0.2.2 5001' } }
        })
      )
      ws.onMessage(() => undefined)
    }
  )

  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()

  // The offer and both candidates arrive before the person confirms.
  await expect(page.getByRole('button', { name: 'They match — connect' })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __candidates: unknown[] }).__candidates.length)).toBe(0)

  await page.getByRole('button', { name: 'They match — connect' }).click()

  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { __candidates: unknown[] }).__candidates.length)
  ).toBe(2)
})
