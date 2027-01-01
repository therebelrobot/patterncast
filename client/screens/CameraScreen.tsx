import { useEffect, useState, type ReactNode } from 'react'
import type { PairingTicket } from '../../shared/protocol'
import { CastStage } from '../components/CastStage'
import { SourceSheet } from '../components/SourceSheet'
import { listCameras, openCamera, type CameraDevice, type CameraHandle } from '../camera'
import { useImmersive } from '../immersive'
import {
  pairingRetryable,
  startRig,
  stop as stopSession,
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
  // A remote cast that was live and then dropped gets its own recovery card over Cast, rather
  // than falling back to the pairing form and making the person re-enter a code they had.
  const handheldLost =
    session.role === 'handheld' &&
    session.connectionLost &&
    (session.status === 'ended' || session.status === 'failed')
  const handheldPending =
    session.role === 'handheld' && session.status !== 'live' && !handheldLost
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

  // Pair again returns the handheld to its pairing entry, with the failed try cleared.
  const pairAgain = (): void => {
    stopSession()
    setHandheldEntry(true)
    setSheetOpen(false)
  }

  const label = rigLive || rigPending
    ? 'Rig camera'
    : handheldLive
      ? 'Viewing the rig’s camera'
      : handheldLost || showPair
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
          handheldLive || rigLive ? (
            <button type="button" className="link" onClick={useLocal}>
              Use this device alone
            </button>
          ) : undefined
        }
      />

      {handheldLost ? (
        <ConnectionLost session={session} onPairAgain={pairAgain} onUseAlone={useLocal} />
      ) : handheldLive ? (
        <RemoteStage
          session={session}
          pattern={pattern}
          unit={unit}
          calibration={calibration}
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
              onPairAgain={() => void startRig()}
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

type CameraErrorKind = 'insecure' | 'permission' | 'not-found' | 'busy' | 'failed'

const CAMERA_ERROR_COPY: Record<CameraErrorKind, { title: string; body: string }> = {
  insecure: {
    title: 'Camera access needs HTTPS.',
    body: 'Open this page over a secure connection to use the camera.'
  },
  permission: {
    title: 'Camera permission is blocked.',
    body: 'Allow camera access for this page in your browser settings, then try again.'
  },
  'not-found': {
    title: 'No camera found.',
    body: 'Connect a camera to this device, then try again.'
  },
  busy: {
    title: 'The camera is busy.',
    body: 'Close any other app using the camera, then try again.'
  },
  failed: {
    title: 'The camera could not start.',
    body: 'Try again, or choose another camera if one is listed.'
  }
}

function cameraErrorKind(error: unknown): CameraErrorKind {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') return 'permission'
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') return 'not-found'
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError' || error.name === 'AbortError') return 'busy'
    if (error.name === 'SecurityError') return 'insecure'
  }
  return 'failed'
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
  const [error, setError] = useState<CameraErrorKind | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [devices, setDevices] = useState<readonly CameraDevice[]>([])
  const [deviceId, setDeviceId] = useState<string | undefined>(undefined)
  const hasPattern = pattern !== null

  // Start the chosen camera and stop it on the way out. Stopping only ends the tracks; the stage
  // owns the element, so a superseded start cannot blank a newer stream. Without a pattern there
  // is nothing to cast, so the camera is not asked for permission at all.
  useEffect(() => {
    if (!hasPattern) {
      setStream(null)
      setError(null)
      return
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setStream(null)
      setError('insecure')
      return
    }

    let cancelled = false
    let handle: CameraHandle | null = null
    setStream(null)
    setError(null)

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
      .catch((reason: unknown) => {
        if (!cancelled) setError(cameraErrorKind(reason))
      })

    return () => {
      cancelled = true
      handle?.stop()
    }
  }, [deviceId, hasPattern, attempt])

  const retry = (): void => {
    setError(null)
    setAttempt((current) => current + 1)
  }

  const picker = devices.length > 0 && (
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
  )

  if (!pattern) {
    return (
      <div className="cast-blocked no-print" role="status">
        <h2>No pattern yet</h2>
        <p>Open a pattern on the Pattern step, then come back to cast it at 1:1.</p>
        <button type="button" className="primary" onClick={onOpenPattern}>
          Open a pattern
        </button>
      </div>
    )
  }

  if (error) {
    const copy = CAMERA_ERROR_COPY[error]
    return (
      <>
        <div className="cast-blocked no-print" role="alert">
          <h2>{copy.title}</h2>
          <p>{copy.body}</p>
          {error !== 'insecure' && (
            <button type="button" className="primary" onClick={retry}>
              Try again
            </button>
          )}
        </div>
        {picker}
      </>
    )
  }

  return (
    <>
      <CastStage stream={stream} pattern={pattern} unit={unit} calibration={calibration} />
      {picker}
    </>
  )
}

function PairEndedNotice({
  session,
  onPairAgain,
  onUseAlone
}: {
  readonly session: SessionState
  readonly onPairAgain: () => void
  readonly onUseAlone: () => void
}) {
  const retryable = pairingRetryable(session)
  return (
    <div className="pair-notice no-print">
      <p className={`pair-state ${statusClass(session)}`} role="status">
        {session.error ?? 'The pairing ended.'}
      </p>
      <div className="pair-actions">
        {retryable ? (
          <>
            <button type="button" className="primary" onClick={onPairAgain}>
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
        <button type="button" className="link" onClick={onUseAlone}>
          Stop
        </button>
      </div>
    </div>
  )
}

/**
 * The recovery card after a live remote cast drops, over the dark cast stage. It says what
 * survived and keeps both ways forward — pair again or use this device's camera — one tap away.
 */
function ConnectionLost({
  session,
  onPairAgain,
  onUseAlone
}: {
  readonly session: SessionState
  readonly onPairAgain: () => void
  readonly onUseAlone: () => void
}) {
  const retryable = pairingRetryable(session)
  return (
    <div className="cast-lost no-print" role="group" aria-labelledby="cast-lost-title">
      <div className="cast-lost-card">
        <p className="cast-lost-eyebrow">Connection ended</p>
        <h2 id="cast-lost-title">The rig’s camera dropped.</h2>
        <p className={`pair-state ${statusClass(session)} cast-lost-reason`} role="status">
          {session.error ?? 'The connection to the rig ended.'}
        </p>
        <p className="cast-lost-copy">
          Your pattern and calibration are still here. Re-pair to pick the rig back up, or use this
          device’s camera.
        </p>
        <div className="pair-actions cast-lost-actions">
          {retryable ? (
            <>
              <button type="button" className="primary" onClick={onPairAgain}>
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
        <p className="cast-lost-note">Nothing is lost. Pairing is the only thing that ended.</p>
      </div>
    </div>
  )
}

function RemoteStage({
  session,
  pattern,
  unit,
  calibration
}: {
  readonly session: SessionState
  readonly pattern: Pattern | null
  readonly unit: UnitSystem
  readonly calibration: Calibration
}) {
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
