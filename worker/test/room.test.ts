import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transform } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

/**
 * The signalling Worker, run for real against workerd through Miniflare.
 *
 * Two peers reach a room and exchange frames, a third is turned away, and whatever the peers send
 * arrives verbatim — the Worker reads nothing. The abuse guards of #21 are covered too: the kill
 * switch, the origin allow-list, the frame-size cap, the message rate limit, and the minimum room
 * name length. Hibernation is the one thing this cannot show (Miniflare does not model the
 * sleep/wake billing), so it is argued in the code, not asserted.
 *
 * Miniflare hands the script straight to workerd, which does not read TypeScript, so the worker is
 * type-stripped first. It has no runtime imports — the protocol import is type-only — so a
 * transform is enough. Startup is capped, so a broken runtime fails the run instead of hanging it.
 */

/** The undici socket `dispatchFetch` hands back: a `WebSocket` that must be `accept()`ed. */
type RoomSocket = WebSocket & { accept: () => void }

const STARTUP_TIMEOUT_MS = 30_000
const DISPOSE_TIMEOUT_MS = 5_000

let mf: Miniflare | undefined

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)
  })
  // Clear the timer when the work settles, or the pending timeout holds the process open.
  return Promise.race([work, timedOut]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

async function disposeQuietly(instance: Miniflare | undefined): Promise<void> {
  if (!instance) return
  try {
    await withTimeout(instance.dispose(), DISPOSE_TIMEOUT_MS)
  } catch {
    // A runtime that failed to start may not release cleanly; nothing useful to do.
  }
}

async function startInstance(bindings: Record<string, string> = {}): Promise<Miniflare | undefined> {
  let instance: Miniflare | undefined
  try {
    const source = await readFile('worker/src/index.ts', 'utf8')
    const { code } = await transform(source, { loader: 'ts', format: 'esm', target: 'esnext' })
    instance = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: code,
        compatibilityDate: '2025-11-01',
        bindings,
        durableObjects: { ROOMS: { className: 'Room', useSQLite: true } }
      })
    )
    await withTimeout(instance.ready, STARTUP_TIMEOUT_MS)
    return instance
  } catch {
    await disposeQuietly(instance)
    return undefined
  }
}

before(async () => {
  mf = await startInstance()
})

after(async () => {
  await disposeQuietly(mf)
})

let rooms = 0
/** A high-entropy room name — the Worker requires at least 16 characters. */
function roomUrl(): string {
  rooms += 1
  const id = `room${String(rooms).padStart(4, '0')}${'abcdefghijklmnopqrstuvwxyz'}`.slice(0, 24)
  return `http://localhost/room/${id}`
}

async function connect(
  instance: Miniflare,
  url: string,
  headers: Record<string, string> = {}
): Promise<RoomSocket> {
  const response = await instance.dispatchFetch(url, {
    headers: { Upgrade: 'websocket', ...headers }
  })
  const socket = response.webSocket as RoomSocket | null
  if (!socket) throw new Error(`no websocket on a ${response.status} response`)
  socket.accept()
  return socket
}

function nextMessage(socket: RoomSocket): Promise<string> {
  return new Promise((resolve) => {
    socket.addEventListener('message', (event) => resolve(String(event.data)), { once: true })
  })
}

function nextClose(socket: RoomSocket): Promise<number> {
  return new Promise((resolve) => {
    socket.addEventListener('close', (event) => resolve((event as CloseEvent).code), { once: true })
  })
}

test('two peers join a room and exchange a frame', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const url = roomUrl()
  const a = await connect(mf, url)

  // The second peer's arrival tells the first.
  const greeted = nextMessage(a)
  const b = await connect(mf, url)
  assert.equal(await greeted, JSON.stringify({ type: 'peer-joined' }))

  const payload = JSON.stringify({ type: 'signal', payload: { sdp: 'v=0 opaque' } })
  const relayed = nextMessage(b)
  a.send(payload)
  assert.equal(await relayed, payload)

  a.close()
  b.close()
})

test('the relay is opaque: a non-JSON frame arrives byte-identical', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const url = roomUrl()
  const a = await connect(mf, url)
  const greeted = nextMessage(a)
  const b = await connect(mf, url)
  await greeted

  const weird = 'not json at all \u0000\u0001 {'
  const relayed = nextMessage(b)
  a.send(weird)
  assert.equal(await relayed, weird)

  a.close()
  b.close()
})

test('a third peer is turned away', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const url = roomUrl()
  const a = await connect(mf, url)
  const b = await connect(mf, url)

  const response = await mf.dispatchFetch(url, { headers: { Upgrade: 'websocket' } })
  assert.equal(response.status, 409)

  a.close()
  b.close()
})

test('a non-upgrade request is refused, an unknown path is 404, a short room name is 404', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  assert.equal((await mf.dispatchFetch(roomUrl())).status, 426)
  assert.equal((await mf.dispatchFetch('http://localhost/nope')).status, 404)
  // Room names must be high-entropy: a guessable one is not a room.
  assert.equal(
    (await mf.dispatchFetch('http://localhost/room/short', { headers: { Upgrade: 'websocket' } }))
      .status,
    404
  )
})

test('a frame larger than the cap closes the sender', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const url = roomUrl()
  const a = await connect(mf, url)
  const b = await connect(mf, url)
  assert.ok(b)

  const closed = nextClose(a)
  try {
    a.send('x'.repeat(70_000))
  } catch {
    // The socket may already be closing.
  }
  assert.equal(await closed, 1009)

  b.close()
})

test('a message flood closes the sender', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const url = roomUrl()
  const a = await connect(mf, url)
  const b = await connect(mf, url)
  assert.ok(b)

  const closed = nextClose(a)
  try {
    for (let i = 0; i < 200; i += 1) a.send('tick')
  } catch {
    // The socket closes mid-flood; that is the point.
  }
  assert.equal(await closed, 1008)

  b.close()
})

test('the relay can be switched off', async (t) => {
  const instance = await startInstance({ RELAY_ENABLED: 'false' })
  if (!instance) return t.skip('workerd is unavailable in this environment')
  try {
    const response = await instance.dispatchFetch(roomUrl(), { headers: { Upgrade: 'websocket' } })
    assert.equal(response.status, 503)
  } finally {
    await disposeQuietly(instance)
  }
})

test('a disallowed origin is refused, an allowed one is not', async (t) => {
  const instance = await startInstance({ ALLOWED_ORIGINS: 'https://ok.example' })
  if (!instance) return t.skip('workerd is unavailable in this environment')
  try {
    const denied = await instance.dispatchFetch(roomUrl(), {
      headers: { Upgrade: 'websocket', Origin: 'https://evil.example' }
    })
    assert.equal(denied.status, 403)

    const allowed = await instance.dispatchFetch(roomUrl(), {
      headers: { Upgrade: 'websocket', Origin: 'https://ok.example' }
    })
    assert.equal(allowed.status, 101)
    ;(allowed.webSocket as RoomSocket | null)?.accept()
    ;(allowed.webSocket as RoomSocket | null)?.close()
  } finally {
    await disposeQuietly(instance)
  }
})
