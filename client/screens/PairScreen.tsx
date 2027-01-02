import { useEffect, useRef, useState } from 'react'
import type { PairingTicket } from '../../shared/protocol'
import { formatCode, shortFingerprint } from '../../shared/ticket'
import { SIGNAL_URL } from '../config'
import { qrPath } from '../qr'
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
  const [linkFallbackOpen, setLinkFallbackOpen] = useState(false)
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
          <PairTopBar title="Cast · Pairing" chip="HANDHELD" onBack={onCancelHandheld} />
          <HandheldHeading />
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
          </div>
        </>
      )}

      {session.role === null && !handheldEntry && (
        <>
          <PairTopBar title="Cast · Pairing" chip="HANDHELD" onBack={onBackToEntry} />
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
          linkFallbackOpen={linkFallbackOpen}
          onLinkFallbackChange={setLinkFallbackOpen}
          onUseAlone={onUseAlone}
          onCopy={async () => {
            if (!session.link) return
            try {
              await navigator.clipboard.writeText(session.link)
              setCopied(true)
              setLinkFallbackOpen(false)
              window.setTimeout(() => setCopied(false), 2_000)
            } catch {
              // The link is in a selectable field; open it so copying by hand still works.
              setLinkFallbackOpen(true)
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

export function PairTopBar({
  title,
  chip,
  onBack
}: {
  readonly title: string
  readonly chip: 'RIG' | 'HANDHELD'
  readonly onBack: () => void
}) {
  return (
    <div className="pair-topbar">
      <button type="button" className="pair-back" aria-label="Back" onClick={onBack}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M14.5 5.5 8 12l6.5 6.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <span className="pair-topbar-title">{title}</span>
      <span className="pair-chip">{chip}</span>
    </div>
  )
}

function HandheldHeading() {
  return (
    <>
      <h2 className="pair-title">Pair with the rig</h2>
      <p className="pair-lede">Type the code the rig is showing on its screen.</p>
    </>
  )
}

function RigPanel({
  session,
  remaining,
  copied,
  linkFallbackOpen,
  onLinkFallbackChange,
  onCopy,
  onUseAlone
}: {
  readonly session: SessionState
  readonly remaining: number
  readonly copied: boolean
  readonly linkFallbackOpen: boolean
  readonly onLinkFallbackChange: (open: boolean) => void
  readonly onCopy: () => void
  readonly onUseAlone: () => void
}) {
  const code = session.ticket?.code
  const fingerprint = session.ticket?.fingerprint
  const qr = session.link ? qrPath(session.link) : null
  const showTicket = session.status === 'opening' || session.status === 'waiting'
  const ticketVisible = showTicket && qr !== null && code !== undefined && fingerprint !== undefined
  // A new code would fail the same way: the Worker is unreachable or the context is insecure, so
  // offer the camera that still works instead of a dead retry.
  const retryable = pairingRetryable(session)
  const busy =
    session.status === 'opening' || session.status === 'waiting' || session.status === 'connecting'

  return (
    <>
      <PairTopBar title="Cast · Two devices" chip="RIG" onBack={onUseAlone} />

      {showTicket && (
        <>
          <h2 className="pair-title">Point the handheld at this code.</h2>
          <p className="pair-lede">
            It holds the camera. You keep the live view and tools in your hand.
          </p>
        </>
      )}

      {ticketVisible && qr && code && fingerprint && (
        <div className="pair-ticket">
          <div className="pair-qr-card">
            <div className="qr" aria-hidden="true">
              <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="presentation">
                <path d={qr.path} fill="#000000" />
              </svg>
            </div>
          </div>
          <p className="pair-code">
            <span className="pair-code-label">Or type this code</span>
            <strong>{formatCode(code)}</strong>
          </p>
          <div className="pair-meta">
            <span className="pair-expiry">
              {session.status === 'waiting'
                ? `Expires in ${formatRemaining(remaining)}`
                : 'One moment…'}
            </span>
            {retryable && (
              <button type="button" className="pair-new-code" onClick={() => void startRig()}>
                New code
              </button>
            )}
          </div>
          <p className="pair-fingerprint">
            Rig fingerprint <strong>{shortFingerprint(fingerprint)}</strong>
          </p>
          <button type="button" className={`pair-copy${copied ? ' copied' : ''}`} onClick={onCopy}>
            {copied ? 'Copied' : 'Copy link'}
          </button>
          {session.link && (
            <details
              className="pair-link-more"
              open={linkFallbackOpen}
              onToggle={(event) => onLinkFallbackChange(event.currentTarget.open)}
            >
              <summary>Or paste the link by hand</summary>
              <div className="pair-link">
                <input
                  readOnly
                  aria-label="Pairing link"
                  value={session.link}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </div>
            </details>
          )}
        </div>
      )}

      <p className={`pair-state ${statusClass(session)}`} role="status">
        {busy && <span className="pair-spinner" aria-hidden="true" />}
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
            {!ticketVisible && (
              <button type="button" className="primary" onClick={() => void startRig()}>
                New code
              </button>
            )}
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
      <button type="button" className="link pair-stop" onClick={onUseAlone}>
        Stop
      </button>

      {showTicket && (
        <p className="pair-note">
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
  const comparing = session.status === 'confirm' && Boolean(session.peerFingerprint)
  const busy = session.status === 'waiting' || session.status === 'connecting'

  return (
    <>
      <PairTopBar title="Cast · Pairing" chip="HANDHELD" onBack={onBack} />

      {comparing && session.peerFingerprint && (
        <>
          <h2 className="pair-title">Do these eight characters match?</h2>
          <p className="pair-lede">
            The code got you into the room. This check proves which device you’re talking to.
          </p>
          <div className="pair-card">
            <span className="pair-card-label">The rig’s screen should show</span>
            <p className="pair-compare">
              <strong>{groupFingerprint(session.peerFingerprint)}</strong>
            </p>
            <hr className="pair-card-rule" />
            <p className="pair-card-note">
              Eight characters are the rig’s fingerprint. They travel by eye — never through the
              server.
            </p>
            <span className="pair-tag">Typed code path</span>
          </div>
          <p className="pair-lock">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect
                x="5"
                y="10.5"
                width="14"
                height="9"
                rx="2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
            </svg>
            After this, video is encrypted between the two devices.
          </p>
          <p className={`pair-state ${statusClass(session)}`} role="status">
            {handheldMessage(session)}
          </p>
          <div className="pair-confirm-actions">
            <button type="button" className="primary" onClick={confirmPeer}>
              They match — connect
            </button>
            <button type="button" className="secondary" onClick={rejectPeer}>
              That is not the rig
            </button>
          </div>
          <p className="pair-reject-note">
            Rejecting closes the connection and returns to the code screen.
          </p>
          <div className="pair-actions pair-confirm-fallback">
            <button type="button" className="secondary" onClick={onUseAlone}>
              Use this device alone
            </button>
          </div>
        </>
      )}

      {!comparing && (
        <>
          {session.status === 'idle' && <HandheldHeading />}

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
            {busy && <span className="pair-spinner" aria-hidden="true" />}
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
              </div>
            )
          )}
        </>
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

/** The eight short-fingerprint characters in four pairs, as they are compared by eye. */
function groupFingerprint(input: string): string {
  const short = shortFingerprint(input)
  if (!short) return 'unknown'
  const chars = short.replace('-', '')
  return chars.match(/.{1,2}/g)?.join(' ') ?? short
}

function formatRemaining(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
