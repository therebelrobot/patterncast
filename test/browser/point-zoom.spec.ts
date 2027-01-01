import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { generateCode } from '../../shared/ticket'
import { SILENT_SIGNAL_URL } from './settings'

/**
 * Point zoom and Fit in the handheld's cast view (#61).
 *
 * The stage is only zoomable while the handheld is viewing a live rig, so the test stands in for
 * the rig over the room socket: a matching offer, a real local video track delivered as the remote
 * one, and a fake connection that reports `connected`. Nothing here changes what the app believes
 * about the fingerprint — the offer is still checked before it is answered.
 *
 * `SHOTS_DIR` writes the before/after screenshots that go on the PR.
 */

const FINGERPRINT = Array(32).fill('AA').join(':')
const SDP = `v=0\r\na=fingerprint:sha-256 ${FINGERPRINT}\r\n`

const SHOTS_DIR = process.env.SHOTS_DIR

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

async function installFakeRig(page: Page): Promise<void> {
  await page.addInitScript(
    ({ fingerprint, sdp }) => {
      const listeners: Record<string, Array<(payload?: unknown) => void>> = {}
      class FakePeerConnection extends EventTarget {
        connectionState = 'new'
        constructor() {
          super()
          ;(window as unknown as { __pc: unknown }).__pc = this
        }
        static async generateCertificate() {
          return { getFingerprints: () => [{ algorithm: 'sha-256', value: fingerprint }] }
        }
        addEventListener(type: string, fn: (payload?: unknown) => void) {
          ;(listeners[type] ??= []).push(fn)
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
        async addIceCandidate() {}
        async getStats() {
          return new Map()
        }
        close() {}
      }
      ;(window as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection = FakePeerConnection
      ;(window as unknown as { __fire: unknown }).__fire = (
        type: string,
        payload?: unknown
      ): void => {
        for (const fn of listeners[type] ?? []) fn(payload)
      }
    },
    { fingerprint: FINGERPRINT, sdp: SDP }
  )
}

async function openLiveCast(page: Page): Promise<void> {
  await installFakeRig(page)
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      await new Promise((resolve) => setTimeout(resolve, 100))
      ws.send(JSON.stringify({ type: 'hello', role: 'rig', fingerprint: FINGERPRINT }))
      ws.send(JSON.stringify({ type: 'signal', payload: { kind: 'offer', sdp: SDP } }))
      ws.onMessage(() => undefined)
    }
  )

  await page.goto('/app/')
  const steps = page.getByRole('navigation', { name: 'Steps' })
  await steps.getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'They match — connect' }).click()

  // Hand the handheld a real video track as the rig's, then let the connection settle.
  await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true })
    const pc = (window as unknown as { __pc: { connectionState: string } }).__pc
    const fire = (window as unknown as { __fire: (type: string, payload?: unknown) => void }).__fire
    fire('track', { track: stream.getVideoTracks()[0], streams: [stream] })
    pc.connectionState = 'connected'
    fire('connectionstatechange')
  })

  await steps.getByRole('button', { name: 'Cast', exact: true }).click()
  await expect(page.getByRole('group', { name: 'View zoom' })).toBeVisible()
  await page.waitForFunction(() => {
    const video = document.querySelector('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
}

const readout = (page: Page) => page.locator('.zoom-controls output')

test('a tap zooms about the tapped point, Fit returns, and a tap goes back', async ({ page }) => {
  await openLiveCast(page)
  const stage = page.locator('.stage')
  const box = await stage.boundingBox()
  expect(box).not.toBeNull()
  if (!box) return

  await shoot(page, '61-before')

  // Tap off-centre: the scale steps up and the content point stays under the finger.
  const focus = { x: 90, y: 110 }
  await page.mouse.click(box.x + focus.x, box.y + focus.y)
  await expect(readout(page)).toHaveText('1.5×')
  const zoomed = await page.locator('.stage-content').evaluate((el) => getComputedStyle(el).transform)
  expect(zoomed).toContain('1.5')
  await shoot(page, '61-point-zoom')

  await page.getByRole('button', { name: 'Fit the whole view' }).click()
  await expect(readout(page)).toHaveText('1.0×')
  await expect(page.getByRole('button', { name: 'Back to the previous zoom' })).toBeVisible()
  await shoot(page, '61-fit')

  // After Fit the next tap restores the zoom that was just given up.
  await page.mouse.click(box.x + focus.x, box.y + focus.y)
  await expect(readout(page)).toHaveText('1.5×')
  await expect(page.getByRole('button', { name: 'Back to the previous zoom' })).toBeHidden()
  await shoot(page, '61-back')
})

test('the documented ceiling holds for taps, buttons and keys', async ({ page }) => {
  await openLiveCast(page)
  const box = await page.locator('.stage').boundingBox()
  expect(box).not.toBeNull()
  if (!box) return

  for (let i = 0; i < 6; i += 1) {
    await page.mouse.click(box.x + 60, box.y + 60)
  }
  await expect(readout(page)).toHaveText('4.0×')
  await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveAttribute(
    'title',
    /Maximum 4× zoom/
  )

  await page.mouse.click(box.x + 60, box.y + 60)
  await expect(readout(page)).toHaveText('4.0×')

  await page.keyboard.press('f')
  await expect(readout(page)).toHaveText('1.0×')
  await page.keyboard.press('f')
  await expect(readout(page)).toHaveText('4.0×')
  await page.keyboard.press('-')
  await expect(readout(page)).toHaveText('2.7×')
  await page.keyboard.press('+')
  await expect(readout(page)).toHaveText('4.0×')
})

test('panning still moves the picture and its overlay as one', async ({ page }) => {
  await openLiveCast(page)
  const box = await page.locator('.stage').boundingBox()
  expect(box).not.toBeNull()
  if (!box) return
  await page.mouse.click(box.x + 195, box.y + 250)
  await expect(readout(page)).toHaveText('1.5×')

  const before = await page.locator('.stage-content').evaluate((el) => getComputedStyle(el).transform)
  await page.mouse.move(box.x + 195, box.y + 250)
  await page.mouse.down()
  await page.mouse.move(box.x + 245, box.y + 270, { steps: 6 })
  await page.mouse.up()
  const after = await page.locator('.stage-content').evaluate((el) => getComputedStyle(el).transform)
  expect(after).not.toEqual(before)

  // The video and the overlay are children of the one transformed stage: neither can drift.
  const shared = await page.locator('.stage-content').evaluate((el) => ({
    video: el.querySelector('video.camera')?.parentElement === el,
    overlay: el.querySelector('canvas.overlay')?.parentElement === el
  }))
  expect(shared).toEqual({ video: true, overlay: true })
})
