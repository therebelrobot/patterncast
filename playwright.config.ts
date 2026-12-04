import { defineConfig } from '@playwright/test'
import { APP_PORT, SILENT_SIGNAL_URL } from './test/browser/settings'

/**
 * Browser tests: the states a unit test cannot stand in for.
 *
 * The app is built against a signalling address nothing listens on, so every upgrade fails the way
 * a real outage fails, and each test decides what the Worker's `/health` says by routing it. No
 * Cloudflare quota is involved, so the test says the same thing on a quiet Tuesday and on the day
 * the free plan runs out ([#68](https://github.com/therebelrobot/patterncast/issues/68)).
 *
 * The viewport is the phone the tool is used on. Chromium is given a fake camera so the Cast step
 * can be reached without a person holding it.
 */

export default defineConfig({
  testDir: './test/browser',
  // One dev server and one browser: the states are cheap, and this keeps a small machine honest.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    viewport: { width: 390, height: 844 },
    launchOptions: {
      // `--disable-gpu` is what lets a video frame reach a screenshot in this setup; without it the
      // cast photographs as a black rectangle. The fake device supplies the picture.
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--disable-gpu'
      ]
    }
  },
  webServer: {
    command: `npm run dev -- --port ${APP_PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${APP_PORT}/app/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { VITE_SIGNAL_URL: SILENT_SIGNAL_URL }
  }
})
