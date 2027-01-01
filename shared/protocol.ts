/**
 * The vocabulary shared by the client and the signalling Worker.
 *
 * The Worker treats every frame as opaque: it forwards SDP and ICE candidates without reading
 * them. It reads only the top-level routing envelope it needs (`type` and `to`), and stamps the
 * sender's `from` peer id from the socket's own attachment. `peer-joined` / `peer-left` carry the
 * peer's role and peer id from that attachment, never from a frame.
 *
 * Authentication is not the Worker's job — it is the pairing ticket, checked out of band by the
 * two devices themselves.
 */

/** One message on the room WebSocket. The server only ever looks at `type` and `to`. */
export type SignalMessage =
  | { type: 'hello'; room: string; role: Role; fingerprint: string; peer?: string }
  | { type: 'peer-joined'; role?: Role; peer?: string }
  | { type: 'peer-left'; role?: Role; peer?: string }
  | { type: 'signal'; to: string; from?: string; payload: unknown }
  | { type: 'error'; reason: string }

/** Which end of the room a device is. Assignable, not fixed to a particular device. */
export type Role = 'rig' | 'handheld' | 'desktop'

/**
 * What a pairing link or QR carries. The code is the *capability* — holding it gets you into the
 * room, and the room is derived from it. The `fingerprint` is the *authentication*: the rig's
 * DTLS fingerprint, carried out of band so the handheld can verify it is really the rig.
 *
 * There is no room in the ticket: `deriveRoom(code)` is the room, on both sides (see
 * `shared/ticket.ts` and `docs/pairing.md`).
 */
export interface PairingTicket {
  code: string
  fingerprint: string
}

/** The ordered v1 steps, shown in the scaffold and mirrored by the plan and the issues. */
export interface V1Step {
  id: string
  title: string
  detail: string
}

export const V1_STEPS: readonly V1Step[] = [
  { id: 'ingest', title: 'Ingest', detail: 'Open a PDF, extract the vector outlines, render line-only.' },
  { id: 'calibrate', title: 'Calibrate', detail: 'Print a sheet with a fiducial, registration marks and a ruler strip.' },
  { id: 'cast', title: 'Cast', detail: 'The camera and a homography overlay the pattern on cloth at 1:1.' },
  { id: 'pair', title: 'Pair', detail: 'A rig and a handheld join a room via a QR/link carrying room + code + fingerprint.' },
  { id: 'stream', title: 'Stream', detail: 'WebRTC media, peer-to-peer where it can, relayed only when it must be.' }
]
