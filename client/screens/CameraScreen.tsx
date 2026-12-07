import { useEffect, useState, type ReactNode } from 'react'
import { CastStage } from '../components/CastStage'
import { listCameras, openCamera, type CameraDevice, type CameraHandle } from '../camera'
import { useImmersive, type ImmersiveControls } from '../immersive'
import { useSession, stop as stopSession, type SessionState } from '../session'
import { transportLabel } from '../rtc'
import type { Pattern } from '../pattern'
import type { UnitSystem } from '../units'
import { PRINTED_CALIBRATION, type Calibration } from '../calibration'

/**
 * The Cast step.
 *
 * One screen, two sources. On its own, this device's camera is the picture. In a pair, the
 * handheld shows the rig's stream instead — the same stage, the same detector, the same overlay,
 * because none of it cares where the pixels came from. Falling back to the local camera is always
 * one button away, which is the "degrade, don't die" rule from `docs/rig.md`.
 *
 * The same stage can take the screen: `immersive` hides the app's own chrome and `useImmersive`
 * adds the browser's fullscreen where it is willing, with Esc always getting out.
 */
export function CameraScreen({
  pattern,
  unit,
  calibration = PRINTED_CALIBRATION,
  onPair,
  immersive,
  onImmersive
}: {
  readonly pattern: Pattern | null
  /** Read by the accuracy line; chosen on the Calibrate step, not here. */
  readonly unit: UnitSystem
  readonly calibration?: Calibration
  readonly onPair: () => void
  /** The Cast step is filling the screen. Owned by the app shell, which hides its chrome. */
  readonly immersive: boolean
  readonly onImmersive: (next: boolean) => void
}) {
  const session = useSession()
  const controls = useImmersive(immersive, onImmersive)

  if (session.role === 'handheld' && session.status !== 'idle') {
    return (
      <RemoteView
        session={session}
        pattern={pattern}
        unit={unit}
        calibration={calibration}
        immersive={immersive}
        controls={controls}
        onUseAlone={() => {
          stopSession()
        }}
        onPair={onPair}
      />
    )
  }

  // The rig is already holding a camera for the room; opening a second one here would be a
  // second permission prompt for the same picture.
  if (session.role === 'rig' && session.local) {
    return (
      <section className={castClass(immersive, controls.idle)}>
        <SourceBar label="Rig camera" immersive={immersive} onToggle={controls.toggle} />
        <CastStage
          stream={session.local}
          pattern={pattern}
          unit={unit}
          calibration={calibration}
        />
        <p className="note">
          This device is the rig: its camera is going to the handheld. Nothing is recorded, and the
          picture is encrypted between the two devices.
        </p>
      </section>
    )
  }

  return (
    <LocalCamera
      pattern={pattern}
      unit={unit}
      calibration={calibration}
      immersive={immersive}
      controls={controls}
    />
  )
}

function LocalCamera({
  pattern,
  unit,
  calibration,
  immersive,
  controls
}: {
  readonly pattern: Pattern | null
  readonly unit: UnitSystem
  readonly calibration: Calibration
  readonly immersive: boolean
  readonly controls: ImmersiveControls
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
    <section className={castClass(immersive, controls.idle)}>
      <SourceBar label="This device’s camera" immersive={immersive} onToggle={controls.toggle} />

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
        <p className="note">
          No pattern yet — open one on the <strong>Pattern</strong> tab, then come back to cast it.
        </p>
      )}
    </section>
  )
}

function RemoteView({
  session,
  pattern,
  unit,
  calibration,
  immersive,
  controls,
  onUseAlone,
  onPair
}: {
  readonly session: SessionState
  readonly pattern: Pattern | null
  readonly unit: UnitSystem
  readonly calibration: Calibration
  readonly immersive: boolean
  readonly controls: ImmersiveControls
  readonly onUseAlone: () => void
  readonly onPair: () => void
}) {
  const live = session.status === 'live' && session.remote
  const lost = session.status === 'failed' || session.status === 'ended'

  return (
    <section className={castClass(immersive, controls.idle)}>
      <SourceBar
        label={live ? 'Viewing the rig’s camera' : 'Rig camera'}
        immersive={immersive}
        onToggle={controls.toggle}
        extra={
          <button type="button" className="link" onClick={onUseAlone}>
            Use this device alone
          </button>
        }
      />

      {live ? (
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
          <p>
            {lost
              ? session.error ?? 'The connection to the rig ended.'
              : 'Waiting for the rig’s camera…'}
          </p>
          {lost && (
            <button type="button" className="primary" onClick={onPair}>
              Pair again
            </button>
          )}
        </div>
      )}

      {live && !pattern && (
        <p className="note">
          The rig&rsquo;s view is live, but this device has no pattern. Open one on the{' '}
          <strong>Pattern</strong> tab to overlay it.
        </p>
      )}
    </section>
  )
}

/**
 * Where the cast says what it is showing, and the one control that takes the screen. It stays on
 * screen in immersive mode, dimmed when idle, so there is always a way back out ([#57]).
 */
function SourceBar({
  label,
  immersive,
  onToggle,
  extra
}: {
  readonly label: string
  readonly immersive: boolean
  readonly onToggle: () => void
  readonly extra?: ReactNode
}) {
  return (
    <div className="cast-source no-print">
      <span>{label}</span>
      <span className="cast-source-actions">
        {extra}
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
