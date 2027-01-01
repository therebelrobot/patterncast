import { test, expect, type Page } from '@playwright/test'

/**
 * Stop and Back must cancel a pairing that is still opening ([#121]).
 *
 * The fake camera holds the rig's `getUserMedia` call open until the test releases it, and the room
 * WebSocket is mocked so a late connection would stay open instead of failing quickly. Pressing Stop
 * while the camera is still opening must release the late stream and never open the room.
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

test('Stop while the camera is opening cancels it and never opens the room', async ({ page }) => {
  let sockets = 0
  await page.routeWebSocket(/\/room\//, (ws) => {
    sockets += 1
    ws.onMessage(() => undefined)
  })

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  // Let Cast's own camera open before making the next call (the rig) wait.
  await page.waitForFunction(() => {
    const video = document.querySelector('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })

  await page.evaluate(() => {
    const state = window as unknown as {
      __cameraReady: boolean
      __releaseCamera?: () => void
      __streams: MediaStream[]
    }
    state.__cameraReady = false
    state.__streams = []
    let delayed = false
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const patched = async (constraints: MediaStreamConstraints) => {
      const stream = await original(constraints)
      state.__streams.push(stream)
      if (!delayed) {
        delayed = true
        state.__cameraReady = true
        await new Promise<void>((resolve) => {
          state.__releaseCamera = resolve
        })
      }
      return stream
    }
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: patched,
      configurable: true,
      writable: true
    })
  })

  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.getByText('Opening the camera and the room…')).toBeVisible()
  await page.waitForFunction(() => (window as unknown as { __cameraReady: boolean }).__cameraReady)

  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.locator('.cast-source > span').first()).toHaveText('This device’s camera')

  await page.evaluate(() => {
    ;(window as unknown as { __releaseCamera?: () => void }).__releaseCamera?.()
  })
  await page.waitForTimeout(400)

  const tracks = await page.evaluate(() =>
    (window as unknown as { __streams: MediaStream[] }).__streams.map((stream) =>
      stream.getTracks().map((track) => track.readyState)
    )
  )
  expect(tracks[0]).toEqual(['ended'])
  expect(tracks.at(-1)).toEqual(['live'])
  expect(sockets).toBe(0)
  await expect(page.getByText('Waiting for the handheld.')).toHaveCount(0)

  // The cancelled session left no state behind: a fresh start still works.
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.getByText('Waiting for the handheld.')).toBeVisible()
  expect(sockets).toBe(1)
})
