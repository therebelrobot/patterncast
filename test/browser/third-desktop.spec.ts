import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { generateCode } from '../../shared/ticket'
import { encodePatternHandoff } from '../../client/handoff'
import type { Pattern } from '../../client/pattern'

/**
 * The third shared desktop (#62, #167).
 *
 * The Worker admission and routing are covered by the Worker tests; the handoff shape by
 * `test/handoff.test.ts`. These check the two browser flows the person sees: a desktop joins,
 * gets approved by a mocked handheld, sends a pattern once and clears its copy; and the handheld
 * shows the approve prompt, rejects a malformed handoff and asks before replacing a loaded
 * pattern. `SHOTS_DIR` writes the screenshots that go on the PR.
 */

const SHOTS_DIR = process.env.SHOTS_DIR

const RIG_FINGERPRINT = Array(32).fill('AA').join(':')
const HANDHELD_FINGERPRINT = Array(32).fill('BB').join(':')
const DESKTOP_FINGERPRINT = Array(32).fill('CC').join(':')

const sdpFor = (fingerprint: string): string => `v=0\r\na=fingerprint:sha-256 ${fingerprint}\r\n`

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  await mkdir(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOTS_DIR, `${name}.png`) })
}

async function installFakePeerConnection(page: Page, fingerprint: string): Promise<void> {
  await page.addInitScript(
    ({ fingerprint, sdp }) => {
      interface FakeChannel {
        readyState: string
        listeners: Record<string, Array<(event?: unknown) => void>>
        dispatch(type: string, event?: unknown): void
        send(data: string): void
        close(): void
        open(): void
      }
      interface FakePeer {
        connectionState: string
        channels: FakeChannel[]
        addEventListener(type: string, fn: (event?: unknown) => void): void
        dispatch(type: string, event?: unknown): void
        createDataChannel(name: string): FakeChannel
      }
      const state = window as unknown as {
        __pcs: FakePeer[]
        __channels: FakeChannel[]
        __sent: string[]
      }
      state.__pcs = []
      state.__channels = []
      state.__sent = []

      class FakeChannel {
        readyState = 'connecting'
        listeners: Record<string, Array<(event?: unknown) => void>> = {}
        constructor() {
          state.__channels.push(this)
        }
        addEventListener(type: string, fn: (event?: unknown) => void) {
          ;(this.listeners[type] ??= []).push(fn)
        }
        dispatch(type: string, event?: unknown) {
          for (const fn of this.listeners[type] ?? []) fn(event)
        }
        send(data: string) {
          state.__sent.push(data)
        }
        close() {
          this.readyState = 'closed'
          this.dispatch('close')
        }
        open() {
          this.readyState = 'open'
          this.dispatch('open')
        }
      }

      class FakePeerConnection {
        connectionState = 'new'
        channels: FakeChannel[] = []
        private listeners: Record<string, Array<(event?: unknown) => void>> = {}
        static async generateCertificate() {
          return { getFingerprints: () => [{ algorithm: 'sha-256', value: fingerprint }] }
        }
        constructor() {
          state.__pcs.push(this)
        }
        addEventListener(type: string, fn: (event?: unknown) => void) {
          ;(this.listeners[type] ??= []).push(fn)
        }
        dispatch(type: string, event?: unknown) {
          for (const fn of this.listeners[type] ?? []) fn(event)
        }
        addTrack() {
          return { getParameters: () => ({}), setParameters: async () => undefined }
        }
        createDataChannel() {
          const channel = new FakeChannel()
          this.channels.push(channel)
          return channel
        }
        async createOffer() {
          return { type: 'offer', sdp }
        }
        async createAnswer() {
          return { type: 'answer', sdp }
        }
        async setLocalDescription() {
          this.connectionState = 'connected'
          this.dispatch('connectionstatechange')
        }
        async setRemoteDescription(description: { type?: string }) {
          if (description.type === 'offer') {
            const channel = new FakeChannel()
            this.channels.push(channel)
            this.dispatch('datachannel', { channel })
          }
          if (description.type === 'answer') {
            this.connectionState = 'connected'
            this.dispatch('connectionstatechange')
            for (const channel of this.channels) channel.open()
          }
        }
        async addIceCandidate() {}
        async getStats() {
          return new Map()
        }
        close() {
          this.connectionState = 'closed'
          this.dispatch('connectionstatechange')
        }
      }
      ;(window as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection = FakePeerConnection
    },
    { fingerprint, sdp: sdpFor(fingerprint) }
  )
}

function samplePattern(): Pattern {
  return {
    name: 'blouse.svg',
    pageCount: 1,
    range: { from: 1, to: 1 },
    layout: { columns: 1, rows: 1, order: 'row', overlapMm: 9.525, align: 'top' },
    outline: {
      widthPx: 100,
      heightPx: 100,
      widthMm: 100,
      heightMm: 100,
      paths: [
        {
          paint: 'stroke',
          commands: [
            { op: 'M', x: 0, y: 0 },
            { op: 'L', x: 100, y: 0 },
            { op: 'L', x: 100, y: 100 },
            { op: 'L', x: 0, y: 100 },
            { op: 'Z' }
          ]
        }
      ]
    }
  }
}

test('a desktop joins, is approved, sends once, and clears its copy', async ({ page }) => {
  await installFakePeerConnection(page, DESKTOP_FINGERPRINT)
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )

  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      ws.onMessage((message) => {
        let parsed: { type?: string; role?: string; payload?: { kind?: string } }
        try {
          parsed = JSON.parse(String(message))
        } catch {
          return
        }
        if (parsed.type === 'hello' && parsed.role === 'desktop') {
          ws.send(
            JSON.stringify({
              type: 'hello',
              role: 'handheld',
              fingerprint: HANDHELD_FINGERPRINT,
              peer: 'handheld-peer'
            })
          )
          setTimeout(() => {
            ws.send(
              JSON.stringify({
                type: 'signal',
                from: 'handheld-peer',
                payload: { kind: 'approve' }
              })
            )
          }, 80)
          return
        }
        if (parsed.type === 'signal' && parsed.payload?.kind === 'offer') {
          ws.send(
            JSON.stringify({
              type: 'signal',
              from: 'handheld-peer',
              payload: { kind: 'answer', sdp: sdpFor(HANDHELD_FINGERPRINT) }
            })
          )
        }
      })
    }
  )

  await page.goto('/app/#/desktop')
  await expect(page.getByLabel('Room code')).toBeVisible()
  await shoot(page, 'desktop-join')

  await page.getByLabel('Room code').fill(generateCode())
  await page.getByRole('button', { name: 'Join room' }).click()

  await expect(page.getByText('Desktop connected to the handheld.')).toBeVisible()
  await expect(page.getByText('Start with your pattern.')).toBeVisible()
  await shoot(page, 'desktop-prepare')

  const shape = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
    <path d="M0 0 H100 V100 H0 Z" />
  </svg>`
  await page.locator('input[type="file"]').setInputFiles({
    name: 'square.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(shape)
  })
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()

  await page.getByRole('button', { name: 'Send to cast' }).click()
  const sent = await page.evaluate(
    () => (window as unknown as { __sent: string[] }).__sent
  )
  expect(sent).toHaveLength(1)
  const handoff = JSON.parse(sent[0] ?? '{}') as {
    type?: string
    pattern?: { outline?: { mmPerPx?: number } }
  }
  expect(handoff.type).toBe('pattern')
  expect(handoff.pattern?.outline?.mmPerPx).toBeGreaterThan(0)

  // The handheld acknowledges receipt: the desktop clears its copy.
  await page.evaluate(() => {
    const state = window as unknown as {
      __channels: Array<{ readyState: string; dispatch: (type: string, event?: unknown) => void }>
    }
    const channel = state.__channels.find((entry) => entry.readyState === 'open')
    channel?.dispatch('message', { data: JSON.stringify({ type: 'ack' }) })
  })
  await expect(page.getByText('Sent. This desktop has cleared its copy.')).toBeVisible()
  await expect(page.getByText('Start with your pattern.')).toBeVisible()
  await shoot(page, 'desktop-sent')
})

test('the handheld approves the desktop, rejects a malformed handoff, and confirms a good one', async ({
  page
}) => {
  await installFakePeerConnection(page, HANDHELD_FINGERPRINT)
  await page.route('**/turn?*', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"iceServers":[]}' })
  )

  const sentToRoom: Array<{
    type?: string
    role?: string
    to?: string
    payload?: { kind?: string }
  }> = []
  const room = { send: (_message: string): void => undefined }
  await page.routeWebSocket(
    (url) => url.pathname.startsWith('/room/'),
    async (ws) => {
      room.send = (message) => ws.send(message)
      ws.onMessage((message) => {
        let parsed: { type?: string; role?: string; to?: string; payload?: { kind?: string } }
        try {
          parsed = JSON.parse(String(message))
        } catch {
          return
        }
        sentToRoom.push(parsed)
        if (parsed.type === 'hello' && parsed.role === 'handheld') {
          ws.send(
            JSON.stringify({
              type: 'hello',
              role: 'rig',
              fingerprint: RIG_FINGERPRINT,
              peer: 'rig-peer'
            })
          )
          ws.send(
            JSON.stringify({
              type: 'signal',
              from: 'rig-peer',
              to: parsed.to,
              payload: { kind: 'offer', sdp: sdpFor(RIG_FINGERPRINT) }
            })
          )
        }
        if (parsed.type === 'signal' && parsed.payload?.kind === 'approve') {
          ws.send(
            JSON.stringify({
              type: 'signal',
              from: 'desktop-peer',
              payload: { kind: 'offer', sdp: sdpFor(DESKTOP_FINGERPRINT) }
            })
          )
        }
      })
    }
  )

  // Load a pattern first, so the handoff asks before replacing it.
  await page.goto('/app/')
  const shape = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100">
    <path d="M0 0 H100 V100 H0 Z" />
  </svg>`
  await page.locator('input[type="file"]').setInputFiles({
    name: 'current.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(shape)
  })
  await expect(page.getByText('Pattern ready · true size known')).toBeVisible()

  await page
    .getByRole('navigation', { name: 'Steps' })
    .getByRole('button', { name: 'Cast', exact: true })
    .click()
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await page.getByRole('button', { name: 'This device is in my hand' }).click()
  await page.getByLabel('Pairing code from the rig').fill(generateCode())
  await page.getByRole('button', { name: 'Connect', exact: true }).click()

  await expect(page.getByRole('button', { name: 'They match — connect' })).toBeVisible()
  await page.getByRole('button', { name: 'They match — connect' }).click()
  await expect(page.locator('.pair-state.joined').first()).toContainText('Paired.')

  // The desktop joins the room; the handheld shows the approve prompt.
  room.send(
    JSON.stringify({
      type: 'hello',
      role: 'desktop',
      fingerprint: DESKTOP_FINGERPRINT,
      peer: 'desktop-peer'
    })
  )
  await expect(page.getByRole('button', { name: 'Approve desktop' })).toBeVisible()
  await shoot(page, 'handheld-approve')

  await page.getByRole('button', { name: 'Approve desktop' }).click()
  await expect(page.getByText('Desktop connected.')).toBeVisible()
  expect(
    sentToRoom.some(
      (message) =>
        message.type === 'signal' &&
        message.to === 'desktop-peer' &&
        message.payload?.kind === 'approve'
    )
  ).toBe(true)

  // A malformed handoff is rejected and says why; the current pattern is untouched.
  const sentBefore = await page.evaluate(() => (window as unknown as { __sent: string[] }).__sent.length)
  await page.evaluate(() => {
    const state = window as unknown as {
      __channels: Array<{ dispatch: (type: string, event?: unknown) => void; open: () => void }>
    }
    const channel = state.__channels[state.__channels.length - 1]
    channel?.open()
    channel?.dispatch('message', { data: 'not a handoff' })
  })
  await expect(page.getByRole('alert')).toContainText('not readable')
  await expect(page.getByRole('button', { name: 'Use desktop pattern' })).toHaveCount(0)
  const replies = await page.evaluate(() => (window as unknown as { __sent: string[] }).__sent)
  expect(replies.length).toBeGreaterThan(sentBefore)
  expect(JSON.parse(replies[replies.length - 1] ?? '{}')).toMatchObject({ type: 'reject' })

  // A valid handoff asks before replacing the loaded pattern; using it sends the ack.
  const handoff = encodePatternHandoff(samplePattern())
  await page.evaluate((text) => {
    const state = window as unknown as {
      __channels: Array<{ dispatch: (type: string, event?: unknown) => void }>
    }
    state.__channels[state.__channels.length - 1]?.dispatch('message', { data: text })
  }, handoff)
  await expect(page.getByRole('button', { name: 'Use desktop pattern' })).toBeVisible()
  await page.getByRole('button', { name: 'Use desktop pattern' }).click()
  await expect(page.getByRole('button', { name: 'Use desktop pattern' })).toHaveCount(0)
  const afterUse = await page.evaluate(() => (window as unknown as { __sent: string[] }).__sent)
  expect(JSON.parse(afterUse[afterUse.length - 1] ?? '{}')).toEqual({ type: 'ack' })
})
