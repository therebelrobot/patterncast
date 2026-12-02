import { normaliseFingerprint } from '../shared/ticket'

/**
 * The rig's per-session identity: an ECDSA certificate and its SHA-256 fingerprint.
 *
 * The certificate is what DTLS will use for the media, so the fingerprint the ticket carries is the
 * one the handheld will actually be talking to — not a separate claim that happens to be nearby.
 * A new pairing means a new key (`docs/pairing.md`).
 */

export interface Identity {
  certificate: RTCCertificate
  /** Canonical uppercase colon-separated hex, as SDP writes it. */
  fingerprint: string
}

export async function generateIdentity(): Promise<Identity> {
  const certificate = await RTCPeerConnection.generateCertificate({
    name: 'ECDSA',
    namedCurve: 'P-256'
  } as EcKeyGenParams)

  const sha256 = certificate
    .getFingerprints()
    .find((entry) => entry.algorithm?.toLowerCase() === 'sha-256')
  const fingerprint = normaliseFingerprint(sha256?.value ?? '')
  if (!fingerprint) {
    throw new Error('This browser cannot generate a SHA-256 fingerprint for the pairing.')
  }
  return { certificate, fingerprint }
}
