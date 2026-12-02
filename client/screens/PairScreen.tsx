import { useCallback, useEffect, useRef, useState } from 'react'
import type { PairingTicket } from '../../shared/protocol'
import {
  TICKET_TTL_MS,
  buildPairLink,
  formatCode,
  generateCode,
  normaliseCode,
  sameFingerprint,
  shortFingerprint
} from '../../shared/ticket'
import { SIGNAL_URL } from '../config'
import { generateIdentity, type Identity } from '../identity'
import { connectRoom, type RoomSession } from '../room'
import { qrPath } from '../qr'

/**
 * Pairing: one device holds the camera, the other is in your hand.
 *
 * The rig mints a code and its DTLS fingerprint, and shows them as a QR (a link) and as twelve
 * characters. The handheld gets the fingerprint from the link and verifies the rig automatically;
 * if the code was typed by hand there is no room for 32 bytes, so it shows the rig's short
 * fingerprint and asks the person to match it against the rig's screen. Both are out-of-band
 * checks, which is what lets the signalling Worker stay untrusted — see `docs/pairing.md`.
 *
 * Media is not here yet: this establishes and authenticates the room, and `#7` carries the stream.
 */

type Mode = 'choose' | 'rig' | 'handheld'
type RigStatus = 'connecting' | 'waiting' | 'joined' | 'left' | 'expired' | 'failed'
type HandStatus = 'idle' | 'connecting' | 'confirm' | 'verified' | 'mismatch' | 'failed'

/** How long the handheld waits for the rig to say hello before it gives up. */
const NO_RIG_TIMEOUT_MS = 25_000

export function PairScreen({
  ticket,
  onTicketUsed
}: {
  readonly ticket: PairingTicket | null
  /** Called once the link has been acted on, so the app stops treating it as pending. */
  readonly onTicketUsed: () => void
}) {
  const [mode, setMode] = useState<Mode>(ticket ? 'handheld' : 'choose')
  const [rig, setRig] = useState<{ ticket: PairingTicket; link: string; expiresAt: number } | null>(
    null
  )
  const [rigStatus, setRigStatusState] = useState<RigStatus>('connecting')
  const [handStatus, setHandStatusState] = useState<HandStatus>(ticket ? 'connecting' : 'idle')
  const [expected, setExpected] = useState<string | null>(ticket?.fingerprint ?? null)
  const [peerFingerprint, setPeerFingerprint] = useState<string | null>(null)
  const [codeInput, setCodeInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [copied, setCopied] = useState(false)

  const identityRef = useRef<Identity | null>(null)
  const sessionRef = useRef<RoomSession | null>(null)
  const timeoutRef = useRef<number | undefined>(undefined)
  const autoStarted = useRef<string | null>(null)

  // Callbacks fire from socket events, so the current status has to be readable without re-binding.
  const rigStatusRef = useRef<RigStatus>('connecting')
  const handStatusRef = useRef<HandStatus>(ticket ? 'connecting' : 'idle')
  const updateRig = useCallback((status: RigStatus) => {
    rigStatusRef.current = status
    setRigStatusState(status)
  }, [])
  const updateHand = useCallback((status: HandStatus) => {
    handStatusRef.current = status
    setHandStatusState(status)
  }, [])

  const clearTimer = useCallback(() => {
    if (timeoutRef.current !== undefined) {
      window.clearTimeout(timeoutRef.current)
      timeoutRef.current = undefined
    }
  }, [])

  const closeSession = useCallback(() => {
    clearTimer()
    sessionRef.current?.close()
    sessionRef.current = null
  }, [clearTimer])

  const identity = useCallback(async (): Promise<Identity> => {
    if (identityRef.current) return identityRef.current
    const made = await generateIdentity()
    identityRef.current = made
    return made
  }, [])

  const startRig = useCallback(async () => {
    closeSession()
    setMode('rig')
    setError(null)
    setPeerFingerprint(null)
    setRig(null)
    updateRig('connecting')

    try {
      const id = await identity()
      const minted: PairingTicket = { code: generateCode(), fingerprint: id.fingerprint }
      const base = `${window.location.origin}${window.location.pathname}`
      const link = buildPairLink(base, minted)
      const expiresAt = Date.now() + TICKET_TTL_MS
      setRig({ ticket: minted, link, expiresAt })
      setNow(Date.now())

      sessionRef.current = await connectRoom({
        signalUrl: SIGNAL_URL,
        code: minted.code,
        role: 'rig',
        fingerprint: id.fingerprint,
        onPeer: (event) => {
          if (event === 'joined') updateRig('joined')
          if (event === 'left' && rigStatusRef.current === 'joined') updateRig('left')
        },
        onHello: (hello) => {
          if (hello.role === 'handheld') setPeerFingerprint(hello.fingerprint)
        },
        onClosed: (reason) => {
          const status = rigStatusRef.current
          if (status === 'connecting' || status === 'waiting') {
            setError(reason)
            updateRig('failed')
          }
        }
      })
      updateRig('waiting')
    } catch (cause) {
      setError(messageOf(cause))
      updateRig('failed')
    }
  }, [closeSession, identity, updateRig])

  const startHandheld = useCallback(
    async (rawCode: string, expectedFingerprint: string | null) => {
      const code = normaliseCode(rawCode)
      if (!code) {
        setError('A code is twelve characters, like 4F7-K2M-9XB-Q5R.')
        updateHand('failed')
        return
      }

      closeSession()
      setMode('handheld')
      setError(null)
      setPeerFingerprint(null)
      setExpected(expectedFingerprint)
      updateHand('connecting')

      try {
        const id = await identity()
        sessionRef.current = await connectRoom({
          signalUrl: SIGNAL_URL,
          code,
          role: 'handheld',
          fingerprint: id.fingerprint,
          onPeer: (event) => {
            if (event === 'left' && handStatusRef.current === 'verified') {
              setError('The rig left the room.')
              updateHand('failed')
            }
          },
          onHello: (hello) => {
            if (hello.role !== 'rig') {
              setError('That device says it is a handheld too, not the rig. Nothing was connected.')
              updateHand('failed')
              return
            }
            setPeerFingerprint(hello.fingerprint)
            if (expectedFingerprint && !sameFingerprint(hello.fingerprint, expectedFingerprint)) {
              closeSession()
              updateHand('mismatch')
              return
            }
            clearTimer()
            updateHand(expectedFingerprint ? 'verified' : 'confirm')
          },
          onClosed: (reason) => {
            const status = handStatusRef.current
            if (status === 'connecting' || status === 'confirm' || status === 'verified') {
              setError(reason)
              updateHand('failed')
            }
          }
        })

        timeoutRef.current = window.setTimeout(() => {
          if (handStatusRef.current !== 'connecting') return
          closeSession()
          setError('No rig answered. Check the code, and that the rig is still showing it.')
          updateHand('failed')
        }, NO_RIG_TIMEOUT_MS)
      } catch (cause) {
        setError(messageOf(cause))
        updateHand('failed')
      }
    },
    [clearTimer, closeSession, identity, updateHand]
  )

  // A link opened from a QR pairs straight away: the fingerprint travelled with it.
  useEffect(() => {
    if (!ticket || autoStarted.current === ticket.code) return
    autoStarted.current = ticket.code
    setCodeInput(ticket.code)
    onTicketUsed()
    void startHandheld(ticket.code, ticket.fingerprint)
  }, [ticket, onTicketUsed, startHandheld])

  useEffect(() => closeSession, [closeSession])

  // Tick the rig's countdown while a code is on screen.
  useEffect(() => {
    if (mode !== 'rig' || !rig) return
    const id = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(id)
  }, [mode, rig])

  const remaining = rig ? Math.max(0, rig.expiresAt - now) : 0

  // Let the rig stop offering a code the Worker will no longer accept.
  useEffect(() => {
    if (mode !== 'rig' || !rig || remaining > 0) return
    if (rigStatusRef.current !== 'waiting') return
    closeSession()
    updateRig('expired')
  }, [mode, rig, remaining, closeSession, updateRig])

  const back = useCallback(() => {
    closeSession()
    setMode('choose')
    setRig(null)
    setError(null)
    setPeerFingerprint(null)
    setExpected(null)
    updateRig('connecting')
    updateHand('connecting')
    // Drop a pairing link from the address bar so a refresh does not try it again.
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }, [closeSession, updateHand, updateRig])

  const copyLink = async (): Promise<void> => {
    if (!rig) return
    try {
      await navigator.clipboard.writeText(rig.link)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2_000)
    } catch {
      setError('Copying was blocked. Select the link below and copy it by hand.')
    }
  }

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

  const qr = rig ? qrPath(rig.link) : null

  return (
    <section className="pair">
      {mode === 'choose' && (
        <>
          <p className="pair-lead">
            Two devices: one holds the camera over the cloth, the other stays in your hand. Pick
            what this device is.
          </p>
          <div className="pair-choice">
            <button type="button" className="primary" onClick={() => void startRig()}>
              This device has the camera
            </button>
            <button type="button" className="secondary" onClick={() => setMode('handheld')}>
              This device is in my hand
            </button>
          </div>
        </>
      )}

      {mode === 'rig' && (
        <>
          {rig && (
            <div className="pair-ticket">
              {qr && (
                <div className="qr" aria-hidden="true">
                  <svg viewBox={`0 0 ${qr.size} ${qr.size}`} role="presentation">
                    <path d={qr.path} fill="#000000" />
                  </svg>
                </div>
              )}
              <p className="pair-code">
                <span className="pair-code-label">Code</span>
                <strong>{formatCode(rig.ticket.code)}</strong>
              </p>
              <p className="pair-fingerprint">
                Rig fingerprint <strong>{shortFingerprint(rig.ticket.fingerprint)}</strong>
              </p>
              <p className="pair-expiry">
                {rigStatus === 'waiting' || rigStatus === 'joined'
                  ? `Expires in ${formatRemaining(remaining)}`
                  : 'This code is no longer live.'}
              </p>
              <div className="pair-link">
                <input readOnly value={rig.link} onFocus={(event) => event.currentTarget.select()} />
                <button type="button" className="link" onClick={() => void copyLink()}>
                  {copied ? 'Copied' : 'Copy link'}
                </button>
              </div>
            </div>
          )}

          <p className={`pair-state ${rigStatus}`} role="status">
            {rigStatus === 'connecting' && 'Opening the room…'}
            {rigStatus === 'waiting' &&
              'Waiting for the handheld. Scan the code, or type it in on the other device.'}
            {rigStatus === 'joined' && 'A handheld joined.'}
            {rigStatus === 'left' && 'The handheld left. Start a new code to pair again.'}
            {rigStatus === 'expired' && 'That code has expired. Start a new one.'}
            {rigStatus === 'failed' && (error ?? 'Could not open the room.')}
          </p>

          <div className="pair-actions">
            <button type="button" className="primary" onClick={() => void startRig()}>
              New code
            </button>
            <button type="button" className="link" onClick={back}>
              Back
            </button>
          </div>

          <p className="note">
            The code is a one-time key to the room and expires ten minutes after the rig opens it.
            What proves the two devices are really each other is the fingerprint, which travels in
            the link and never to the server.
          </p>
        </>
      )}

      {mode === 'handheld' && (
        <>
          {(handStatus === 'idle' || handStatus === 'failed' || handStatus === 'mismatch') && (
            <form
              className="pair-form"
              onSubmit={(event) => {
                event.preventDefault()
                void startHandheld(codeInput, null)
              }}
            >
              <label htmlFor="pair-code">Pairing code from the rig</label>
              <input
                id="pair-code"
                value={codeInput}
                onChange={(event) => setCodeInput(event.target.value)}
                placeholder="4F7-K2M-9XB-Q5R"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
              />
              <button type="submit" className="primary">
                Connect
              </button>
            </form>
          )}

          {handStatus === 'confirm' && peerFingerprint && (
            <div className="pair-confirm">
              <p className="pair-lead">
                This device reached a rig. Compare these eight characters with the rig&rsquo;s
                screen — the code alone cannot carry the fingerprint, so your eyes have to.
              </p>
              <p className="pair-compare">
                <strong>{shortFingerprint(peerFingerprint) ?? 'unknown'}</strong>
              </p>
              <div className="pair-actions">
                <button type="button" className="primary" onClick={() => updateHand('verified')}>
                  It matches
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    closeSession()
                    setError('Stopped. If that was not the rig, do not scan or type that code again.')
                    updateHand('mismatch')
                  }}
                >
                  That is not the rig
                </button>
              </div>
            </div>
          )}

          {handStatus === 'verified' && peerFingerprint && (
            <p className="pair-fingerprint">
              Rig fingerprint <strong>{shortFingerprint(peerFingerprint) ?? 'unknown'}</strong>
            </p>
          )}

          <p className={`pair-state ${handStatus}`} role="status">
            {handStatus === 'idle' && 'Type the code the rig is showing.'}
            {handStatus === 'connecting' && 'Connecting to the rig…'}
            {handStatus === 'confirm' && 'Waiting for you to compare the fingerprints.'}
            {handStatus === 'verified' &&
              (expected
                ? 'Paired. The rig\u2019s fingerprint matches the one in the link.'
                : 'Paired. You confirmed the rig\u2019s fingerprint.')}
            {handStatus === 'mismatch' && (error ?? 'That is not the rig the link came from.')}
            {handStatus === 'failed' && (error ?? 'Could not reach the rig.')}
          </p>

          {handStatus === 'verified' && (
            <p className="note">
              The room is open and authenticated. The live view travels over WebRTC in the
              two-device rig step — this build pairs and verifies, it does not stream yet.
            </p>
          )}

          <div className="pair-actions">
            {handStatus !== 'verified' && handStatus !== 'confirm' && (
              <button type="button" className="link" onClick={back}>
                Back
              </button>
            )}
            {handStatus === 'verified' && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  closeSession()
                  setError(null)
                  updateHand('idle')
                  setExpected(null)
                  setCodeInput('')
                }}
              >
                Unpair
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : 'Something went wrong.'
}

function formatRemaining(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
