import type { PairingTicket } from './protocol'

/**
 * The pairing ticket: a short code, the rig's DTLS fingerprint, and nothing else.
 *
 * There is no room in the ticket because the room is *derived* from the code — see
 * `docs/pairing.md`. That is what lets a person type the code by hand and land in the same room a
 * QR would have taken them to, without a code-to-room table anywhere.
 *
 * Everything here is a pure function of its input (the only impurity is the random source), so the
 * lifetime and validation rules can be tested without a browser, a Worker, or a clock.
 */

/** Crockford base32: no `I`, `L`, `O` or `U`, so a code read aloud or typed cannot be ambiguous. */
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** 12 characters × 5 bits = 60 bits of code. */
export const CODE_LENGTH = 12

/** How long a room accepts joins, measured from the rig's first join by the Worker. */
export const TICKET_TTL_MS = 10 * 60 * 1000

/** The room name is the first 120 bits of the code's hash: 24 base32 characters. */
const ROOM_BYTES = 15

/** Domain separation, so this hash can never be confused with another use of SHA-256. */
const ROOM_SALT = 'patterncast/room/v1\u0000'

/** A SHA-256 fingerprint as SDP writes it: 32 colon-separated hex pairs. */
const FINGERPRINT = /^(?:sha-256[\s:]+)?([0-9a-f]{2}(?::[0-9a-f]{2}){31})$/i

/** Returns a fresh 12-character code. */
export function generateCode(random: Crypto = crypto): string {
  // Rejection sampling keeps every symbol equally likely for any alphabet size. With 32 symbols
  // and 256 byte values this never rejects, but the loop is correct if the alphabet changes.
  const limit = 256 - (256 % CODE_ALPHABET.length)
  let code = ''
  while (code.length < CODE_LENGTH) {
    const bytes = random.getRandomValues(new Uint8Array(CODE_LENGTH * 2))
    for (const byte of bytes) {
      if (byte >= limit) continue
      code += CODE_ALPHABET[byte % CODE_ALPHABET.length]
      if (code.length === CODE_LENGTH) break
    }
  }
  return code
}

/**
 * Cleans a typed code: case, spaces and hyphens are ignored, and the substitutions Crockford
 * defines are applied (`I`/`L` → `1`, `O` → `0`, `U` → `V`). Returns `null` if what is left is not
 * a code.
 */
export function normaliseCode(input: string): string | null {
  const cleaned = input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/U/g, 'V')
  if (cleaned.length !== CODE_LENGTH) return null
  for (const character of cleaned) {
    if (!CODE_ALPHABET.includes(character)) return null
  }
  return cleaned
}

/** Groups a code for reading aloud: `4F7-K2M-9XB-Q5R`. Leaves anything else alone. */
export function formatCode(code: string): string {
  if (code.length !== CODE_LENGTH) return code
  return `${code.slice(0, 3)}-${code.slice(3, 6)}-${code.slice(6, 9)}-${code.slice(9)}`
}

/**
 * The room a code names. Deterministic, so both devices agree without asking the server, and the
 * Worker can recompute it to refuse a room path that is not a code's.
 */
export async function deriveRoom(input: string): Promise<string | null> {
  const code = normaliseCode(input)
  if (!code) return null
  const digest = await sha256(ROOM_SALT + code)
  return base32(digest.subarray(0, ROOM_BYTES))
}

/**
 * Canonicalises a fingerprint to uppercase colon-separated hex, with the algorithm prefix dropped.
 * Only SHA-256 is accepted: the ticket carries one algorithm, so there is nothing to pick between.
 */
export function normaliseFingerprint(input: string): string | null {
  const match = FINGERPRINT.exec(input.trim())
  return match?.[1] ? match[1].toUpperCase() : null
}

/** Whether two fingerprints are the same, regardless of case or the `sha-256` prefix. */
export function sameFingerprint(a: string, b: string): boolean {
  const left = normaliseFingerprint(a)
  const right = normaliseFingerprint(b)
  return left !== null && left === right
}

/**
 * Eight characters a person can compare by eye — the first 40 bits of the fingerprint. Used only on
 * the manual-code path, where the full fingerprint cannot travel with the code.
 */
export function shortFingerprint(input: string): string | null {
  const fingerprint = normaliseFingerprint(input)
  if (!fingerprint) return null
  const bytes = new Uint8Array(32)
  fingerprint.split(':').forEach((pair, index) => {
    bytes[index] = Number.parseInt(pair, 16)
  })
  const short = base32(bytes.subarray(0, 5)).toUpperCase()
  return `${short.slice(0, 4)}-${short.slice(4, 8)}`
}

function fingerprintLines(sdp: string): string[] {
  return sdp
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^a=fingerprint:/i.test(line))
}

function fingerprintKey(line: string): string | null {
  const match = /^a=fingerprint:\s*\S+\s+(\S+)\s*$/i.exec(line)
  return match?.[1] ? normaliseFingerprint(match[1]) : null
}

/** Every fingerprint the SDP asserts, normalised, whatever algorithm names it. */
export function fingerprintsInSdp(sdp: string): string[] {
  return fingerprintLines(sdp)
    .map(fingerprintKey)
    .filter((value): value is string => value !== null)
}

/**
 * Whether the SDP is signed with the ticket's key.
 *
 * Every `a=fingerprint` line must match, and there must be at least one: an SDP with none is not
 * evidence of anything, and a peer that smuggles a second key into a later m-line is refused. A line
 * whose key is unusable is an assertion too, so it fails rather than disappearing from the list.
 */
export function sdpMatchesFingerprint(sdp: string, expected: string): boolean {
  const wanted = normaliseFingerprint(expected)
  if (!wanted) return false
  const lines = fingerprintLines(sdp)
  return lines.length > 0 && lines.every((line) => fingerprintKey(line) === wanted)
}

/** The link the QR carries. The ticket rides in the fragment, which no server ever receives. */
export function buildPairLink(base: string, ticket: PairingTicket): string {
  const url = new URL(base)
  url.hash = `/pair?code=${encodeURIComponent(ticket.code)}&fp=${encodeURIComponent(ticket.fingerprint)}`
  return url.toString()
}

/** Reads a ticket out of a `#/pair?...` link, or `null` if this is not a pairing link. */
export function parsePairLink(href: string): PairingTicket | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  const hash = url.hash.replace(/^#/, '')
  if (!hash.startsWith('/pair')) return null
  const query = hash.indexOf('?')
  if (query === -1) return null
  const params = new URLSearchParams(hash.slice(query + 1))
  const code = normaliseCode(params.get('code') ?? '')
  const fingerprint = normaliseFingerprint(params.get('fp') ?? '')
  if (!code || !fingerprint) return null
  return { code, fingerprint }
}

async function sha256(text: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return new Uint8Array(digest)
}

/** Big-endian base32, lowercased for a URL-safe room name. */
function base32(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += CODE_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += CODE_ALPHABET[(value << (5 - bits)) & 31]
  return out.toLowerCase()
}
