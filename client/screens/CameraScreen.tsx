import { useEffect, useState, type ReactNode } from 'react'
import type { PairingTicket } from '../../shared/protocol'
import { shortFingerprint } from '../../shared/ticket'
import { CastStage } from '../components/CastStage'
import { SourceSheet } from '../components/SourceSheet'
import { listCameras, openCamera, type CameraDevice, type CameraHandle } from '../camera'
import { useImmersive } from '../immersive'
import {
  approveDesktop,
  denyDesktop,
  dismissDesktopPattern,
  startRig,
  stop as stopSession,
  takeDesktopPattern,
  useSession,
  type SessionState
} from '../session'
import { transportLabel } from '../rtc'
import type { Pattern } from '../pattern'
import type { UnitSystem } from '../units'
import { PRINTED_CALIBRATION, type Calibration } from '../calibration'
import { PairScreen } from './PairScreen'

/**
 * The Cast step.
 *
 * One screen, two sources. On its own, this device's camera is the picture. In a pair, the
 * handheld shows the rig's stream instead — the same stage, the same detector, the same overlay,
 * because none of it cares where the pixels came from. The camera source is a sheet over the
 * stage ([#138]); pairing is not a fourth destination, and `session.ts` stays the source of truth.
 *
 * The same stage can take the screen: `immersive` hides the app's own chrome and `useImmersive`
 * adds the browser's fullscreen where it is willing, with Esc always getting out.
 */
export function CameraScreen({
  pattern,
  unit,
  calibration = PRINTED_CALIBRATION,
  ticket,
  onTicketUsed,
  onPattern,
  onOpenPattern,
  immersive,
  onImmersive
}: {
  readonly pattern: Pattern | null
  /** Read by the accuracy line; chosen on the Calibrate step, not here. */
  readonly unit: UnitSystem
  readonly calibration?: Calibration
  /** A `#/pair` link waiting to be consumed inside Cast. */
  readonly ticket: PairingTicket | null
  readonly onTicketUsed: () => void
  /** Adopt a pattern received from a desktop handoff. */
  readonly onPattern: (pattern: Pattern | null) => void
  readonly onOpenPattern: () => void
  /** The Cast step is filling the screen. Owned by the app shell, which hides its chrome. */
  readonly immersive: boolean
  readonly onImmersive: (next: boolean) => void
}) {
  const session = useSession()
  const controls = useImmersive(immersive, onImmersive)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [handheldEntry, setHandheldEntry] = useState(false)

  const rigPending =
    session.role === 'rig' &&
    (session.status === 'opening' || session.status === 'waiting' || session.status === 'connecting')
  const rigEnded =
    session.role === 'rig' && (session.status === 'ended' || session.status === 'failed')
  const rigLive = session.role === 'rig' && session.status === 'live' && session.local !== null
  const handheldLive = session.role === 'handheld' && session.status === 'live'
  const handheldPending = session.role === 'handheld' && session.status !== 'live'
  const joiningTicket = ticket !== null && session.role === null
  const failedWithoutRole =
    session.role === null && session.status !== 'idle' && session.status !== 'live'
  const showPair =
    rigPending ||
    handheldPending ||
    joiningTicket ||
    failedWithoutRole ||
    (session.role === null && handheldEntry)

  const sourceIsLocal = !showPair && !handheldLive && !rigLive

  const closeSheet = (): void => setSheetOpen(false)

  // The single-device fallback stops the pairing cleanly and returns to this device's own camera.
  const useLocal = (): void => {
    stopSession()
    setHandheldEntry(false)
    setSheetOpen(false)
  }

  const chooseRig = (): void => {
    setHandheldEntry(false)
    setSheetOpen(false)
    if (session.role === 'rig' && session.status !== 'idle') return
    void startRig()
  }

  const chooseHandheld = (): void => {
    setSheetOpen(false)
    if (session.role === 'handheld' && session.status !== 'idle') return
    stopSession()
    setHandheldEntry(true)
  }

  const label = rigLive || rigPending
    ? 'Rig camera'
    : handheldLive
      ? 'Viewing the rig’s camera'
      : showPair
        ? 'Pairing'
        : 'This device’s camera'

  return (
    <section className={castClass(immersive, controls.idle)}>
      <SourceBar
        label={label}
        immersive={immersive}
        onToggle={controls.toggle}
        onSource={() => setSheetOpen(true)}
        sheetOpen={sheetOpen}
        extra={
          handheldLive ? (
            <button type="button" className="link" onClick={useLocal}>
              Use this device alone
            </button>
          ) : undefined
        }
      />

      {handheldLive ? (
        <RemoteStage
          session={session}
          pattern={pattern}
          unit={unit}
          calibration={calibration}
          onPattern={onPattern}
        />
      ) : rigLive && session.local ? (
        <>
          <CastStage
            stream={session.local}
            pattern={pattern}
            unit={unit}
            calibration={calibration}
          />
          <p className="pair-state joined" role="status">
            Streaming to the handheld.
          </p>
          <p className="note">
            This device is the rig: its camera is going to the handheld. Nothing is recorded, and the
            picture is encrypted between the two devices.
          </p>
        </>
      ) : showPair ? (
        <PairScreen
          ticket={ticket}
          onTicketUsed={onTicketUsed}
          handheldEntry={handheldEntry}
          onCancelHandheld={useLocal}
          onUseAlone={useLocal}
          onBackToEntry={() => {
            stopSession()
            setHandheldEntry(true)
          }}
        />
      ) : (
        <>
          {rigEnded && (
            <PairEndedNotice
              session={session}
              onNewCode={() => void startRig()}
              onUseAlone={useLocal}
            />
          )}
          <LocalCamera
            pattern={pattern}
            unit={unit}
            calibration={calibration}
            onOpenPattern={onOpenPattern}
          />
        </>
      )}

      {sheetOpen && (
        <SourceSheet
          session={session}
          sourceIsLocal={sourceIsLocal}
          onClose={closeSheet}
          onUseLocal={useLocal}
          onRig={chooseRig}
          onHandheld={chooseHandheld}
        />
      )}
    </section>
  )
}

function LocalCamera({
  pattern,
  unit,
  calibration,
  onOpenPattern
}: {
  readonly pattern: Pattern | null
  readonly unit: UnitSystem
  readonly calibration: Calibration
  readonly onOpenPattern: () => void
}) {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState(false)
  const [devices, setDevices] = useState<readonly CameraDevice[]>([])
  const [deviceId, setDeviceId] = useState<string | undefined>(undefined)

  // Start the chosen camera and stop it on the way out. Stopping only ends the tracks; the stage
  // owns the element, so a superseded start cannot blank a newer stream.
  useEffect(() => {
    let cancelled = false
    let handle: CameraHandle | null = null
    setStream(null)
    setError(false)

    openCamera({ deviceId })
      .then((opened) => {
        if (cancelled) {
          opened.stop()
          return undefined
        }
        handle = opened
        setStream(opened.stream)
        return listCameras()
      })
      .then((cameras) => {
        if (cameras && !cancelled) setDevices(cameras)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })

    return () => {
      cancelled = true
      handle?.stop()
    }
  }, [deviceId])

  return (
    <>
      {error ? (
        <p className="note error">No camera. This needs a secure (https) context.</p>
      ) : (
        <CastStage stream={stream} pattern={pattern} unit={unit} calibration={calibration} />
      )}

      {devices.length > 0 && (
        <label className="camera-picker no-print">
          <span>Camera</span>
          <select
            value={deviceId ?? ''}
            onChange={(event) => setDeviceId(event.target.value === '' ? undefined : event.target.value)}
          >
            <option value="">Preferred (rear)</option>
            {devices.map((device) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {!pattern && (
        <div className="cast-blocked no-print">
          <p>No pattern yet. Open one on the Pattern step, then come back to cast it.</p>
          <button type="button" className="primary" onClick={onOpenPattern}>
            Open a pattern
          </button>
        </div>
      )}
    </>
  )
}

function PairEndedNotice({
  session,
  onNewCode,
  onUseAlone
}: {
  readonly session: SessionState
  readonly onNewCode: () => void
  readonly onUseAlone: () => void
}) {
  const unavailable = session.signalling === 'unavailable'
  return (
    <div className="pair-notice no-print">
      <p className={`pair-state ${statusClass(session)}`} role="status">
        {session.error ?? 'The pairing ended.'}
      </p>
      <div className="pair-actions">
        {unavailable ? (
          <button type="button" className="primary" onClick={onUseAlone}>
            Use this device alone
          </button>
        ) : (
          <button type="button" className="primary" onClick={onNewCode}>
            New code
          </button>
        )}
        <button type="button" className="link" onClick={onUseAlone}>
          Stop
        </button>
      </div>
    </div>
  )
}

function RemoteStage({
  session,
  pattern,
  unit,
  calibration,
  onPattern
}: {
  readonly session: SessionState
  readonly pattern: Pattern | null
  readonly unit: UnitSystem
  readonly calibration: Calibration
  readonly onPattern: (pattern: Pattern | null) => void
}) {
  // With no pattern loaded, a validated desktop handoff is adopted directly.
  useEffect(() => {
    if (session.role === 'handheld' && session.pendingHandoff && pattern === null) {
      const next = takeDesktopPattern()
      if (next) onPattern(next)
    }
  }, [session.role, session.pendingHandoff, pattern, onPattern])

  return (
    <>
      {session.remote ? (
        <CastStage
          stream={session.remote}
          pattern={pattern}
          unit={unit}
          calibration={calibration}
          zoomable
          markerHint="Point the rig’s camera at the calibration sheet."
        >
          <p className="stage-chip">{transportLabel(session.transport ?? 'unknown')}</p>
        </CastStage>
      ) : (
        <div className="stage-placeholder" role="status">
          <p>Waiting for the rig’s camera…</p>
        </div>
      )}

      <p className="pair-state joined" role="status">
        {session.verification === 'auto'
          ? 'Paired. The rig’s fingerprint matches the one in the link.'
          : 'Paired. You confirmed the rig’s fingerprint.'}
      </p>

      {session.desktopStatus === 'pending' && session.desktopFingerprint && (
        <div className="pair-confirm">
          <p className="pair-lead">
            A desktop wants to join this room. Compare these characters with the desktop screen,
            then approve or deny it.
          </p>
          <p className="pair-compare">
            Desktop <strong>{shortFingerprint(session.desktopFingerprint) ?? 'unknown'}</strong>
          </p>
          <p className="pair-fingerprint">
            This handheld{' '}
            <strong>
              {session.ownFingerprint ? shortFingerprint(session.ownFingerprint) ?? 'unknown' : '—'}
            </strong>
          </p>
          <div className="pair-actions">
            <button type="button" className="primary" onClick={approveDesktop}>
              Approve desktop
            </button>
            <button type="button" className="secondary" onClick={denyDesktop}>
              Deny
            </button>
          </div>
        </div>
      )}

      {session.desktopStatus === 'approved' && (
        <p className="pair-state" role="status">
          Desktop approved. Connecting…
        </p>
      )}
      {session.desktopStatus === 'connected' && (
        <p className="pair-state joined" role="status">
          Desktop connected.
        </p>
      )}
      {session.desktopStatus === 'disconnected' && (
        <p className="pair-state left" role="status">
          Desktop disconnected.
        </p>
      )}

      {session.pendingHandoff && pattern !== null && (
        <div className="pair-confirm">
          <p className="pair-lead">
            The desktop sent a pattern: <strong>{session.pendingHandoff.name}</strong>. Use it in
            place of the current pattern?
          </p>
          <div className="pair-actions">
            <button
              type="button"
              className="primary"
              onClick={() => {
                const next = takeDesktopPattern()
                if (next) onPattern(next)
              }}
            >
              Use desktop pattern
            </button>
            <button type="button" className="secondary" onClick={dismissDesktopPattern}>
              Keep current
            </button>
          </div>
        </div>
      )}

      {session.handoffReason && (
        <p className="note error" role="alert">
          {session.handoffReason}
        </p>
      )}

      {!pattern && (
        <p className="note">
          The rig&rsquo;s view is live, but this device has no pattern. Open one on the{' '}
          <strong>Pattern</strong> step to overlay it.
        </p>
      )}
    </>
  )
}

function statusClass(session: SessionState): string {
  if (session.status === 'live') return 'joined'
  if (session.status === 'failed') return 'failed'
  if (session.status === 'ended') return 'left'
  return session.status
}

/**
 * Where the cast says what it is showing, and the controls that change or expand it. It stays on
 * screen in immersive mode, dimmed when idle, so there is always a way back out ([#57]).
 */
function SourceBar({
  label,
  immersive,
  onToggle,
  onSource,
  sheetOpen,
  extra
}: {
  readonly label: string
  readonly immersive: boolean
  readonly onToggle: () => void
  readonly onSource: () => void
  readonly sheetOpen: boolean
  readonly extra?: ReactNode
}) {
  return (
    <div className="cast-source no-print">
      <span>{label}</span>
      <span className="cast-source-actions">
        {extra}
        <button
          type="button"
          className="link"
          onClick={onSource}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
        >
          Source
        </button>
        <button type="button" className="link" onClick={onToggle} aria-pressed={immersive}>
          {immersive ? 'Exit fullscreen' : 'Fullscreen'}
        </button>
      </span>
    </div>
  )
}

function castClass(immersive: boolean, idle: boolean): string {
  return `cast${immersive ? ' immersive' : ''}${immersive && idle ? ' idle' : ''}`
}
