import { expect, test } from '@playwright/test'

/**
 * The app shell must survive a network blip at the cloth: after one online visit, a reload with
 * the network off still reaches the Pattern screen. The service worker is not auto-registered by
 * the dev server (registration is production-only), so the test registers it by hand — the same
 * /sw.js the production build serves.
 */
test('the built app boots offline after one visit and caches no pattern data', async ({
  page,
  context
}) => {
  await page.goto('/app/')
  await expect(page.getByText('Start with your pattern.')).toBeVisible()

  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
  })

  // One controlled navigation puts the shell in the cache; without control, the first load is not
  // seen by the worker at all.
  await page.reload()
  await expect(page.getByText('Start with your pattern.')).toBeVisible()
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))

  await page.waitForFunction(async () => {
    const names = await caches.keys()
    const name = names.find((key) => key.startsWith('patterncast-shell-'))
    if (!name) return false
    const keys = await caches.open(name).then((cache) => cache.keys())
    return keys.some((request) => request.url.includes('main.tsx')) && keys.length > 5
  })

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('Start with your pattern.')).toBeVisible()

  const cachedUrls = await page.evaluate(async () => {
    const names = await caches.keys()
    const name = names.find((key) => key.startsWith('patterncast-shell-'))
    if (!name) return []
    const keys = await caches.open(name).then((cache) => cache.keys())
    return keys.map((request) => request.url)
  })
  expect(cachedUrls.length).toBeGreaterThan(5)
  expect(
    cachedUrls.some((url) => /\.(pdf|webm|mp4)(\?|$)/.test(url)),
    cachedUrls.join('\n')
  ).toBe(false)
})
