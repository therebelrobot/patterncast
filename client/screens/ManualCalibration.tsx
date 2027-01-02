import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { openCamera, type CameraHandle } from '../camera'
import {
  CORNER_NAMES,
  DEFAULT_CORNERS,
  NUDGE_LARGE_PX,
  NUDGE_PX,
  frameCorners,
  isQuadUsable,
  manualAccuracy,
  manualCornerErrorPx,
  nudgeCorner,
  nextCorner,
  sameCamera,
  sameFrameShape,
  type ManualCalibration,
  type NormalizedQuad
} from '../calibration'
import {
  convertLength,
  formatLength,
  formatQuantity,
  parseLength,
  type UnitSystem
} from '../units'

/**
 * Calibrate from a measured rectangle instead of a printed sheet (#49).
 *
 * A cutting mat's grid, or a square taped down and measured, gives four corners whose real size
 * the person knows. They place the handles on the live camera picture; the same homography and
 * accuracy code the printed marker uses turns those corners into a cast.
 *
 * The corners are stored as fractions of the camera frame, and the accuracy records how precisely
 * a finger can place a handle on the *screen*. Both things matter: the same calibration survives a
 * different display size, but a camera change is caught by `sameFrameShape` in the cast.
 */

const clamp = (value: number): number => Math.min(1, Math.max(0, value))

export function ManualCalibration({
  unit,
  value,
  onUse,
  onUsableChange,
  onRegisterAccept
}: {
  readonly unit: UnitSystem
  /** An accepted calibration to edit, or null for a fresh one. */
  readonly value: ManualCalibration | null
  readonly onUse: (calibration: ManualCalibration) => void
  readonly onUsableChange?: (usable: boolean) => void
  readonly onRegisterAccept?: (accept: () => void) => void
}) {
  const [width, setWidth] = useState(() => (value ? formatQuantity(value.widthMm, unit) : ''))
  const [height, setHeight] = useState(() => (value ? formatQuantity(value.heightMm, unit) : ''))
  const [corners, setCorners] = useState<NormalizedQuad>(() => value?.corners ?? DEFAULT_CORNERS)
  const [active, setActive] = useState(0)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(() => null)
  const [deviceId, setDeviceId] = useState<string | undefined>(value?.deviceId)
  const [error, setError] = useState(false)
  const [replacing, setReplacing] = useState(false)

  // The unit toggle lives on the parent screen and keeps this component mounted, so the fields
  // have to follow the change. Reformat them from the unit they were written in; remounting here
  // would stop the camera and throw away the four placed corners.
  const previousUnit = useRef(unit)
  useEffect(() => {
    if (previousUnit.current === unit) return
    const from = previousUnit.current
    previousUnit.current = unit
    setWidth((typed) => convertLength(typed, from, unit))
    setHeight((typed) => convertLength(typed, from, unit))
  }, [unit])

  useEffect(() => {
    setReplacing(false)
  }, [value])

  const videoRef = useRef<HTMLVideoElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const handlesRef = useRef<Array<HTMLButtonElement | null>>([])
  const dragging = useRef<number | null>(null)

  useEffect(() => {
    let cancelled = false
    let handle: CameraHandle | null = null
    setStream(null)
    setFrame(null)
    setDeviceId(value?.deviceId)
    setError(false)

    openCamera()
      .then((opened) => {
        if (cancelled) {
          opened.stop()
          return
        }
        handle = opened
        setStream(opened.stream)
        setDeviceId(opened.stream.getVideoTracks()[0]?.getSettings().deviceId ?? undefined)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })

    return () => {
      cancelled = true
      handle?.stop()
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !stream) return
    const onMetadata = (): void => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setFrame({ width: video.videoWidth, height: video.videoHeight })
      }
    }
    video.srcObject = stream
    video.muted = true
    video.addEventListener('loadedmetadata', onMetadata)
    onMetadata()
    void video.play().catch(() => undefined)
    return () => video.removeEventListener('loadedmetadata', onMetadata)
  }, [stream])

  const widthMm = parseLength(width, unit)
  const heightMm = parseLength(height, unit)
  const displayWidth = frameRef.current?.clientWidth ?? 390
  const placed = frame !== null && isQuadUsable(frameCorners(corners, frame.width, frame.height))
  const usable = widthMm !== null && widthMm > 0 && heightMm !== null && heightMm > 0 && placed
  const accuracy =
    usable && frame && widthMm !== null && heightMm !== null
      ? manualAccuracy({
          method: 'manual',
          widthMm,
          heightMm,
          corners,
          frame,
          cornerErrorPx: manualCornerErrorPx(frame.width, displayWidth)
        })
      : null
  const shapeChanged = value !== null && frame !== null && !sameFrameShape(value.frame, frame)
  const lensChanged = value !== null && !sameCamera(value.deviceId, deviceId)
  const cameraChanged = value !== null && !replacing && (shapeChanged || lensChanged)

  const place = (index: number, clientX: number, clientY: number): void => {
    const rect = frameRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) return
    setCorners((current) =>
      current.map((point, i) =>
        i === index
          ? { x: clamp((clientX - rect.left) / rect.width), y: clamp((clientY - rect.top) / rect.height) }
          : point
      ) as unknown as NormalizedQuad
    )
  }

  const onPointerDown = (index: number, event: ReactPointerEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    setActive(index)
    dragging.current = index
    event.currentTarget.setPointerCapture?.(event.pointerId)
    handlesRef.current[index]?.focus()
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (dragging.current === null) return
    place(dragging.current, event.clientX, event.clientY)
  }

  const endDrag = (): void => {
    dragging.current = null
  }

  const onKeyDown = (index: number, event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    const step = event.shiftKey ? NUDGE_LARGE_PX : NUDGE_PX
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step]
    }
    const delta = deltas[event.key]
    if (!delta) return
    event.preventDefault()
    const rect = frameRef.current?.getBoundingClientRect()
    setCorners((current) =>
      nudgeCorner(
        current,
        index,
        delta[0],
        delta[1],
        rect?.width ?? 390,
        rect?.height ?? 300
      )
    )
  }

  const focusNext = (): void => {
    const next = nextCorner(active)
    setActive(next)
    handlesRef.current[next]?.focus()
  }

  const rePlace = (): void => {
    setReplacing(true)
    setCorners(DEFAULT_CORNERS)
    setActive(0)
    requestAnimationFrame(() => handlesRef.current[0]?.focus())
  }

  const accept = (): void => {
    if (!usable || !frame || widthMm === null || heightMm === null) return
    onUse({
      method: 'manual',
      widthMm,
      heightMm,
      corners,
      frame,
      deviceId,
      cornerErrorPx: manualCornerErrorPx(frame.width, frameRef.current?.clientWidth ?? 390)
    })
  }

  const acceptRef = useRef(accept)
  acceptRef.current = accept
  useEffect(() => {
    onUsableChange?.(usable)
  }, [usable, onUsableChange])
  useEffect(() => {
    onRegisterAccept?.(() => acceptRef.current())
  }, [onRegisterAccept])

  return (
    <div className="manual-calibration no-print">
      {cameraChanged && (
        <div className="calibration-card camera-changed" role="alert">
          <p className="calibration-step">Camera changed</p>
          <h3>Re-place the corners on this device</h3>
          <p>
            The camera or frame shape no longer matches the corners you placed. Place them again on
            this device, or switch to Printed sheet to use a new sheet.
          </p>
          <div className="calibration-actions">
            <button type="button" className="primary" onClick={rePlace}>
              Re-place corners on this device
            </button>
          </div>
        </div>
      )}

      <section className="calibration-card">
        <p className="calibration-step">Step 1 · Measure</p>
        <h3>Your rectangle</h3>
        <div className="manual-fields">
          <label htmlFor="manual-width">
            <span className="manual-field-label">Width</span>
            <span className="manual-input">
              <input
                id="manual-width"
                aria-label="Rectangle width"
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={unit === 'imperial' ? '18' : '450'}
                value={width}
                onChange={(event) => setWidth(event.target.value)}
              />
              <span aria-hidden="true">{unit === 'imperial' ? 'in' : 'mm'}</span>
            </span>
          </label>
          <label htmlFor="manual-height">
            <span className="manual-field-label">Height</span>
            <span className="manual-input">
              <input
                id="manual-height"
                aria-label="Rectangle height"
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={unit === 'imperial' ? '24' : '600'}
                value={height}
                onChange={(event) => setHeight(event.target.value)}
              />
              <span aria-hidden="true">{unit === 'imperial' ? 'in' : 'mm'}</span>
            </span>
          </label>
        </div>
      </section>

      {error ? (
        <p className="note error">No camera. This needs a secure (https) context.</p>
      ) : (
        <section className="calibration-card">
          <p className="calibration-step">Step 2 · Place corners</p>
          <h3>Place the four corners</h3>
          <p>Drag each numbered handle onto the matching corner, or nudge with the arrow keys.</p>
          <div
            className="manual-frame"
            ref={frameRef}
            style={frame ? { aspectRatio: `${frame.width} / ${frame.height}` } : undefined}
          >
            <video ref={videoRef} className="camera" autoPlay playsInline muted />
            <span className="manual-live-badge">
              <span aria-hidden="true">●</span> LIVE CAMERA
            </span>
            <svg className="manual-guides" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polygon
                points={corners.map((corner) => `${corner.x * 100},${corner.y * 100}`).join(' ')}
              />
            </svg>
            {corners.map((corner, index) => (
              <button
                key={index}
                ref={(node) => {
                  handlesRef.current[index] = node
                }}
                type="button"
                className={`corner-handle${active === index ? ' active' : ''}`}
                style={{ left: `${corner.x * 100}%`, top: `${corner.y * 100}%` }}
                aria-label={`Corner ${index + 1}: ${CORNER_NAMES[index]}`}
                aria-pressed={active === index}
                onPointerDown={(event) => onPointerDown(index, event)}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onKeyDown={(event) => onKeyDown(index, event)}
                onClick={() => setActive(index)}
              >
                {index + 1}
              </button>
            ))}
          </div>

          <div className="manual-actions">
            <p className="corner-status" role="status">
              Corner {active + 1} of 4 · <strong>{CORNER_NAMES[active]}</strong> — drag it, or nudge
              with the arrow keys ({NUDGE_PX} px, Shift for {NUDGE_LARGE_PX}).
            </p>
            <button type="button" className="link" onClick={focusNext}>
              Next corner →
            </button>
          </div>

          {accuracy && (
            <p
              className={`manual-accuracy scale-result${accuracy.verdict === 'coarse' ? ' coarse' : ''}`}
              role="status"
            >
              Placed to about <strong>±{formatLength(accuracy.errorMm, unit)}</strong> at the first
              corner
              {accuracy.verdict === 'coarse'
                ? '. Too coarse to cut against — fill more of the frame.'
                : ' · fine to cut against.'}
            </p>
          )}
          {widthMm !== null && widthMm <= 0 && (
            <p className="note error">The width must be positive.</p>
          )}
          {heightMm !== null && heightMm <= 0 && (
            <p className="note error">The height must be positive.</p>
          )}
          {frame && width && height && !placed && (
            <p className="note error">
              The four corners must form a rectangle in order — not a line or a crossed shape.
            </p>
          )}
        </section>
      )}

      {value !== null && (
        <button type="button" className="primary manual-use" disabled={!usable} onClick={accept}>
          Use this calibration
        </button>
      )}
    </div>
  )
}
