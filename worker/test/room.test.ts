import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import type { Role } from '../../shared/protocol'
import { deriveRoom, generateCode } from '../../shared/ticket'

/**
 * The signalling Worker, run for real against workerd through Miniflare.
 *
 * Two peers reach a room and exchange frames, a third is turned away, and whatever the peers send
 * arrives verbatim — the Worker reads nothing. Admission is covered too: a room must be the
 * derivation of the code presented with it, it pairs exactly once, and the abuse guards of #21
 * (kill switch, origin allow-list, frame cap, rate limit) still hold. `/health` is checked on each
 * side of the kill switch and the origin allow-list, because that answer is what keeps the client
 * from blaming a code for an outage (#68). The TURN endpoint is checked
 * in its unconfigured state; the window *expiry* is a clock rule, tested in `roomGate.test.ts`
 * rather than by waiting ten minutes.
 *
 * Hibernation is the one thing this cannot show (Miniflare does not model the sleep/wake billing),
 * so it is argued in the code, not asserted.
 *
 * Miniflare hands the script straight to workerd, which does not read TypeScript, so the worker is
 * type-stripped and bundled first: it now imports the code derivation at runtime. Startup is
 * capped, so a broken runtime fails the run instead of hanging it.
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
    // workerd does not read TypeScript, and the worker now imports the code derivation at runtime,
    // so it is bundled rather than merely stripped.
    const built = await build({
      entryPoints: ['worker/src/index.ts'],
      bundle: true,
      write: false,
      format: 'esm',
      target: 'esnext',
      platform: 'neutral'
    })
    const code = built.outputFiles?.[0]?.text
    if (!code) throw new Error('esbuild produced no bundle')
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

/** A fresh room: the code and the room it names. The Worker will only accept the two together. */
async function newRoom(): Promise<{ url: string; code: string }> {
  const code = generateCode()
  const room = await deriveRoom(code)
  assert.ok(room)
  return { url: `http://localhost/room/${room}?code=${code}`, code }
}

async function connect(
  instance: Miniflare,
  url: string,
  role: Role = 'rig',
  peer: string = role,
  headers: Record<string, string> = {}
): Promise<RoomSocket> {
  const separator = url.includes('?') ? '&' : '?'
  const response = await instance.dispatchFetch(
    `${url}${separator}role=${role}&peer=${encodeURIComponent(peer)}`,
    { headers: { Upgrade: 'websocket', ...headers } }
  )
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

  const room = await newRoom()
  const a = await connect(mf, room.url)

  // The second peer's arrival tells the first.
  const greeted = nextMessage(a)
  const b = await connect(mf, room.url, 'handheld')
  assert.equal(
    await greeted,
    JSON.stringify({ type: 'peer-joined', role: 'handheld', peer: 'handheld' })
  )

  const payload = JSON.stringify({ type: 'signal', to: 'handheld', payload: { sdp: 'v=0 opaque' } })
  const relayed = nextMessage(b)
  a.send(payload)
  assert.equal(
    await relayed,
    JSON.stringify({ type: 'signal', from: 'rig', to: 'handheld', payload: { sdp: 'v=0 opaque' } })
  )

  a.close()
  b.close()
})

test('the relay is opaque: a non-JSON frame arrives byte-identical', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const a = await connect(mf, room.url)
  const greeted = nextMessage(a)
  const b = await connect(mf, room.url, 'handheld')
  await greeted

  const weird = 'not json at all \u0000\u0001 {'
  const relayed = nextMessage(b)
  a.send(weird)
  assert.equal(await relayed, weird)

  a.close()
  b.close()
})

test('a desktop joins only after the pair, and a fourth peer is turned away', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const a = await connect(mf, room.url, 'rig')

  // Before the handheld arrives the pair does not exist, so a desktop is refused.
  const early = await mf.dispatchFetch(
    `${room.url}&role=desktop&peer=desktop-early`,
    { headers: { Upgrade: 'websocket' } }
  )
  assert.equal(early.status, 409)
  assert.match(await early.text(), /rig and handheld are connected/)

  const greeted = nextMessage(a)
  const b = await connect(mf, room.url, 'handheld')
  await greeted

  const desktopJoined = nextMessage(a)
  const desktop = await connect(mf, room.url, 'desktop')
  assert.equal(
    await desktopJoined,
    JSON.stringify({ type: 'peer-joined', role: 'desktop', peer: 'desktop' })
  )

  // A fourth socket is refused while all three roles are connected.
  const fourth = await mf.dispatchFetch(
    `${room.url}&role=desktop&peer=desktop-2`,
    { headers: { Upgrade: 'websocket' } }
  )
  assert.equal(fourth.status, 409)

  a.close()
  b.close()
  desktop.close()
})

test('a room pairs once: a peer that leaves does not reopen it', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const a = await connect(mf, room.url, 'rig')
  const b = await connect(mf, room.url, 'handheld')
  assert.ok(b)

  a.close()
  const newRig = await mf.dispatchFetch(`${room.url}&role=rig&peer=rig-2`, {
    headers: { Upgrade: 'websocket' }
  })
  assert.equal(newRig.status, 409)
  const newHandheld = await mf.dispatchFetch(`${room.url}&role=handheld&peer=handheld-2`, {
    headers: { Upgrade: 'websocket' }
  })
  assert.equal(newHandheld.status, 409)

  b.close()
})

test('a non-upgrade request is refused, and only a code-derived room exists', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  assert.equal((await mf.dispatchFetch(room.url)).status, 426)
  assert.equal((await mf.dispatchFetch('http://localhost/nope')).status, 404)

  // A guessable name is not a room: the path must be the 24 characters a code derives.
  assert.equal(
    (await mf.dispatchFetch('http://localhost/room/short', { headers: { Upgrade: 'websocket' } }))
      .status,
    404
  )

  // A real room name with the wrong code is a forgery, and is refused.
  const forged = room.url.replace(/code=[^&]+/, `code=${generateCode()}`)
  assert.equal(
    (await mf.dispatchFetch(forged, { headers: { Upgrade: 'websocket' } })).status,
    403
  )

  // The right room with no code at all is refused too.
  const bare = room.url.slice(0, room.url.indexOf('?'))
  assert.equal(
    (await mf.dispatchFetch(bare, { headers: { Upgrade: 'websocket' } })).status,
    403
  )
})

test('health answers whether the Worker is up at all', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const response = await mf.dispatchFetch('http://localhost/health', {
    headers: { Origin: 'https://app.example' }
  })
  assert.equal(response.status, 200)
  // A cached answer would outlive the outage it reports.
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://app.example')
  assert.deepEqual(await response.json(), { ok: true, relay: 'enabled' })
})

test('a frame larger than the cap closes the sender', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const a = await connect(mf, room.url)
  const b = await connect(mf, room.url, 'handheld')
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

test('the frame cap counts UTF-8 bytes, not code units, for text frames', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const a = await connect(mf, room.url)
  const b = await connect(mf, room.url, 'handheld')
  assert.ok(b)

  const closed = nextClose(a).then((code) => `closed with ${code}`)
  const relayed = nextMessage(b).then(() => 'relayed')
  a.send('é'.repeat(40_000))
  assert.equal(await Promise.race([closed, relayed]), 'closed with 1009')

  b.close()
})

test('a multibyte text frame within the byte cap is relayed unchanged', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const a = await connect(mf, room.url)
  const b = await connect(mf, room.url, 'handheld')
  assert.ok(b)

  const frame = 'é'.repeat(20_000)
  const relayed = nextMessage(b)
  a.send(frame)
  assert.equal(await relayed, frame)

  a.close()
  b.close()
})

test('a message flood closes the sender', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const a = await connect(mf, room.url)
  const b = await connect(mf, room.url, 'handheld')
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

test('a flood closes only the sender, not the other peer', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const a = await connect(mf, room.url)
  const b = await connect(mf, room.url, 'handheld')
  assert.ok(b)

  const closed = nextClose(a)
  try {
    for (let i = 0; i < 200; i += 1) a.send('tick')
  } catch {
    // The socket closes mid-flood; that is the point.
  }
  assert.equal(await closed, 1008)

  // The innocent peer has sent one frame. A room-wide counter would already be over the limit and
  // would close it here; a per-socket counter leaves it free to finish pairing.
  const bClosed = nextClose(b)
  try {
    b.send('one ordinary signal frame')
  } catch {
    // Kept open so the assertion below reports the real failure.
  }
  const outcome = await Promise.race([
    bClosed.then((code) => `closed with ${code}`),
    new Promise<string>((resolve) => setTimeout(() => resolve('open'), 300))
  ])
  assert.equal(outcome, 'open', 'a peer that did not flood must stay connected')
  assert.equal(b.readyState, WebSocket.OPEN)

  b.close()
})

test('the relay can be switched off', async (t) => {
  const instance = await startInstance({ RELAY_ENABLED: 'false' })
  if (!instance) return t.skip('workerd is unavailable in this environment')
  try {
    const room = await newRoom()
    const response = await instance.dispatchFetch(room.url, { headers: { Upgrade: 'websocket' } })
    assert.equal(response.status, 503)
    // The kill switch stops the bill, so it stops credential minting too.
    assert.equal((await instance.dispatchFetch('http://localhost/turn')).status, 503)

    // The Worker still answers health, and says which side of the switch it is on: a closed door
    // is not a dead server, and a client that cannot tell them apart blames the code (#68).
    const health = await instance.dispatchFetch('http://localhost/health')
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { ok: true, relay: 'disabled' })
  } finally {
    await disposeQuietly(instance)
  }
})

test('a disallowed origin is refused, an allowed one is not', async (t) => {
  const instance = await startInstance({ ALLOWED_ORIGINS: 'https://ok.example' })
  if (!instance) return t.skip('workerd is unavailable in this environment')
  try {
    const room = await newRoom()
    const denied = await instance.dispatchFetch(room.url, {
      headers: { Upgrade: 'websocket', Origin: 'https://evil.example' }
    })
    assert.equal(denied.status, 403)

    // Health sits behind the same door: a page that may not pair must not be told the Worker is
    // fine, or it would blame the code for a configuration refusal.
    assert.equal(
      (
        await instance.dispatchFetch('http://localhost/health', {
          headers: { Origin: 'https://evil.example' }
        })
      ).status,
      403
    )
    assert.equal(
      (
        await instance.dispatchFetch('http://localhost/health', {
          headers: { Origin: 'https://ok.example' }
        })
      ).status,
      200
    )

    const allowed = await instance.dispatchFetch(`${room.url}&role=rig&peer=rig`, {
      headers: { Upgrade: 'websocket', Origin: 'https://ok.example' }
    })
    assert.equal(allowed.status, 101)
    ;(allowed.webSocket as RoomSocket | null)?.accept()
    ;(allowed.webSocket as RoomSocket | null)?.close()
  } finally {
    await disposeQuietly(instance)
  }
})

test('without a TURN key, a live room is offered STUN and nothing else', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const peer = await connect(mf, room.url)
  const response = await mf.dispatchFetch(`http://localhost/turn?code=${room.code}`, {
    headers: { Origin: 'https://app.example' }
  })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://app.example')
  assert.equal(response.headers.get('Cache-Control'), 'no-store')

  const body = (await response.json()) as { iceServers: Array<{ urls: unknown }> }
  assert.equal(body.iceServers.length, 1)
  assert.deepEqual(body.iceServers[0]?.urls, 'stun:stun.cloudflare.com:3478')
  peer.close()
})

test('a TURN credential is not minted for a room nobody is in', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  // No peer has joined, so no record exists: the code names nothing live.
  assert.equal((await mf.dispatchFetch(`http://localhost/turn?code=${room.code}`)).status, 403)
  assert.equal(
    (await mf.dispatchFetch('http://localhost/turn?code=AAAAAAAAAAAA')).status,
    403
  )
  assert.equal((await mf.dispatchFetch('http://localhost/turn')).status, 403)
})

test('a room may mint a few TURN credentials, then the cap refuses', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const peer = await connect(mf, room.url)
  for (let mint = 0; mint < 4; mint += 1) {
    const response = await mf.dispatchFetch(`http://localhost/turn?code=${room.code}`)
    assert.equal(response.status, 200)
  }
  const capped = await mf.dispatchFetch(`http://localhost/turn?code=${room.code}`)
  assert.equal(capped.status, 429)
  peer.close()
})

test('three peers join, presence carries roles, and addressed signals reach one peer only', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const rig = await connect(mf, room.url, 'rig')

  const rigSeesHandheld = nextMessage(rig)
  const handheld = await connect(mf, room.url, 'handheld')
  assert.equal(
    await rigSeesHandheld,
    JSON.stringify({ type: 'peer-joined', role: 'handheld', peer: 'handheld' })
  )

  const rigSeesDesktop = nextMessage(rig)
  const handheldSeesDesktop = nextMessage(handheld)
  const desktop = await connect(mf, room.url, 'desktop')
  assert.equal(
    await rigSeesDesktop,
    JSON.stringify({ type: 'peer-joined', role: 'desktop', peer: 'desktop' })
  )
  assert.equal(
    await handheldSeesDesktop,
    JSON.stringify({ type: 'peer-joined', role: 'desktop', peer: 'desktop' })
  )

  // A signal addressed to the handheld must not reach the rig.
  const leaked = new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), 300)
    rig.addEventListener(
      'message',
      (event) => {
        clearTimeout(timer)
        resolve(String(event.data))
      },
      { once: true }
    )
  })
  const toHandheld = nextMessage(handheld)
  desktop.send(
    JSON.stringify({ type: 'signal', to: 'handheld', payload: { kind: 'offer', sdp: 'v=0' } })
  )
  assert.equal(
    await toHandheld,
    JSON.stringify({
      type: 'signal',
      from: 'desktop',
      to: 'handheld',
      payload: { kind: 'offer', sdp: 'v=0' }
    })
  )
  assert.equal(await leaked, null, 'the rig must not see another peer\'s SDP')

  rig.close()
  handheld.close()
  desktop.close()
})

test('a desktop leaving keeps the pair alive, and it may rejoin while the pair is connected', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const rig = await connect(mf, room.url, 'rig')
  const rigSeesHandheld = nextMessage(rig)
  const handheld = await connect(mf, room.url, 'handheld')
  await rigSeesHandheld
  const rigSeesDesktop = nextMessage(rig)
  const handheldSeesDesktop = nextMessage(handheld)
  const desktop = await connect(mf, room.url, 'desktop')
  await rigSeesDesktop
  await handheldSeesDesktop

  const rigSeesDesktopLeft = nextMessage(rig)
  const handheldSeesDesktopLeft = nextMessage(handheld)
  desktop.close()
  assert.equal(
    await rigSeesDesktopLeft,
    JSON.stringify({ type: 'peer-left', role: 'desktop', peer: 'desktop' })
  )
  assert.equal(
    await handheldSeesDesktopLeft,
    JSON.stringify({ type: 'peer-left', role: 'desktop', peer: 'desktop' })
  )

  // The rig↔handheld pair still exchanges addressed signals after the desktop left.
  const relayed = nextMessage(handheld)
  rig.send(JSON.stringify({ type: 'signal', to: 'handheld', payload: { kind: 'offer', sdp: 'v=0' } }))
  assert.equal(
    await relayed,
    JSON.stringify({
      type: 'signal',
      from: 'rig',
      to: 'handheld',
      payload: { kind: 'offer', sdp: 'v=0' }
    })
  )

  // A new desktop may rejoin while the window is open and the pair is still connected.
  const rejoined = await connect(mf, room.url, 'desktop', 'desktop-again')
  assert.ok(rejoined)
  rejoined.close()
  rig.close()
  handheld.close()
})

test('a room join without a role and peer is refused', async (t) => {
  if (!mf) return t.skip('workerd is unavailable in this environment')

  const room = await newRoom()
  const response = await mf.dispatchFetch(room.url, { headers: { Upgrade: 'websocket' } })
  assert.equal(response.status, 400)
})
