import { useEffect, useRef, useState } from 'react'
import type { PairingTicket } from '../../shared/protocol'
import { formatCode, shortFingerprint } from '../../shared/ticket'
import { SIGNAL_URL } from '../config'
import { qrPath } from '../qr'
import { transportLabel } from '../rtc'
import {
  confirmPeer,
  joinWithCode,
  joinWithTicket,
  pairingRetryable,
  rejectPeer,
  startRig,
  useSession,
  type SessionState
} from '../session'

/**
 * Pairing: one device holds the camera, the other is in your hand.
 *
 * The screen is a view on `session.ts` — the room, the peer connection and both streams outlive a
 * tab switch, so nothing here owns them. What lives here is the short-lived UI state: the typed
 * code, the copy confirmation, and the countdown on the rig's ticket.
 *
 * See `docs/pairing.md` for what the code and the fingerprint each do, and `docs/rig.md` for what
 * travels once they are connected.
 */
export function PairScreen({
  ticket,
  onTicketUsed,
  handheldEntry,
  onCancelHandheld,
  onUseAlone,
  onBackToEntry
}: {
  readonly ticket: PairingTicket | null
  /** Called once a link has been acted on, so the app stops treating it as pending. */
  readonly onTicketUsed: () => void
  /** The source sheet chose "This device is in my hand"; show the code-entry form. */
  readonly handheldEntry: boolean
  /** Leave the code-entry form without starting a pairing (returns to the local cast). */
  readonly onCancelHandheld: () => void
  /** Stop the pairing cleanly and return to this device's own camera. */
  readonly onUseAlone: () => void
  /** Cancel a failed/unpaired handheld session and return to code entry. */
  readonly onBackToEntry: () => void
}) {
  const session = useSession()
  const [codeInput, setCodeInput] = useState('')
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const autoStarted = useRef<string | null>(null)

  // A link opened from a QR joins straight away: the fingerprint travelled with it.
  useEffect(() => {
    if (!ticket || autoStarted.current === ticket.code) return
    autoStarted.current = ticket.code
    onTicketUsed()
    setCodeInput(ticket.code)
    void joinWithTicket(ticket)
  }, [ticket, onTicketUsed])

  // Tick the rig's countdown while a code is on screen.
  useEffect(() => {
    if (session.role !== 'rig' || session.status !== 'waiting') return
    const id = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(id)
  }, [session.role, session.status])

  // A link pasted into an open tab changes only the fragment; the app reads it, and this screen
  // acts on it because `ticket` changed.

  if (!SIGNAL_URL) {
    return (
      <section className="pair">
        <p className="note">
          Pairing needs the signalling Worker. Build with <code>VITE_SIGNAL_URL</code> pointing at
          it — locally, <code>npm run worker:dev</code> listens on <code>http://localhost:8787</code>.
        </p>
      </section>
    )
  }

  const remaining = session.expiresAt ? Math.max(0, session.expiresAt - now) : 0

  return (
    <section className="pair">
      {session.role === null && handheldEntry && (
        <>
          <HandheldForm
            code={codeInput}
            onChange={setCodeInput}
            onSubmit={() => void joinWithCode(codeInput)}
          />
          <p className="pair-state idle" role="status">
            Type the code the rig is showing to connect.
          </p>
          <div className="pair-actions">
            <button type="button" className="secondary" onClick={onUseAlone}>
              Use this device alone
            </button>
            <button type="button" className="link" onClick={onCancelHandheld}>
              Back
            </button>
          </div>
        </>
      )}

      {session.role === null && !handheldEntry && (
        <>
          <p className={`pair-state ${statusClass(session)}`} role="status">
            {session.error ?? 'Joining the rig…'}
          </p>
          <div className="pair-actions">
            <button type="button" className="secondary" onClick={onUseAlone}>
              Use this device alone
            </button>
          </div>
        </>
      )}

      {session.role === 'rig' && (
        <RigPanel
          session={session}
          remaining={remaining}
          copied={copied}
          onUseAlone={onUseAlone}
          onCopy={async () => {
            if (!session.link) return
            try {
              await navigator.clipboard.writeText(session.link)
              setCopied(true)
              window.setTimeout(() => setCopied(false), 2_000)
            } catch {
              // The link is in a selectable field; copying by hand still works.
            }
          }}
        />
      )}

      {session.role === 'handheld' && (
        <HandheldPanel
          session={session}
          code={codeInput}
          onChange={setCodeInput}
          onUseAlone={onUseAlone}
          onBack={onBackToEntry}
        />
      )}
    </section>
  )
}

function RigPanel({
  session,
  remaining,
  copied,
  onCopy,
  onUseAlone
}: {
  readonly session: SessionState
  readonly remaining: number
  readonly copied: boolean
  readonly onCopy: () => void
  readonly onUseAlone: () => void
}) {
  const code = session.ticket?.code
  const fingerprint = session.ticket?.fingerprint
  const qr = session.link ? qrPath(session.link) : null
  const showTicket = session.status === 'opening' || session.status === 'waiting'
  // A new code would fail the same way: the Worker is unreachable or the context is insecure, so
  // offer the camera that still works instead of a dead retry.
  const retryable = pairingRetryable(session)

  return (
    <>
      {showTicket && qr && code && fingerprint && (
        <div className="pair-ticket">
          <div className="qr" aria-hidden="true">
            <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="presentation">
              <path d={qr.path} fill="#000000" />
            </svg>
          </div>
          <p className="pair-code">
            <span className="pair-code-label">Code</span>
            <strong>{formatCode(code)}</strong>
          </p>
          <p className="pair-fingerprint">
            Rig fingerprint <strong>{shortFingerprint(fingerprint)}</strong>
          </p>
          <p className="pair-expiry">
            {session.status === 'waiting' ? `Expires in ${formatRemaining(remaining)}` : 'One moment…'}
          </p>
          <div className="pair-link">
            <input readOnly value={session.link ?? ''} onFocus={(event) => event.currentTarget.select()} />
            <button type="button" className="link" onClick={onCopy}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        </div>
      )}

      <p className={`pair-state ${statusClass(session)}`} role="status">
        {rigMessage(session)}
      </p>

      {session.status === 'live' && (
        <p className="note">
          The camera is on and the picture is encrypted end to end between the two devices. Nothing
          is recorded, and nothing goes through the signalling server.
        </p>
      )}

      <div className="pair-actions">
        {retryable ? (
          <>
            <button type="button" className="primary" onClick={() => void startRig()}>
              New code
            </button>
            <button type="button" className="secondary" onClick={onUseAlone}>
              Use this device alone
            </button>
          </>
        ) : (
          <button type="button" className="primary" onClick={onUseAlone}>
            Use this device alone
          </button>
        )}
        <button type="button" className="link" onClick={onUseAlone}>
          Stop
        </button>
      </div>

      {showTicket && (
        <p className="note">
          The code is a one-time key to the room and expires ten minutes after the rig opens it.
          What proves the two devices are really each other is the fingerprint, which travels in the
          link and never to the server.
        </p>
      )}
    </>
  )
}

function HandheldPanel({
  session,
  code,
  onChange,
  onUseAlone,
  onBack
}: {
  readonly session: SessionState
  readonly code: string
  readonly onChange: (code: string) => void
  readonly onUseAlone: () => void
  readonly onBack: () => void
}) {
  const retryable = pairingRetryable(session)
  const failedOrEnded = session.status === 'failed' || session.status === 'ended'
  // A failed typed code is worth retrying; an outage or insecure context is not, so the form
  // stays away and the single-device fallback stays primary.
  const retry = failedOrEnded && retryable
  const canPairAgain = failedOrEnded && retryable

  return (
    <>
      {session.status === 'confirm' && session.peerFingerprint && (
        <div className="pair-confirm">
          <p className="pair-lead">
            This device reached a rig. Compare these eight characters with the rig&rsquo;s screen —
            the code alone cannot carry the fingerprint, so your eyes have to.
          </p>
          <p className="pair-compare">
            <strong>{shortFingerprint(session.peerFingerprint) ?? 'unknown'}</strong>
          </p>
          <div className="pair-actions">
            <button type="button" className="primary" onClick={confirmPeer}>
              It matches
            </button>
            <button type="button" className="secondary" onClick={rejectPeer}>
              That is not the rig
            </button>
          </div>
        </div>
      )}

      {(session.status === 'idle' || retry) && (
        <HandheldForm code={code} onChange={onChange} onSubmit={() => void joinWithCode(code)} />
      )}

      {session.status === 'live' && (
        <p className="pair-fingerprint">
          Rig fingerprint{' '}
          <strong>
            {session.peerFingerprint ? shortFingerprint(session.peerFingerprint) ?? 'unknown' : '—'}
          </strong>
        </p>
      )}

      <p className={`pair-state ${statusClass(session)}`} role="status">
        {handheldMessage(session)}
      </p>

      {session.status === 'live' && (
        <div className="pair-actions">
          <button type="button" className="secondary" onClick={onUseAlone}>
            Use this device alone
          </button>
          <button type="button" className="link" onClick={onUseAlone}>
            Unpair
          </button>
        </div>
      )}

      {failedOrEnded ? (
        <div className="pair-actions">
          {canPairAgain ? (
            <>
              <button type="button" className="primary" onClick={onBack}>
                Pair again
              </button>
              <button type="button" className="secondary" onClick={onUseAlone}>
                Use this device alone
              </button>
            </>
          ) : (
            <button type="button" className="primary" onClick={onUseAlone}>
              Use this device alone
            </button>
          )}
        </div>
      ) : (
        session.status !== 'live' && (
          <div className="pair-actions">
            <button type="button" className="secondary" onClick={onUseAlone}>
              Use this device alone
            </button>
            {session.status !== 'confirm' && (
              <button type="button" className="link" onClick={onBack}>
                Back
              </button>
            )}
          </div>
        )
      )}
    </>
  )
}

function HandheldForm({
  code,
  onChange,
  onSubmit
}: {
  readonly code: string
  readonly onChange: (code: string) => void
  readonly onSubmit: () => void
}) {
  return (
    <form
      className="pair-form"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <label htmlFor="pair-code">Pairing code from the rig</label>
      <input
        id="pair-code"
        value={code}
        onChange={(event) => onChange(event.target.value)}
        placeholder="4F7-K2M-9XB-Q5R"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        inputMode="text"
      />
      <button type="submit" className="primary">
        Connect
      </button>
    </form>
  )
}

function statusClass(session: SessionState): string {
  if (session.status === 'live') return 'joined'
  if (session.status === 'failed') return 'failed'
  if (session.status === 'ended') return 'left'
  return session.status
}

function rigMessage(session: SessionState): string {
  switch (session.status) {
    case 'opening':
      return 'Opening the camera and the room…'
    case 'waiting':
      return 'Waiting for the handheld. Scan the code, or type it in on the other device.'
    case 'connecting':
      return 'A handheld joined. Connecting…'
    case 'live':
      return 'Streaming to the handheld.'
    case 'ended':
      return session.error ?? 'The pairing ended.'
    case 'failed':
      return session.error ?? 'Could not open the room.'
    default:
      return 'One moment…'
  }
}

function handheldMessage(session: SessionState): string {
  switch (session.status) {
    case 'waiting':
      return 'Connecting to the rig…'
    case 'confirm':
      return 'Waiting for you to compare the fingerprints.'
    case 'connecting':
      return 'Connected to the rig. Bringing the camera through…'
    case 'live':
      return session.verification === 'auto'
        ? 'Paired. The rig’s fingerprint matches the one in the link.'
        : 'Paired. You confirmed the rig’s fingerprint.'
    case 'ended':
      return session.error ?? 'The connection to the rig ended.'
    case 'failed':
      return session.error ?? 'Could not reach the rig.'
    default:
      return 'Type the code the rig is showing to connect.'
  }
}

function formatRemaining(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
