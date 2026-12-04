import { test } from 'node:test'
import assert from 'node:assert/strict'
import { probeSignalling, signallingVerdict } from '../client/signalling'

/**
 * The outage discriminator.
 *
 * A failed upgrade cannot say why it failed, so the only safe rule is: blame the code only when the
 * Worker answers healthy. Every other shape — including a healthy-looking body this build does not
 * understand — is an outage, because a wrong "your code expired" during an outage is the bug #68.
 */

const HEALTHY = { status: 200, body: { ok: true, relay: 'enabled' } }

test('a healthy Worker means the room itself refused the code', () => {
  assert.equal(signallingVerdict(HEALTHY), 'rejected')
})

test('no answer at all is an outage', () => {
  assert.equal(signallingVerdict({ status: null, body: null }), 'unavailable')
})

test("Cloudflare's 1027 quota page is an outage, not a bad code", () => {
  // The real page is HTML behind a 403; nothing here parses as the Worker's reply.
  assert.equal(signallingVerdict({ status: 403, body: null }), 'unavailable')
})

test('the kill switch is an outage even though the Worker answered', () => {
  assert.equal(signallingVerdict({ status: 503, body: null }), 'unavailable')
  assert.equal(
    signallingVerdict({ status: 200, body: { ok: true, relay: 'disabled' } }),
    'unavailable'
  )
})

test('a reply this build does not recognise is never read as a refusal', () => {
  assert.equal(signallingVerdict({ status: 200, body: null }), 'unavailable')
  assert.equal(signallingVerdict({ status: 200, body: 'ok' }), 'unavailable')
  assert.equal(signallingVerdict({ status: 200, body: { ok: false } }), 'unavailable')
  // A Worker older or newer than this client: do not guess on the person's behalf.
  assert.equal(signallingVerdict({ status: 200, body: { ok: true } }), 'unavailable')
  assert.equal(signallingVerdict({ status: 200, body: { ok: true, relay: 'paused' } }), 'unavailable')
})

test('the probe asks /health, uncached, at the configured Worker', async () => {
  const asked: Array<{ url: string; init: RequestInit | undefined }> = []
  const probe = await probeSignalling('https://signal.example/', async (input, init) => {
    asked.push({ url: String(input), init })
    return Response.json(HEALTHY.body)
  })

  assert.deepEqual(asked.map((call) => call.url), ['https://signal.example/health'])
  assert.equal(asked[0]?.init?.cache, 'no-store')
  assert.deepEqual(probe, { status: 200, body: HEALTHY.body })
})

test('a probe that cannot be made answers "no answer" instead of throwing', async () => {
  const refused = await probeSignalling('https://signal.example', () => {
    throw new TypeError('Failed to fetch')
  })
  assert.deepEqual(refused, { status: null, body: null })
})

test('a non-JSON answer keeps its status and loses the body', async () => {
  const probe = await probeSignalling(
    'https://signal.example',
    async () => new Response('<html>error 1027</html>', { status: 403 })
  )
  assert.deepEqual(probe, { status: 403, body: null })
})

test('an unset Worker URL is an outage with no request made', async () => {
  let asked = false
  const probe = await probeSignalling('', async () => {
    asked = true
    return Response.json(HEALTHY.body)
  })
  assert.equal(asked, false)
  assert.deepEqual(probe, { status: null, body: null })
})

test('the probe gives up rather than waiting forever', async () => {
  // The fetch is handed a signal that aborts on its own; a server that never answers must not
  // leave the person on a blank screen.
  const started = Date.now()
  const probe = await probeSignalling(
    'https://signal.example',
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      }),
    25
  )
  assert.deepEqual(probe, { status: null, body: null })
  assert.ok(Date.now() - started < 2_000)
})
