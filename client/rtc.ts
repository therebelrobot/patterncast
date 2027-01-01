import type { Role } from '../shared/protocol'
import type { Identity } from './identity'

/**
 * The peer connection: the part that actually carries the camera.
 *
 * The room socket is a black box that moves opaque `signal` frames between two devices
 * (`room.ts`); this module puts SDP and ICE candidates in them and owns the `RTCPeerConnection`.
 * It does not decide who is trustworthy — the caller checks the offer's fingerprint against the
 * ticket before this ever answers (`shared/ticket.ts`).
 *
 * The pure parts (the envelope, the ICE-server response, the transport label) are separate and
 * tested; the connection itself is exercised by hand in a browser, because a `RTCPeerConnection`
 * is not something Node can meaningfully run.
 */

/** What both sides exchange over `signal`. Anything else is ignored. */
export type SignalEnvelope =
  | { kind: 'offer'; sdp: string }
  | { kind: 'answer'; sdp: string }
  | { kind: 'candidate'; candidate: RTCIceCandidateInit | null }
  | { kind: 'approve' }
  | { kind: 'deny' }

/** Validates an untrusted `signal` payload. Anything malformed is dropped, never half-used. */
export function readEnvelope(payload: unknown): SignalEnvelope | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  if ((record.kind === 'offer' || record.kind === 'answer') && typeof record.sdp === 'string') {
    return { kind: record.kind, sdp: record.sdp }
  }
  if (record.kind === 'candidate') {
    const candidate = record.candidate
    if (candidate === null) return { kind: 'candidate', candidate: null }
    if (candidate && typeof candidate === 'object') {
      return { kind: 'candidate', candidate: candidate as RTCIceCandidateInit }
    }
  }
  if (record.kind === 'approve') return { kind: 'approve' }
  if (record.kind === 'deny') return { kind: 'deny' }
  return null
}

/** STUN alone is a working configuration: a direct or server-reflexive path is the normal case. */
export const STUN_ONLY: readonly RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }]

/** Reads the Worker's `/turn` response, ignoring anything that is not a usable server. */
export function iceServersFrom(body: unknown): RTCIceServer[] {
  const list =
    body && typeof body === 'object' && Array.isArray((body as { iceServers?: unknown }).iceServers)
      ? ((body as { iceServers: unknown[] }).iceServers)
      : []
  const servers: RTCIceServer[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const { urls, username, credential } = entry as Record<string, unknown>
    // A blank URL is not a server. Passing one to RTCPeerConnection throws and would fail the
    // pairing, so drop blank entries instead of letting a malformed reply break the fallback.
    const raw = typeof urls === 'string' ? [urls] : Array.isArray(urls) ? urls : []
    const cleaned = raw
      .filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
      .map((url) => url.trim())
    if (cleaned.length === 0) continue
    const usable = typeof urls === 'string' ? (cleaned[0] ?? '') : cleaned
    if (typeof username === 'string' && typeof credential === 'string') {
      servers.push({ urls: usable, username, credential })
    } else {
      servers.push({ urls: usable })
    }
  }
  return servers
}

/**
 * Fetches TURN credentials from the Worker, for the room this pairing's code names.
 *
 * A credential is minted for a live room, not for any caller: without the code the Worker refuses,
 * and the room caps how many it will mint. Any failure means STUN alone, never no connection.
 */
export async function fetchIceServers(
  signalUrl: string,
  code: string,
  fetchImpl: typeof fetch = fetch
): Promise<RTCIceServer[]> {
  if (!code) return [...STUN_ONLY]
  try {
    const response = await fetchImpl(
      `${signalUrl.replace(/\/+$/, '')}/turn?code=${encodeURIComponent(code)}`
    )
    if (!response.ok) return [...STUN_ONLY]
    const parsed = iceServersFrom(await response.json())
    // A reply with no usable server is the same as no TURN: keep the STUN path the fallback needs.
    return parsed.length > 0 ? parsed : [...STUN_ONLY]
  } catch {
    return [...STUN_ONLY]
  }
}

export type Transport = 'direct' | 'relay' | 'unknown'

interface StatLike {
  readonly type?: string
  readonly [key: string]: unknown
}

/**
 * Which path the media is taking, from `getStats()`.
 *
 * ICE nominates one candidate pair for the life of the connection: relayed if either end of that
 * pair is a TURN candidate, direct otherwise. Saying which one is in use is a statement of fact,
 * not a setting — "P2P for video, relay only when we must" is ICE's own behaviour.
 *
 * The `transport` stat's `selectedCandidatePairId` names that pair. It is the authoritative answer
 * where present: `nominated` is not set by every browser, and a report can hold more than one
 * succeeded pair (an ICE restart, for example), so the first succeeded pair is only a fallback.
 */
export function transportOf(stats: Iterable<[string, StatLike]>): Transport {
  const byId = new Map<string, StatLike>()
  for (const [id, stat] of stats) byId.set(id, stat)

  let chosen: StatLike | undefined
  for (const stat of byId.values()) {
    if (stat.type !== 'transport') continue
    const id = stat.selectedCandidatePairId
    if (typeof id === 'string' && byId.get(id)?.type === 'candidate-pair') {
      chosen = byId.get(id)
      break
    }
  }
  if (!chosen) {
    for (const [, stat] of byId) {
      if (stat.type !== 'candidate-pair') continue
      const succeeded = stat.state === 'succeeded'
      const nominated = stat.nominated === true
      if (nominated && succeeded) {
        chosen = stat
        break
      }
      if (succeeded && !chosen) chosen = stat
    }
  }
  if (!chosen) return 'unknown'

  const types = [chosen.localCandidateId, chosen.remoteCandidateId]
    .map((id) => (typeof id === 'string' ? byId.get(id)?.candidateType : undefined))
    .filter((type): type is string => typeof type === 'string')

  if (types.includes('relay')) return 'relay'
  if (types.some((type) => type === 'host' || type === 'srflx' || type === 'prflx')) return 'direct'
  return 'unknown'
}

/** What to call a transport in the UI. */
export function transportLabel(transport: Transport): string {
  if (transport === 'direct') return 'Direct connection'
  if (transport === 'relay') return 'Relayed through TURN'
  return 'Checking the path…'
}

export interface LinkHandlers {
  readonly onRemoteStream: (stream: MediaStream) => void
  readonly onConnectionState: (state: RTCPeerConnectionState) => void
  readonly onTransport: (transport: Transport) => void
  /** A data channel opened by either side (the desktop pattern handoff). */
  readonly onDataChannel?: (channel: RTCDataChannel) => void
}

export interface LinkOptions extends LinkHandlers {
  readonly role: Role
  readonly identity: Identity
  readonly iceServers: readonly RTCIceServer[]
  readonly send: (payload: SignalEnvelope) => void
}

export interface PeerLink {
  /** Rig: attach the camera and send an offer. Desktop: open the pattern data channel and offer. */
  offer(stream?: MediaStream): Promise<void>
  /** Handheld: set the (already verified) offer and send an answer. */
  answer(sdp: string): Promise<void>
  /** Handheld: accept the rig's answer. */
  acceptAnswer(sdp: string): Promise<void>
  /** Either side: a trickled candidate, buffered until the remote description exists. */
  candidate(init: RTCIceCandidateInit | null): Promise<void>
  close(): void
}

export function createLink(options: LinkOptions): PeerLink {
  const pc = new RTCPeerConnection({
    iceServers: [...options.iceServers],
    certificates: [options.identity.certificate]
  })

  let remoteReady = false
  const early: RTCIceCandidateInit[] = []
  let closed = false

  pc.addEventListener('icecandidate', (event) => {
    options.send({ kind: 'candidate', candidate: event.candidate ? event.candidate.toJSON() : null })
  })

  pc.addEventListener('track', (event) => {
    const stream = event.streams[0] ?? new MediaStream([event.track])
    options.onRemoteStream(stream)
  })

  pc.addEventListener('datachannel', (event) => {
    options.onDataChannel?.(event.channel)
  })

  pc.addEventListener('connectionstatechange', () => {
    options.onConnectionState(pc.connectionState)
    if (pc.connectionState === 'connected') void reportTransport()
  })

  async function reportTransport(): Promise<void> {
    // `connected` fires before the stats settle, and the nominated pair can take a moment to
    // appear. Poll briefly rather than leaving the UI guessing which path is in use.
    for (const delay of [0, 400, 1_200, 2_500]) {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      try {
        // `getStats()` is a promise; the cast to the iterable shape must not hide that.
        const report = await pc.getStats()
        const transport = transportOf(report as unknown as Iterable<[string, StatLike]>)
        options.onTransport(transport)
        if (transport !== 'unknown') return
      } catch {
        options.onTransport('unknown')
      }
    }
  }

  const flush = async (): Promise<void> => {
    remoteReady = true
    for (const candidate of early.splice(0)) {
      try {
        await pc.addIceCandidate(candidate)
      } catch {
        // A candidate that arrives too late is not a reason to tear the link down.
      }
    }
  }

  return {
    async offer(stream) {
      if (options.role === 'handheld') throw new Error('only the rig or desktop offers')
      if (options.role === 'rig' && stream) {
        for (const track of stream.getVideoTracks()) {
          // Thin pattern lines, not smooth motion: tell the encoder what to protect.
          track.contentHint = 'detail'
          const sender = pc.addTrack(track, stream)
          try {
            const parameters = sender.getParameters()
            parameters.encodings = parameters.encodings?.length
              ? parameters.encodings.map((encoding) => ({ ...encoding, maxBitrate: 2_500_000 }))
              : [{ maxBitrate: 2_500_000 }]
            await sender.setParameters(parameters)
          } catch {
            // Not every browser allows this; the default bitrate is still usable.
          }
        }
      }
      if (options.role === 'desktop') {
        // A browser without a usable data channel can still prepare, but cannot send.
        if (typeof pc.createDataChannel !== 'function') {
          throw new Error('This browser cannot open a data channel to send the pattern.')
        }
        const channel = pc.createDataChannel('pattern', { ordered: true })
        options.onDataChannel?.(channel)
      }
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      if (offer.sdp) options.send({ kind: 'offer', sdp: offer.sdp })
    },

    async answer(sdp) {
      await pc.setRemoteDescription({ type: 'offer', sdp })
      await flush()
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      if (answer.sdp) options.send({ kind: 'answer', sdp: answer.sdp })
    },

    async acceptAnswer(sdp) {
      await pc.setRemoteDescription({ type: 'answer', sdp })
      await flush()
    },

    async candidate(init) {
      if (!init) return
      if (!remoteReady) {
        early.push(init)
        return
      }
      try {
        await pc.addIceCandidate(init)
      } catch {
        // Same as above: a bad candidate is not fatal.
      }
    },

    close() {
      if (closed) return
      closed = true
      pc.close()
    }
  }
}
