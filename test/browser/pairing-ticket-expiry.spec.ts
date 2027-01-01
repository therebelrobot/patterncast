import { test, expect, type Page } from '@playwright/test'
import { TICKET_TTL_MS } from '../../shared/ticket'

/**
 * A rig ticket that expires before a handheld joins.
 *
 * `armExpiry()` stops the camera and closes the room, but the stopped stream used to stay in
 * session state. `CameraScreen` then treated this device as a rig still holding a camera and
 * rendered the dead stream on Cast instead of opening the local camera.
 *
 * The expiry delay is ten minutes; this test maps the exact `TICKET_TTL_MS` timeout to 50 ms so
 * the same expiry callback runs without waiting.
 */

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

test('an expired rig ticket releases the stopped camera and Cast opens the local camera', async ({
  page
}) => {
  await page.addInitScript((ttl: number) => {
    const original = window.setTimeout.bind(window)
    window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: unknown[]) =>
      original(handler, delay === ttl ? 50 : delay, ...args)) as typeof window.setTimeout

    const media = navigator.mediaDevices
    const getUserMedia = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints: MediaStreamConstraints) => {
      const stream = await getUserMedia(constraints)
      const holder = window as unknown as { __acquiredStreams?: MediaStream[] }
      holder.__acquiredStreams ??= []
      holder.__acquiredStreams.push(stream)
      return stream
    }
  }, TICKET_TTL_MS)

  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    (ws) => {
      ws.onMessage(() => undefined)
    }
  )

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.locator('.pair-state')).toContainText('Waiting for the handheld')

  await expect(page.locator('.pair-state')).toContainText('That code expired. Start a new one.')
  await expect(page.getByRole('button', { name: 'Pair again' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use this device alone' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()

  const acquired = await page.evaluate(() =>
    ((window as unknown as { __acquiredStreams?: MediaStream[] }).__acquiredStreams ?? []).map(
      (stream) => stream.getVideoTracks().map((track) => track.readyState)
    )
  )
  expect(acquired.length).toBeGreaterThanOrEqual(2)
  expect(acquired.slice(0, -1).every((tracks) => tracks[0] === 'ended')).toBe(true)
  expect(acquired.at(-1)).toEqual(['live'])

  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')
  await expect(page.getByText('This device is the rig')).toHaveCount(0)
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })

  // The local camera opened for Cast is a fresh, live stream, not the stopped rig one.
  const afterExpiry = await page.evaluate(() =>
    ((window as unknown as { __acquiredStreams?: MediaStream[] }).__acquiredStreams ?? []).map(
      (stream) => stream.getVideoTracks().map((track) => track.readyState)
    )
  )
  expect(afterExpiry.length).toBeGreaterThanOrEqual(2)
  expect(afterExpiry[0]).toEqual(['ended'])
  expect(afterExpiry.at(-1)).toEqual(['live'])
})
