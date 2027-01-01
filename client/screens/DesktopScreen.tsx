import { useEffect, useRef, useState, type FormEvent } from 'react'
import { formatCode, shortFingerprint } from '../../shared/ticket'
import { DEFAULT_UNITS } from '../units'
import type { Pattern } from '../pattern'
import {
  joinDesktopWithCode,
  resetHandoff,
  sendDesktopPattern,
  stop as stopSession,
  useSession
} from '../session'
import { IngestScreen, forgetOpened } from './IngestScreen'

/**
 * The third shared desktop (#62): join a paired room with its code, get approved by the handheld,
 * prepare a pattern with the existing ingest controls, and send it once.
 *
 * This is a separate `#/desktop` entry, not a fourth step in the phone flow and not a second cast
 * UI. It holds no overlay, no calibration and no camera, and the prepared pattern is cleared from
 * memory once the handheld acknowledges it.
 */
export function DesktopScreen() {
  const session = useSession()
  const [code, setCode] = useState('')
  const [pattern, setPattern] = useState<Pattern | null>(null)
  const [resetKey, setResetKey] = useState(0)
  const lastHandoff = useRef(session.handoffStatus)

  const clearPattern = (): void => {
    setPattern(null)
    forgetOpened()
    setResetKey((value) => value + 1)
  }

  // The handheld acknowledged the handoff: the desktop keeps nothing.
  useEffect(() => {
    if (session.handoffStatus === 'acked' && lastHandoff.current !== 'acked') clearPattern()
    lastHandoff.current = session.handoffStatus
  }, [session.handoffStatus])

  // A room or pair ending drops the prepared pattern with it.
  useEffect(() => {
    if (session.status === 'ended' || session.status === 'failed') clearPattern()
  }, [session.status])

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    void joinDesktopWithCode(code)
  }

  const leave = (): void => {
    stopSession()
    clearPattern()
  }

  const onPattern = (next: Pattern | null): void => {
    if (next && session.handoffStatus !== 'idle') resetHandoff()
    setPattern(next)
  }

  const live = session.role === 'desktop' && session.status === 'live'
  const connected = session.role === 'desktop' && session.status !== 'idle'
  const own = session.ownFingerprint ? shortFingerprint(session.ownFingerprint) : null
  const handheld = session.peerFingerprint ? shortFingerprint(session.peerFingerprint) : null

  return (
    <section className="pair desktop">
      {!connected && (
        <>
          <p className="pair-lead">
            Enter the 12-character code shown on the rig or handheld. This desktop joins the same
            room and the handheld approves it before anything is sent.
          </p>
          <form className="pair-form" onSubmit={submit}>
            <label htmlFor="desktop-code">Room code</label>
            <input
              id="desktop-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="4F7-K2M-9XB-Q5R"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              inputMode="text"
            />
            <button type="submit" className="primary">
              Join room
            </button>
          </form>
          {session.role === 'desktop' && session.status === 'failed' && session.error && (
            <p className="note error" role="alert">
              {session.error}
            </p>
          )}
        </>
      )}

      {connected && (
        <>
          <p className="pair-fingerprint">
            This desktop{' '}
            <strong>{own ?? '—'}</strong>
            {session.ticket?.code ? (
              <>
                {' '}
                · code <strong>{formatCode(session.ticket.code)}</strong>
              </>
            ) : null}
          </p>
          {handheld && (
            <p className="pair-fingerprint">
              Handheld <strong>{handheld}</strong>
            </p>
          )}

          {session.status === 'waiting' && (
            <p className="pair-state waiting" role="status">
              Joining the room…
            </p>
          )}
          {session.status === 'confirm' && (
            <>
              <p className="pair-state confirm" role="status">
                Compare these characters with the handheld and tap Approve desktop there.
              </p>
              <div className="pair-confirm">
                <p className="pair-lead">
                  Waiting for the handheld to approve this desktop. Nothing is sent before it does.
                </p>
                <p className="pair-compare">
                  <strong>{own ?? '—'}</strong>
                </p>
              </div>
            </>
          )}
          {session.status === 'connecting' && (
            <p className="pair-state connecting" role="status">
              Approved. Connecting to the handheld…
            </p>
          )}
          {session.status === 'ended' && (
            <p className="pair-state left" role="status">
              {session.error ?? 'The pair ended.'}
            </p>
          )}
          {session.status === 'failed' && (
            <p className="note error" role="alert">
              {session.error ?? 'Could not join the room.'}
            </p>
          )}

          {live && (
            <>
              <p className="pair-state joined" role="status">
                Desktop connected to the handheld.
              </p>
              <IngestScreen
                key={resetKey}
                pattern={pattern}
                unit={DEFAULT_UNITS}
                onPattern={onPattern}
                onContinue={() => {
                  if (pattern) sendDesktopPattern(pattern)
                }}
                continueLabel="Send to cast"
                continueHelper="Assembled on this desktop. Sending hands it to the handheld once."
                continueHint="The pattern is sent once over an encrypted data channel and cleared here after the handheld acknowledges it."
              />
              {session.handoffStatus === 'sending' && (
                <p className="note" role="status">
                  Sending to the handheld…
                </p>
              )}
              {session.handoffStatus === 'acked' && (
                <p className="note" role="status">
                  Sent. This desktop has cleared its copy.
                </p>
              )}
              {(session.handoffStatus === 'rejected' || session.handoffStatus === 'unavailable') &&
                session.handoffReason && (
                  <p className="note error" role="alert">
                    {session.handoffReason}
                  </p>
                )}
            </>
          )}

          <div className="pair-actions">
            <button type="button" className="link" onClick={leave}>
              Leave room
            </button>
          </div>
        </>
      )}
    </section>
  )
}
