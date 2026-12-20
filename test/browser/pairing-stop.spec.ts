import { test, expect } from '@playwright/test'

/**
 * Stop and Back must cancel a pairing that is still opening ([#121]).
 *
 * The fake camera holds the first `getUserMedia` call open until the test releases it, and the room
 * WebSocket is mocked so a late connection would stay open instead of failing quickly. Pressing Stop
 * while the camera is still opening must release the late stream and never open the room.
 */

const steps = (page: import('@playwright/test').Page) =>
  page.getByRole('navigation', { name: 'Steps' })

test('Stop while the camera is opening cancels it and never opens the room', async ({ page }) => {
  let sockets = 0
  await page.routeWebSocket(/\/room\//, (ws) => {
    sockets += 1
    ws.onMessage(() => undefined)
  })

  await page.addInitScript(() => {
    const state = window as unknown as {
      __cameraReady: boolean
      __releaseCamera?: () => void
      __stream?: MediaStream
    }
    state.__cameraReady = false
    let delayed = false
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const patched = async (constraints: MediaStreamConstraints) => {
      const stream = await original(constraints)
      state.__stream = stream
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

  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Pair', exact: true }).click()
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.getByText('Opening the camera and the room…')).toBeVisible()
  await page.waitForFunction(() => (window as unknown as { __cameraReady: boolean }).__cameraReady)

  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByRole('button', { name: 'This device has the camera' })).toBeVisible()

  await page.evaluate(() => {
    ;(window as unknown as { __releaseCamera?: () => void }).__releaseCamera?.()
  })
  await page.waitForTimeout(400)

  const tracks = await page.evaluate(() =>
    (window as unknown as { __stream?: MediaStream }).__stream?.getTracks().map((track) => track.readyState)
  )
  expect(tracks).toEqual(['ended'])
  expect(sockets).toBe(0)
  await expect(page.getByRole('button', { name: 'This device has the camera' })).toBeVisible()
  await expect(page.getByText('Waiting for the handheld.')).toHaveCount(0)

  // The cancelled session left no state behind: a fresh start still works.
  await page.getByRole('button', { name: 'This device has the camera' }).click()
  await expect(page.getByText('Waiting for the handheld.')).toBeVisible()
  expect(sockets).toBe(1)
})
