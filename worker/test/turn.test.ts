import { test } from 'node:test'
import assert from 'node:assert/strict'
import { iceServers, turnRequest, turnTtl } from '../src/turn'

/**
 * TURN credential minting, without touching Cloudflare.
 *
 * The request is pure and the response is passed a fake `fetch`, so the shapes that matter — the
 * endpoint, the bearer header, the bounded TTL, and the fallback to STUN — are all checked here.
 * The live Worker's unconfigured path is covered in `room.test.ts`.
 */

const CONFIGURED = { TURN_KEY_ID: 'key-123', TURN_KEY_API_TOKEN: 'secret-456' }

/** Cloudflare's documented `generate-ice-servers` response shape. */
const MINTED = {
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] },
    {
      urls: ['turn:turn.cloudflare.com:3478?transport=udp'],
      username: 'user',
      credential: 'pass'
    }
  ]
}

function fakeFetch(
  response: Response | (() => Promise<never>)
): { fetch: typeof fetch; calls: Array<{ url: string; init: RequestInit | undefined }> } {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    if (typeof response === 'function') return response()
    return response
  }) as typeof fetch
  return { fetch: fetchImpl, calls }
}

test('with no key there is no request, and STUN is enough', async () => {
  assert.equal(turnRequest({}), null)
  assert.equal(turnRequest({ TURN_KEY_ID: 'key' }), null)
  assert.equal(turnRequest({ TURN_KEY_API_TOKEN: 'secret' }), null)
  assert.deepEqual(await iceServers({}), [{ urls: 'stun:stun.cloudflare.com:3478' }])
})

test('the request is the one Cloudflare documents, with the secret in the header', () => {
  const request = turnRequest(CONFIGURED)
  assert.ok(request)
  assert.equal(
    request.url,
    'https://rtc.live.cloudflare.com/v1/turn/keys/key-123/credentials/generate-ice-servers'
  )
  assert.equal(request.init.method, 'POST')
  assert.equal(
    (request.init.headers as Record<string, string>).Authorization,
    'Bearer secret-456'
  )
  assert.deepEqual(JSON.parse(String(request.init.body)), { ttl: 3600 })
})

test('the TTL is bounded, so a typo cannot mint a month-long credential', () => {
  assert.equal(turnTtl({}), 3600)
  assert.equal(turnTtl({ TURN_TTL_SECONDS: '120' }), 120)
  assert.equal(turnTtl({ TURN_TTL_SECONDS: '999999' }), 3600)
  assert.equal(turnTtl({ TURN_TTL_SECONDS: 'nonsense' }), 3600)
  assert.equal(turnTtl({ TURN_TTL_SECONDS: '-5' }), 3600)
})

test('minted credentials are passed through as Cloudflare returned them', async () => {
  const { fetch, calls } = fakeFetch(Response.json(MINTED, { status: 201 }))
  const servers = await iceServers(CONFIGURED, fetch)

  assert.equal(calls.length, 1)
  assert.deepEqual(servers, [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] },
    {
      urls: ['turn:turn.cloudflare.com:3478?transport=udp'],
      username: 'user',
      credential: 'pass'
    }
  ])
})

test('a TURN failure never stops a pairing: it falls back to STUN', async () => {
  const rejected = fakeFetch(Response.json({ error: 'nope' }, { status: 401 }))
  assert.deepEqual(await iceServers(CONFIGURED, rejected.fetch), [
    { urls: 'stun:stun.cloudflare.com:3478' }
  ])

  const broken = fakeFetch(async () => {
    throw new Error('network down')
  })
  assert.deepEqual(await iceServers(CONFIGURED, broken.fetch), [
    { urls: 'stun:stun.cloudflare.com:3478' }
  ])
})

test('a response with no usable servers is treated as no TURN', async () => {
  const empty = fakeFetch(Response.json({ iceServers: [] }))
  assert.deepEqual(await iceServers(CONFIGURED, empty.fetch), [
    { urls: 'stun:stun.cloudflare.com:3478' }
  ])

  const junk = fakeFetch(Response.json({ iceServers: [{ urls: 42 }] }))
  assert.deepEqual(await iceServers(CONFIGURED, junk.fetch), [
    { urls: 'stun:stun.cloudflare.com:3478' }
  ])
})

test('the older single-object shape is accepted too', async () => {
  const { fetch } = fakeFetch(
    Response.json({ iceServers: { urls: ['turn:x:3478'], username: 'u', credential: 'c' } })
  )
  assert.deepEqual(await iceServers(CONFIGURED, fetch), [
    { urls: ['turn:x:3478'], username: 'u', credential: 'c' }
  ])
})
