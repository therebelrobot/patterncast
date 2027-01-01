import { test, expect, type Page } from '@playwright/test'

/**
 * Cast's blocked states ([#143]).
 *
 * A cast with no pattern says so in the stage area and offers the Pattern step as the next move,
 * without asking for the camera. A camera that cannot open names the likely cause and offers a
 * retry when one can help; a successful retry recovers in place. No-marker stays a stage status,
 * not a camera failure.
 */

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

async function waitForCamera(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
}

async function installCameraProbe(
  page: Page,
  initialMode: 'ok' | 'deny' | 'missing' = 'ok'
): Promise<void> {
  await page.addInitScript((mode: string) => {
    const state = window as unknown as {
      __cameraMode: string
      __gumCalls: number
      __streams: MediaStream[]
    }
    state.__cameraMode = mode
    state.__gumCalls = 0
    state.__streams = []
    const media = navigator.mediaDevices
    if (!media) return
    const original = media.getUserMedia.bind(media)
    media.getUserMedia = async (constraints: MediaStreamConstraints) => {
      state.__gumCalls += 1
      if (state.__cameraMode === 'deny') {
        throw new DOMException('Permission denied', 'NotAllowedError')
      }
      if (state.__cameraMode === 'missing') {
        throw new DOMException('No camera', 'NotFoundError')
      }
      const stream = await original(constraints)
      state.__streams.push(stream)
      return stream
    }
  }, initialMode)
}

test('no pattern shows a blocked stage, opens the Pattern step, and does not ask for the camera', async ({
  page
}) => {
  await installCameraProbe(page)

  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()

  const blocked = page.locator('.cast-blocked')
  await expect(blocked).toBeVisible()
  await expect(blocked.getByRole('heading', { name: 'No pattern yet' })).toBeVisible()
  await expect(blocked).toContainText('Open a pattern on the Pattern step')
  await expect(blocked.getByRole('button', { name: 'Open a pattern' })).toBeVisible()
  await expect(page.locator('video.camera')).toHaveCount(0)
  expect(
    await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls)
  ).toBe(0)

  await blocked.getByRole('button', { name: 'Open a pattern' }).click()
  await expect(steps(page).getByRole('button', { name: 'Pattern', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )

  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await waitForCamera(page)
  await expect(page.locator('.cast-blocked')).toHaveCount(0)
  expect(
    await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls)
  ).toBeGreaterThan(0)
})

test('a manual calibration survives the no-pattern detour', async ({ page }) => {
  await page.goto('/app/')
  await steps(page).getByRole('button', { name: 'Calibrate', exact: true }).click()
  await page.getByRole('button', { name: 'No printer', exact: true }).click()
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('.manual-frame video.camera')
    return video instanceof HTMLVideoElement && video.videoWidth > 0 && video.readyState >= 2
  })
  await page.getByLabel('Rectangle width').fill('18')
  await page.getByLabel('Rectangle height').fill('24')
  await page.getByRole('button', { name: 'Use this calibration' }).click()

  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await expect(page.locator('.cast-blocked').getByRole('heading', { name: 'No pattern yet' })).toBeVisible()

  await page.locator('.cast-blocked').getByRole('button', { name: 'Open a pattern' }).click()
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()
  await waitForCamera(page)
  await expect(page.locator('.cast-blocked')).toHaveCount(0)
  await expect(page.locator('.accuracy-headline')).toContainText('at the first corner')
})

test('permission denial offers a retry that recovers in place without leaking a stream', async ({
  page
}) => {
  await installCameraProbe(page, 'deny')

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Camera permission is blocked.')
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible()
  const beforeRetry = await page.evaluate(
    () => (window as unknown as { __gumCalls: number }).__gumCalls
  )
  expect(beforeRetry).toBeGreaterThan(0)

  // Repeated failure keeps the action available.
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(alert).toContainText('Camera permission is blocked.')
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls))
    .toBeGreaterThan(beforeRetry)

  // Recovery without a reload, and only one live stream acquired.
  await page.evaluate(() => {
    const state = window as unknown as { __cameraMode: string; __marker: number }
    state.__cameraMode = 'ok'
    state.__marker = 1
  })
  await alert.getByRole('button', { name: 'Try again' }).click()
  await waitForCamera(page)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('video.camera')).toHaveCount(1)
  await expect(page.locator('.stage-status')).toContainText(
    'Point the camera at the calibration sheet.'
  )
  expect(await page.evaluate(() => (window as unknown as { __marker: number }).__marker)).toBe(1)
  const streams = await page.evaluate(() =>
    (window as unknown as { __streams: MediaStream[] }).__streams.map((stream) =>
      stream.getTracks().map((track) => track.readyState)
    )
  )
  expect(streams.length).toBeGreaterThanOrEqual(1)
  expect(streams.slice(0, -1).every((tracks) => tracks[0] === 'ended')).toBe(true)
  expect(streams.at(-1)).toEqual(['live'])
  expect(streams.filter((tracks) => tracks[0] === 'live')).toHaveLength(1)
})

test('a missing camera names the cause and offers Try again', async ({ page }) => {
  await installCameraProbe(page, 'missing')

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('No camera found.')
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible()
})

test('an insecure context explains HTTPS and does not offer a retry that cannot succeed', async ({
  page
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, get: () => false })
  })

  await page.goto('/app/')
  await loadPattern(page)
  await steps(page).getByRole('button', { name: 'Cast', exact: true }).click()

  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Camera access needs HTTPS.')
  await expect(alert.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expect(page.locator('video.camera')).toHaveCount(0)
})
