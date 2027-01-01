import { useSyncExternalStore } from 'react'
import type { PairingTicket, Role } from '../shared/protocol'
import {
  TICKET_TTL_MS,
  buildPairLink,
  generateCode,
  normaliseCode,
  sameFingerprint,
  sdpMatchesFingerprint
} from '../shared/ticket'
import { SIGNAL_URL } from './config'
import { generateIdentity, type Identity } from './identity'
import { probeSignalling, signallingVerdict } from './signalling'
import { connectRoom, type PeerNotice, type RoomSession } from './room'
import {
  createLink,
  fetchIceServers,
  readEnvelope,
  type PeerLink,
  type SignalEnvelope,
  type Transport
} from './rtc'
import { openCamera, type CameraHandle } from './camera'
import {
  decodePatternHandoff,
  encodeHandoffAck,
  encodeHandoffReject,
  encodePatternHandoff,
  readHandoffReply
} from './handoff'
import type { Pattern } from './pattern'

/**
 * The room session, kept above the tabs.
 *
 * Pairing is not a screen: once two devices are connected, the connection has to survive a tap on
 * the Cast tab, and the Cast tab has to be able to show the rig's stream. So the room, the peer
 * connections and both streams live in one module-level store, and the screens read it through
 * `useSession()`.
 *
 * This is the only stateful module in the client. It owns the socket, the media, the optional
 * desktop data channel and the deadlines; everything it computes with (rooms, fingerprints,
 * envelopes, transports, handoffs) is a pure function elsewhere and tested there.
 */

export type SessionStatus =
  | 'idle'
  | 'opening'
  | 'waiting'
  | 'confirm'
  | 'connecting'
  | 'live'
  | 'ended'
  | 'failed'

export type DesktopStatus = 'none' | 'pending' | 'approved' | 'connected' | 'disconnected'

export type HandoffStatus = 'idle' | 'sending' | 'acked' | 'rejected' | 'unavailable'

export interface SessionState {
  readonly role: Role | null
  readonly status: SessionStatus
  readonly ticket: PairingTicket | null
  readonly link: string | null
  readonly expiresAt: number | null
  readonly peerFingerprint: string | null
  /** This device's per-session fingerprint, shown beside a peer's for comparison. */
  readonly ownFingerprint: string | null
  readonly verification: 'auto' | 'manual' | null
  readonly local: MediaStream | null
  readonly remote: MediaStream | null
  readonly transport: Transport | null
  readonly error: string | null
  /**
   * Set when the failure was the signalling service, not the code. The screen offers the local
   * camera instead of a retry, and never asks the person to check a code that was never the problem.
   */
  readonly signalling: 'unavailable' | null
  /**
   * True when a live cast ended because the other device or its stream went away. Cast shows the
   * recovery card instead of the pairing form, keeping the pattern and calibration intact.
   */
  readonly connectionLost: boolean
  /** Handheld: the desktop's approval/connection state. Desktop: its own join/approval state. */
  readonly desktopStatus: DesktopStatus
  /** Handheld: the desktop fingerprint seen in its hello, for the Approve / Deny prompt. */
  readonly desktopFingerprint: string | null
  /** Handheld: a validated pattern received from the desktop, waiting for Use / Keep current. */
  readonly pendingHandoff: Pattern | null
  /** Desktop: how the one-shot handoff went. */
  readonly handoffStatus: HandoffStatus
  readonly handoffReason: string | null
}

const INITIAL: SessionState = {
  role: null,
  status: 'idle',
  ticket: null,
  link: null,
  expiresAt: null,
  peerFingerprint: null,
  ownFingerprint: null,
  verification: null,
  local: null,
  remote: null,
  transport: null,
  error: null,
  signalling: null,
  connectionLost: false,
  desktopStatus: 'none',
  desktopFingerprint: null,
  pendingHandoff: null,
  handoffStatus: 'idle',
  handoffReason: null
}

/** What an outage says: not the person's fault, and it names the way that still works. */
const SIGNALLING_UNAVAILABLE =
  'The pairing server is unavailable right now. You can still use this device alone.'

/**
 * Whether another pairing attempt could succeed: the signalling service is reachable and this
 * page has the secure context the camera and WebRTC need. A retry is dead on plain http.
 */
export function pairingRetryable(state: SessionState): boolean {
  if (state.signalling === 'unavailable') return false
  return typeof window === 'undefined' || window.isSecureContext !== false
}

let state: SessionState = INITIAL
const listeners = new Set<() => void>()

function set(patch: Partial<SessionState>): void {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getSession(): SessionState {
  return state
}

export function useSession(): SessionState {
  return useSyncExternalStore(subscribe, getSession, getSession)
}

// --- the runtime behind the state ---------------------------------------

/** How long a pair may take to produce a connected peer connection before giving up. */
const CONNECT_DEADLINE_MS = 25_000

let identity: Identity | null = null
let room: RoomSession | null = null
let link: PeerLink | null = null
let desktopLink: PeerLink | null = null
let desktopChannel: RTCDataChannel | null = null
let camera: CameraHandle | null = null
let expiryTimer: number | undefined
let deadlineTimer: number | undefined
let reconnectTimer: number | undefined

/**
 * Bumped by every teardown. A start or join captures it before its first await, so Stop or Back
 * while a camera, key or room is still opening cancels what was in flight instead of letting it
 * publish a hidden session and leave the camera or room socket running after the person left.
 */
let sessionRun = 0

/** The rig's offer, kept if it lands before the person has confirmed a typed code. */
let pendingOffer: string | null = null

/**
 * ICE from the rig can arrive before the peer connection exists — all of it while a person compares
 * the fingerprint on the typed-code path, or briefly while `answerOffer` gathers its identity and
 * TURN servers. Keep those candidates until the link is created; `rtc.ts` buffers them again until
 * the remote description lands. Session-scoped, so none survives into a new pairing.
 */
let earlyCandidates: RTCIceCandidateInit[] = []

/** The same for the desktop↔handheld data link, on either side. */
let desktopEarlyCandidates: RTCIceCandidateInit[] = []

/** What the SDP must be signed with: the ticket's fingerprint, or the one the person confirmed. */
let expected: string | null = null

/** Desktop: the handheld fingerprint its answer must be signed with. */
let expectedHandheld: string | null = null

/** Rig: handheld peer id. Handheld: rig peer id. */
let castPeer: string | null = null

/** Handheld: desktop peer id. Desktop: handheld peer id. */
let desktopPeer: string | null = null

/** Handheld: the desktop fingerprint the person approved, which the offer SDP must match. */
let approvedDesktopFingerprint: string | null = null

async function getIdentity(run: number = sessionRun): Promise<Identity | null> {
  if (run !== sessionRun) return null
  if (identity) return identity
  // Cleared by `teardown`, so every pairing gets its own key rather than reusing one across rooms.
  const generated = await generateIdentity()
  if (run !== sessionRun) return null
  identity ??= generated
  return identity
}

function baseUrl(): string {
  return `${window.location.origin}${window.location.pathname}`
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Something went wrong.'
}

function sendSignalTo(peer: string, payload: SignalEnvelope): void {
  room?.send({ type: 'signal', to: peer, payload })
}

function fail(
  message: string,
  signalling: 'unavailable' | null = null,
  connectionLost = false
): void {
  teardown()
  set({
    status: 'failed',
    error: message,
    remote: null,
    local: null,
    signalling,
    connectionLost,
    desktopStatus: 'none',
    desktopFingerprint: null,
    pendingHandoff: null,
    handoffStatus: 'idle',
    handoffReason: null
  })
}

/** A live cast dropped: record that it was live so Cast can show the recovery card. */
function failConnection(message: string): void {
  if (state.status !== 'live' && state.status !== 'connecting') return
  fail(message, null, state.status === 'live')
}

/** Still waiting for a handshake, so an outage is still the current story. */
function awaitingRoom(): boolean {
  return state.status === 'waiting' || state.status === 'opening' || state.status === 'connecting'
}

/**
 * The other device is gone. Once live, the cast ends and everything it was using is released: the
 * camera stops, the peer link and room close, and no stream is left behind. Before that the pairing
 * can no longer finish, so fail it instead of leaving the person on a Compare or Waiting screen for
 * a peer that has already left. Terminal and not-yet-in-a-room statuses are left alone.
 */
function peerLeft(liveMessage: string, pendingMessage: string): void {
  if (state.status === 'live') {
    teardown()
    set({
      status: 'ended',
      error: liveMessage,
      remote: null,
      local: null,
      connectionLost: true,
      desktopStatus: 'none',
      desktopFingerprint: null,
      pendingHandoff: null
    })
    return
  }
  if (state.status === 'waiting' || state.status === 'confirm' || state.status === 'connecting') {
    fail(`${pendingMessage} Pair again, or use this device alone.`)
  }
}

/**
 * The handshake never completed. Ask the Worker whether it is up before saying anything about the
 * code: a failed upgrade cannot distinguish an outage from a refusal, and the browser will not say.
 */
async function handleUnreachable(run: number = sessionRun): Promise<void> {
  if (run !== sessionRun || !awaitingRoom()) return
  const probe = await probeSignalling(SIGNAL_URL)
  // The person may have gone back to the single device while the probe was in the air.
  if (run !== sessionRun || !awaitingRoom()) return

  if (signallingVerdict(probe) === 'unavailable') {
    fail(SIGNALLING_UNAVAILABLE, 'unavailable')
    return
  }
  // The Worker is healthy, so the room itself turned the code away: expired, spent, or forged.
  fail('Could not reach the pairing room. The code may have expired, or already be in use.')
}

function clearTimers(): void {
  if (expiryTimer !== undefined) window.clearTimeout(expiryTimer)
  if (deadlineTimer !== undefined) window.clearTimeout(deadlineTimer)
  if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer)
  expiryTimer = undefined
  deadlineTimer = undefined
  reconnectTimer = undefined
}

function closeDesktopLink(): void {
  const channel = desktopChannel
  desktopChannel = null
  if (channel) {
    try {
      channel.close()
    } catch {
      // Already closed; nothing to release.
    }
  }
  desktopLink?.close()
  desktopLink = null
  desktopEarlyCandidates = []
  approvedDesktopFingerprint = null
}

/** Closes everything and returns to a blank session. Safe to call at any point. */
export function stop(): void {
  teardown()
  set({ ...INITIAL })
}

function teardown(): void {
  sessionRun += 1
  clearTimers()
  link?.close()
  link = null
  closeDesktopLink()
  room?.close()
  room = null
  camera?.stop()
  camera = null
  pendingOffer = null
  earlyCandidates = []
  expected = null
  expectedHandheld = null
  castPeer = null
  desktopPeer = null
  identity = null
}

function startDeadline(): void {
  if (deadlineTimer !== undefined) window.clearTimeout(deadlineTimer)
  deadlineTimer = window.setTimeout(() => {
    if (state.status !== 'connecting') return
    if (state.role === 'desktop') {
      fail('The desktop could not reach the handheld. Try joining the room again.')
      return
    }
    fail('The two devices could not reach each other. Use this device alone, or try pairing again.')
  }, CONNECT_DEADLINE_MS)
}

function armExpiry(): void {
  if (expiryTimer !== undefined) window.clearTimeout(expiryTimer)
  expiryTimer = window.setTimeout(() => {
    if (state.status !== 'waiting') return
    teardown()
    // The camera tracks are stopped above; clear the stream so Cast opens this device's own camera
    // instead of keeping the dead rig stream, as a failed pairing or a pre-live peer-left does.
    set({
      status: 'ended',
      error: 'That code expired. Start a new one.',
      local: null,
      remote: null,
      connectionLost: false
    })
  }, TICKET_TTL_MS)
}

/** Rig: open the camera, mint a ticket, and wait for a handheld. */
export async function startRig(): Promise<void> {
  stop()
  const run = sessionRun
  if (!SIGNAL_URL) {
    set({ status: 'failed', error: 'Pairing needs a signalling server. Set VITE_SIGNAL_URL.' })
    return
  }

  set({ role: 'rig', status: 'opening', error: null })
  try {
    const id = await getIdentity(run)
    if (!id || run !== sessionRun) return
    set({ ownFingerprint: id.fingerprint })
    // Camera first: a rig with no camera can never show the cloth, so fail before offering a code.
    const opened = await openCamera({ width: 1280, height: 720 })
    if (run !== sessionRun) {
      opened.stop()
      return
    }
    camera = opened
    set({ local: camera.stream })

    const ticket: PairingTicket = { code: generateCode(), fingerprint: id.fingerprint }
    set({
      ticket,
      link: buildPairLink(baseUrl(), ticket),
      expiresAt: Date.now() + TICKET_TTL_MS
    })

    const connected = await connectRoom({
      signalUrl: SIGNAL_URL,
      code: ticket.code,
      role: 'rig',
      fingerprint: id.fingerprint,
      onPeer: (event, notice) => {
        if (run !== sessionRun) return
        if (event === 'left' && notice.role !== 'desktop') {
          peerLeft('The handheld left.', 'The handheld left before the cast was ready.')
        }
      },
      onHello: (hello) => {
        if (run !== sessionRun) return
        if (hello.role !== 'handheld') return
        castPeer = hello.peer || null
        set({ peerFingerprint: hello.fingerprint })
        void offerToPeer()
      },
      onSignal: (payload, from) => {
        if (run === sessionRun) void handleSignal(payload, from)
      },
      onUnreachable: () => {
        if (run === sessionRun) void handleUnreachable(run)
      },
      onClosed: (reason) => {
        if (run !== sessionRun) return
        if (state.status === 'waiting' || state.status === 'connecting') fail(reason)
      }
    })
    if (run !== sessionRun) {
      connected.close()
      return
    }
    room = connected

    set({ status: 'waiting' })
    armExpiry()
  } catch (cause) {
    if (run !== sessionRun) return
    fail(messageOf(cause))
  }
}

async function offerToPeer(): Promise<void> {
  if (link || !camera) return
  const run = sessionRun
  try {
    const id = await getIdentity(run)
    if (!id) return
    const iceServers = await fetchIceServers(SIGNAL_URL, state.ticket?.code ?? '')
    if (run !== sessionRun || !camera) return
    link = createLink({
      role: 'rig',
      identity: id,
      iceServers,
      send: (payload) => sendSignalTo(castPeer ?? '', payload),
      onRemoteStream: () => undefined,
      onConnectionState: (connection) => {
        if (run === sessionRun) handleConnectionState(connection)
      },
      onTransport: (transport) => {
        if (run === sessionRun) set({ transport })
      }
    })
    releaseCandidates()
    set({ status: 'connecting' })
    startDeadline()
    await link.offer(camera.stream)
  } catch (cause) {
    if (run !== sessionRun) return
    fail(messageOf(cause))
  }
}

/** Handheld: join the room a code names, with or without a fingerprint from a link. */
export async function joinWithCode(code: string): Promise<void> {
  const cleaned = normaliseCode(code)
  if (!cleaned) {
    set({ role: 'handheld', status: 'failed', error: 'A code is twelve characters.' })
    return
  }
  await join({ code: cleaned, fingerprint: null })
}

/** Handheld: join from a link, which carries the rig's fingerprint and verifies it automatically. */
export async function joinWithTicket(ticket: PairingTicket): Promise<void> {
  await join({ code: ticket.code, fingerprint: ticket.fingerprint })
}

async function join(input: { code: string; fingerprint: string | null }): Promise<void> {
  stop()
  const run = sessionRun
  if (!SIGNAL_URL) {
    set({ status: 'failed', error: 'Pairing needs a signalling server. Set VITE_SIGNAL_URL.' })
    return
  }

  expected = input.fingerprint
  set({
    role: 'handheld',
    status: 'waiting',
    ticket: { code: input.code, fingerprint: input.fingerprint ?? '' },
    verification: input.fingerprint ? 'auto' : 'manual',
    error: null
  })

  try {
    const id = await getIdentity(run)
    if (!id || run !== sessionRun) return
    set({ ownFingerprint: id.fingerprint })
    const connected = await connectRoom({
      signalUrl: SIGNAL_URL,
      code: input.code,
      role: 'handheld',
      fingerprint: id.fingerprint,
      onPeer: (event, notice) => {
        if (run !== sessionRun) return
        if (event === 'left') {
          if (notice.role === 'desktop') {
            handleDesktopLeft()
            return
          }
          peerLeft(
            'The rig left. Pair again to reconnect.',
            'The rig left before the cast was ready.'
          )
        }
      },
      onHello: (hello) => {
        if (run === sessionRun) handleHello(hello)
      },
      onSignal: (payload, from) => {
        if (run === sessionRun) void handleSignal(payload, from)
      },
      onUnreachable: () => {
        if (run === sessionRun) void handleUnreachable(run)
      },
      onClosed: (reason) => {
        if (run !== sessionRun) return
        if (state.status === 'waiting' || state.status === 'confirm' || state.status === 'connecting') {
          fail(reason)
        }
      }
    })
    if (run !== sessionRun) {
      connected.close()
      return
    }
    room = connected
  } catch (cause) {
    if (run !== sessionRun) return
    fail(messageOf(cause))
  }
}

/** Handheld: the desktop dropped; keep the rig cast and pattern untouched. */
function handleDesktopLeft(): void {
  closeDesktopLink()
  desktopPeer = null
  set({ desktopStatus: 'disconnected', desktopFingerprint: null, pendingHandoff: null })
}

function handleHello(hello: { role: Role; fingerprint: string; peer: string }): void {
  if (state.role === 'desktop') {
    if (hello.role !== 'handheld') return
    desktopPeer = hello.peer || desktopPeer
    // A repeated hello (for example after a peer-joined notice) must not undo approval or a live
    // connection; only the first hello while waiting moves the desktop to the compare state.
    if (state.status === 'waiting') {
      set({ peerFingerprint: hello.fingerprint, desktopStatus: 'pending', status: 'confirm' })
    }
    return
  }
  if (state.role !== 'handheld') return

  if (hello.role === 'desktop') {
    if (
      desktopPeer &&
      desktopPeer === hello.peer &&
      (state.desktopStatus === 'pending' ||
        state.desktopStatus === 'approved' ||
        state.desktopStatus === 'connected')
    ) {
      return
    }
    desktopPeer = hello.peer || null
    set({ desktopFingerprint: hello.fingerprint, desktopStatus: 'pending', handoffReason: null })
    return
  }
  if (hello.role !== 'rig') {
    fail('That device says it is a handheld too, not the rig. Nothing was connected.')
    return
  }
  // A repeated rig hello after the cast is live or connecting must not reset the session.
  if (link || state.status === 'live') return
  castPeer = hello.peer || null
  set({ peerFingerprint: hello.fingerprint })

  if (!expected) {
    // A typed code cannot carry 32 bytes: the person decides, from the short fingerprint.
    set({ status: 'confirm' })
    return
  }
  if (!sameFingerprint(hello.fingerprint, expected)) {
    fail('That is not the rig the link came from. Nothing was connected.')
    return
  }
  // Verified. The offer may already be waiting.
  if (pendingOffer) void answerOffer(pendingOffer)
  else set({ status: 'connecting' })
}

/** Handheld: the person confirmed the rig's short fingerprint by eye. */
export function confirmPeer(): void {
  if (state.status !== 'confirm' || !state.peerFingerprint) return
  expected = state.peerFingerprint
  set({ verification: 'manual' })
  if (pendingOffer) void answerOffer(pendingOffer)
  else set({ status: 'connecting' })
}

/** Handheld: the person said that is not the rig. */
export function rejectPeer(): void {
  teardown()
  set({ status: 'failed', error: 'Stopped. If that was not the rig, do not use that code again.' })
}

/** Handheld: the person approved the desktop after comparing short fingerprints. */
export function approveDesktop(): void {
  if (
    state.role !== 'handheld' ||
    state.desktopStatus !== 'pending' ||
    !state.desktopFingerprint ||
    !desktopPeer
  ) {
    return
  }
  approvedDesktopFingerprint = state.desktopFingerprint
  sendSignalTo(desktopPeer, { kind: 'approve' })
  set({ desktopStatus: 'approved', handoffReason: null })
}

/** Handheld: the person denied the desktop. Nothing connects. */
export function denyDesktop(): void {
  if (state.role !== 'handheld' || !desktopPeer) return
  sendSignalTo(desktopPeer, { kind: 'deny' })
  closeDesktopLink()
  desktopPeer = null
  set({ desktopStatus: 'none', desktopFingerprint: null, pendingHandoff: null })
}

/** Handheld: take a validated desktop pattern for the app to adopt. */
export function takeDesktopPattern(): Pattern | null {
  const pattern = state.pendingHandoff
  if (!pattern) return null
  set({ pendingHandoff: null })
  return pattern
}

/** Handheld: keep the current pattern and drop the received one. */
export function dismissDesktopPattern(): void {
  if (!state.pendingHandoff) return
  set({ pendingHandoff: null })
}

/** Desktop: join a paired room with its code and wait for the handheld's approval. */
export async function joinDesktopWithCode(code: string): Promise<void> {
  const cleaned = normaliseCode(code)
  if (!cleaned) {
    set({ role: 'desktop', status: 'failed', error: 'A code is twelve characters.' })
    return
  }
  stop()
  const run = sessionRun
  if (!SIGNAL_URL) {
    set({ status: 'failed', error: 'Pairing needs a signalling server. Set VITE_SIGNAL_URL.' })
    return
  }

  set({
    role: 'desktop',
    status: 'waiting',
    ticket: { code: cleaned, fingerprint: '' },
    verification: 'manual',
    error: null
  })

  try {
    const id = await getIdentity(run)
    if (!id || run !== sessionRun) return
    set({ ownFingerprint: id.fingerprint })
    const connected = await connectRoom({
      signalUrl: SIGNAL_URL,
      code: cleaned,
      role: 'desktop',
      fingerprint: id.fingerprint,
      onPeer: (event, notice: PeerNotice) => {
        if (run !== sessionRun) return
        if (event === 'left' && notice.role !== 'desktop') endDesktopPair()
      },
      onHello: (hello) => {
        if (run === sessionRun) handleHello(hello)
      },
      onSignal: (payload, from) => {
        if (run === sessionRun) void handleSignal(payload, from)
      },
      onUnreachable: () => {
        if (run === sessionRun) void handleUnreachable(run)
      },
      onClosed: (reason) => {
        if (run !== sessionRun) return
        if (state.status === 'waiting' || state.status === 'confirm' || state.status === 'connecting') {
          fail(reason)
        }
      }
    })
    if (run !== sessionRun) {
      connected.close()
      return
    }
    room = connected
  } catch (cause) {
    if (run !== sessionRun) return
    fail(messageOf(cause))
  }
}

function endDesktopPair(): void {
  teardown()
  set({
    status: 'ended',
    error: 'The pair ended. The rig or handheld left.',
    desktopStatus: 'disconnected',
    pendingHandoff: null,
    handoffStatus: 'idle'
  })
}

/** Desktop: send the assembled pattern once over the approved data channel. */
export function sendDesktopPattern(pattern: Pattern): boolean {
  if (
    state.role !== 'desktop' ||
    state.status !== 'live' ||
    !desktopChannel ||
    desktopChannel.readyState !== 'open'
  ) {
    set({
      handoffStatus: 'unavailable',
      handoffReason:
        'Not connected to the handheld yet. Wait for the handheld to approve this desktop.'
    })
    return false
  }
  let text: string
  try {
    text = encodePatternHandoff(pattern)
  } catch (cause) {
    set({ handoffStatus: 'rejected', handoffReason: messageOf(cause) })
    return false
  }
  try {
    desktopChannel.send(text)
  } catch (cause) {
    set({ handoffStatus: 'rejected', handoffReason: messageOf(cause) })
    return false
  }
  set({ handoffStatus: 'sending', handoffReason: null })
  return true
}

/** Desktop: clear the sent/rejected banner before preparing another pattern. */
export function resetHandoff(): void {
  set({ handoffStatus: 'idle', handoffReason: null })
}

/**
 * A candidate the room delivered before there was a link to apply it to. Keeping it here, rather
 * than dropping it at the optional call site, is what lets a typed-code pairing connect after the
 * person confirms a fingerprint several seconds after the rig sent its ICE.
 */
function holdCandidate(payload: unknown): void {
  const envelope = readEnvelope(payload)
  if (!envelope || envelope.kind !== 'candidate' || !envelope.candidate) return
  if (link) void link.candidate(envelope.candidate)
  else earlyCandidates.push(envelope.candidate)
}

/** Hand the held candidates to the link the moment it exists; `rtc.ts` queues them until ready. */
function releaseCandidates(): void {
  for (const candidate of earlyCandidates.splice(0)) void link?.candidate(candidate)
}

function flushDesktopCandidates(): void {
  for (const candidate of desktopEarlyCandidates.splice(0)) void desktopLink?.candidate(candidate)
}

async function handleSignal(payload: unknown, from: string | null): Promise<void> {
  const envelope = readEnvelope(payload)
  if (!envelope) return

  if (state.role === 'handheld') {
    if (from && desktopPeer && from === desktopPeer) {
      await handleDesktopSignal(envelope, payload)
      return
    }
    if (from && castPeer && from !== castPeer) return
    switch (envelope.kind) {
      case 'offer':
        if (!expected) {
          // Parked until the person confirms; `confirmPeer` re-checks it against the same value.
          pendingOffer = envelope.sdp
          return
        }
        await answerOffer(envelope.sdp)
        return
      case 'candidate':
        holdCandidate(payload)
        return
      default:
        return
    }
  }

  if (state.role === 'rig') {
    if (from && castPeer && from !== castPeer) return
    switch (envelope.kind) {
      case 'answer':
        await link?.acceptAnswer(envelope.sdp)
        return
      case 'candidate':
        holdCandidate(payload)
        return
      default:
        return
    }
  }

  if (state.role === 'desktop') {
    if (from && desktopPeer && from !== desktopPeer) return
    await handleDesktopRoleSignal(envelope, payload)
  }
}

async function handleDesktopRoleSignal(
  envelope: SignalEnvelope,
  payload: unknown
): Promise<void> {
  switch (envelope.kind) {
    case 'approve':
      await startDesktopOffer()
      return
    case 'deny':
      teardown()
      set({
        status: 'failed',
        error: 'The handheld did not approve this desktop. Nothing was connected.',
        desktopStatus: 'none'
      })
      return
    case 'answer':
      if (!expectedHandheld || !sdpMatchesFingerprint(envelope.sdp, expectedHandheld)) {
        fail('The handheld\u2019s connection is signed with a different key. Nothing was connected.')
        return
      }
      await desktopLink?.acceptAnswer(envelope.sdp)
      return
    case 'candidate': {
      if (desktopLink) {
        await desktopLink.candidate(envelope.candidate)
      } else if (envelope.candidate) {
        desktopEarlyCandidates.push(envelope.candidate)
      }
      return
    }
    default:
      return
  }
}

async function handleDesktopSignal(envelope: SignalEnvelope, payload: unknown): Promise<void> {
  switch (envelope.kind) {
    case 'offer':
      await answerDesktopOffer(envelope.sdp)
      return
    case 'candidate':
      if (desktopLink) {
        await desktopLink.candidate(envelope.candidate)
      } else {
        const held = readEnvelope(payload)
        if (held?.kind === 'candidate' && held.candidate) desktopEarlyCandidates.push(held.candidate)
      }
      return
    default:
      return
  }
}

async function startDesktopOffer(): Promise<void> {
  if (desktopLink) return
  const run = sessionRun
  try {
    const id = await getIdentity(run)
    if (!id || run !== sessionRun) return
    if (!state.peerFingerprint) return
    expectedHandheld = state.peerFingerprint
    const iceServers = await fetchIceServers(SIGNAL_URL, state.ticket?.code ?? '')
    if (run !== sessionRun) return
    desktopLink = createLink({
      role: 'desktop',
      identity: id,
      iceServers,
      send: (signal) => sendSignalTo(desktopPeer ?? '', signal),
      onRemoteStream: () => undefined,
      onConnectionState: (connection) => {
        if (run === sessionRun) handleDesktopConnectionState(connection)
      },
      onTransport: () => undefined,
      onDataChannel: (channel) => {
        if (run === sessionRun) attachDesktopChannel(channel)
      }
    })
    flushDesktopCandidates()
    set({ desktopStatus: 'approved', status: 'connecting', error: null })
    startDeadline()
    await desktopLink.offer()
  } catch (cause) {
    if (run !== sessionRun) return
    fail(messageOf(cause))
  }
}

async function answerDesktopOffer(sdp: string): Promise<void> {
  if (!approvedDesktopFingerprint || !desktopPeer) return
  if (!sdpMatchesFingerprint(sdp, approvedDesktopFingerprint)) {
    // Refuse only this desktop link; the rig↔handheld cast keeps running.
    sendSignalTo(desktopPeer, { kind: 'deny' })
    closeDesktopLink()
    desktopPeer = null
    set({
      desktopStatus: 'disconnected',
      desktopFingerprint: null,
      handoffReason: 'The desktop\u2019s connection is signed with a different key. Nothing was connected.'
    })
    return
  }
  if (desktopLink) return
  const run = sessionRun
  try {
    const id = await getIdentity(run)
    if (!id || run !== sessionRun) return
    const iceServers = await fetchIceServers(SIGNAL_URL, state.ticket?.code ?? '')
    if (run !== sessionRun) return
    desktopLink = createLink({
      role: 'handheld',
      identity: id,
      iceServers,
      send: (signal) => sendSignalTo(desktopPeer ?? '', signal),
      onRemoteStream: () => undefined,
      onConnectionState: (connection) => {
        if (run === sessionRun) handleDesktopConnectionState(connection)
      },
      onTransport: () => undefined,
      onDataChannel: (channel) => {
        if (run === sessionRun) attachDesktopChannel(channel)
      }
    })
    flushDesktopCandidates()
    await desktopLink.answer(sdp)
  } catch (cause) {
    if (run !== sessionRun) return
    closeDesktopLink()
    desktopPeer = null
    set({ desktopStatus: 'disconnected', handoffReason: messageOf(cause) })
  }
}

function attachDesktopChannel(channel: RTCDataChannel): void {
  desktopChannel = channel
  channel.addEventListener('open', () => {
    if (desktopChannel !== channel) return
    if (state.role === 'desktop' && state.status === 'connecting') {
      clearTimers()
      set({ status: 'live', desktopStatus: 'connected', error: null })
    } else if (state.role === 'handheld') {
      set({ desktopStatus: 'connected' })
    }
  })
  channel.addEventListener('close', () => {
    if (desktopChannel !== channel) return
    if (state.role === 'handheld') {
      closeDesktopLink()
      desktopPeer = null
      set({ desktopStatus: 'disconnected', pendingHandoff: null })
    } else if (state.role === 'desktop' && state.status === 'live') {
      desktopChannel = null
      set({
        status: 'ended',
        error: 'The connection to the handheld closed.',
        desktopStatus: 'disconnected',
        handoffStatus: 'idle'
      })
    }
  })
  channel.addEventListener('message', (event) => {
    if (state.role === 'handheld') handleHandoffMessage(event.data)
    else if (state.role === 'desktop') handleHandoffReply(event.data)
  })
}

function sendHandoffReply(text: string): void {
  if (!desktopChannel || desktopChannel.readyState !== 'open') return
  try {
    desktopChannel.send(text)
  } catch {
    // The channel closed mid-reply; the handheld keeps its current pattern either way.
  }
}

function handleHandoffMessage(raw: unknown): void {
  if (state.role !== 'handheld') return
  const decoded = decodePatternHandoff(raw)
  if (!decoded.ok) {
    sendHandoffReply(encodeHandoffReject(decoded.reason))
    set({ handoffReason: decoded.reason })
    return
  }
  sendHandoffReply(encodeHandoffAck())
  set({ pendingHandoff: decoded.pattern, handoffReason: null })
}

function handleHandoffReply(raw: unknown): void {
  if (state.role !== 'desktop') return
  const reply = readHandoffReply(raw)
  if (!reply) return
  if (reply.type === 'ack') set({ handoffStatus: 'acked', handoffReason: null })
  else set({ handoffStatus: 'rejected', handoffReason: reply.reason })
}

function handleDesktopConnectionState(connection: RTCPeerConnectionState): void {
  if (state.role === 'desktop') {
    if (connection === 'connected') {
      if (desktopChannel?.readyState === 'open') {
        clearTimers()
        set({ status: 'live', desktopStatus: 'connected', error: null })
      }
      return
    }
    if (connection === 'failed' || connection === 'closed') {
      if (state.status === 'live' || state.status === 'connecting') {
        teardown()
        set({
          status: 'ended',
          error: 'The connection to the handheld dropped.',
          desktopStatus: 'disconnected',
          pendingHandoff: null,
          handoffStatus: 'idle'
        })
      }
    }
    return
  }
  if (state.role === 'handheld') {
    if (connection === 'connected') {
      set({ desktopStatus: 'connected' })
      return
    }
    if (connection === 'failed' || connection === 'closed') {
      if (desktopLink) {
        closeDesktopLink()
        desktopPeer = null
        set({ desktopStatus: 'disconnected', pendingHandoff: null })
      }
    }
  }
}

async function answerOffer(sdp: string): Promise<void> {
  if (!expected) return
  // The real check: the SDP must be signed with the key the ticket (or the person) vouched for.
  if (!sdpMatchesFingerprint(sdp, expected)) {
    fail('The rig\u2019s connection is signed with a different key. Nothing was connected.')
    return
  }
  if (link) return

  pendingOffer = null
  const run = sessionRun
  try {
    const id = await getIdentity(run)
    if (!id) return
    const iceServers = await fetchIceServers(SIGNAL_URL, state.ticket?.code ?? '')
    if (run !== sessionRun) return
    link = createLink({
      role: 'handheld',
      identity: id,
      iceServers,
      send: (payload) => sendSignalTo(castPeer ?? '', payload),
      onRemoteStream: (stream) => {
        if (run !== sessionRun) return
        set({ remote: stream })
        for (const track of stream.getTracks()) {
          track.addEventListener('ended', () => {
            if (run !== sessionRun) return
            failConnection('The rig\u2019s camera stopped. Pair again, or use this device alone.')
          })
        }
      },
      onConnectionState: (connection) => {
        if (run === sessionRun) handleConnectionState(connection)
      },
      onTransport: (transport) => {
        if (run === sessionRun) set({ transport })
      }
    })
    releaseCandidates()
    set({ status: 'connecting' })
    startDeadline()
    await link.answer(sdp)
  } catch (cause) {
    if (run !== sessionRun) return
    fail(messageOf(cause))
  }
}

function handleConnectionState(connection: RTCPeerConnectionState): void {
  if (connection === 'connected') {
    clearTimers()
    set({ status: 'live', error: null })
    return
  }
  // `disconnected` is often a blip that recovers; give it a few seconds before saying it is over,
  // but never leave the last frame on screen pretending to be live.
  if (connection === 'disconnected') {
    if (reconnectTimer === undefined) {
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined
        failConnection('The connection dropped. Pair again, or use this device alone.')
      }, 5_000)
    }
    return
  }
  if (connection === 'failed' || connection === 'closed') {
    failConnection('The connection dropped. Pair again, or use this device alone.')
  }
}
