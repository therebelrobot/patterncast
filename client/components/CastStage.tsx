import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import { captureFrame } from '../camera'
import { detectFiducial } from '../detect'
import { NO_NUDGE, type Homography, type Nudge, type Point } from '../homography'
import { accuracyOfDetectedCorners, type Accuracy } from '../accuracy'
import { fiducialSquare, overlayHomographyForReference, warpPaths } from '../overlay'
import {
  PRINTED_CALIBRATION,
  frameCorners,
  manualAccuracy,
  rectangleCorners,
  sameCamera,
  sameFrameShape,
  type Calibration
} from '../calibration'
import type { Pattern } from '../pattern'
import { FIDUCIAL_ID, FIDUCIAL_SIZE_MM } from '../sheet'
import {
  DEFAULT_LINE_THICKNESS,
  MAX_LINE_THICKNESS,
  MIN_LINE_THICKNESS,
  overlayStrokeWidth
} from '../lineWidth'
import { DEFAULT_UNITS, formatLength, type UnitSystem } from '../units'
import { pathFromCommands } from '../renderOutline'
import {
  NO_VIEW,
  clampView,
  isMoved,
  panBy,
  viewTransform,
  zoomAt,
  type Size,
  type View
} from '../zoom'

/**
 * The cast picture: a video, the line-only pattern over it at 1:1, and the controls that trim it.
 *
 * The stage takes *any* stream — this device's camera in single-device mode, or the rig's stream
 * over WebRTC — because the overlay does not care where the pixels came from. Detection and drawing
 * are the same code either way, so the handheld sees exactly what the one-device tool would.
 *
 * Zoom is a transform on the whole stage, video and canvas together, so the overlay cannot drift
 * from the picture while the person pans around the cloth.
 */

/** Detection runs on a downscaled copy: full resolution is wasted on a marker and slow on a phone. */
const DETECT_WIDTH = 640
const DETECT_INTERVAL_MS = 120

/** How much each detection pulls the tracked corners toward the new ones, so the overlay glides. */
const TRACK_SMOOTHING = 0.4

const OVERLAY_COLOUR = '#ff2d55'

/** One press of the zoom buttons. */
const ZOOM_STEP = 1.5

type Status = 'starting' | 'no-marker' | 'tracking' | 'mismatch'

export interface CastStageProps {
  readonly stream: MediaStream | null
  readonly pattern: Pattern | null
  /** What the accuracy line reads in. Chosen once, on the Calibrate step. */
  readonly unit?: UnitSystem
  /** Printed marker (default) or a hand-placed rectangle; both end in one homography. */
  readonly calibration?: Calibration
  /** Pan and zoom. Only the handheld needs it: the rig's camera is not being looked through directly. */
  readonly zoomable?: boolean
  /** What to say when the marker is not in frame — the rig's camera is somewhere else, after all. */
  readonly markerHint?: string
  /** Rendered over the picture: connection state, transport, warnings. */
  readonly children?: ReactNode
}

export function CastStage({
  stream,
  pattern,
  unit = DEFAULT_UNITS,
  calibration = PRINTED_CALIBRATION,
  zoomable = false,
  markerHint = 'Point the camera at the calibration sheet.',
  children
}: CastStageProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const cornersRef = useRef<readonly Point[] | null>(null)
  const nudgeRef = useRef<Nudge>(NO_NUDGE)

  const [status, setStatus] = useState<Status>('starting')
  const [accuracy, setAccuracy] = useState<Accuracy | null>(null)
  const [nudge, setNudge] = useState<Nudge>(NO_NUDGE)
  const [lineThickness, setLineThickness] = useState(DEFAULT_LINE_THICKNESS)
  const [view, setView] = useState<View>(NO_VIEW)
  // The picture's own shape, so the fullscreen stage can fit it instead of guessing at 16:9.
  const [aspect, setAspect] = useState<number | null>(null)
  // The intrinsic frame, needed to turn stored corner fractions into pixels for a manual solve.
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null)
  // A printerless calibration belongs to the camera it was made on. A different frame shape would
  // make the overlay quietly wrong, so it is refused instead.
  const [cameraMismatch, setCameraMismatch] = useState(false)

  useEffect(() => {
    nudgeRef.current = nudge
  }, [nudge])

  // Attach whatever stream we were given. The element is only ever a viewer; the owner of the
  // stream decides when its tracks end.
  useEffect(() => {
    const video = videoRef.current
    if (!video || !stream) {
      setStatus('starting')
      return
    }

    const onMetadata = (): void => {
      const overlay = overlayRef.current
      if (overlay) {
        overlay.width = video.videoWidth
        overlay.height = video.videoHeight
      }
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setAspect(video.videoWidth / video.videoHeight)
        const size = { width: video.videoWidth, height: video.videoHeight }
        setFrameSize(size)
        if (calibration.method === 'manual') {
          const deviceId = stream.getVideoTracks()[0]?.getSettings().deviceId ?? undefined
          const mismatch =
            !sameFrameShape(calibration.frame, size) || !sameCamera(calibration.deviceId, deviceId)
          setCameraMismatch(mismatch)
          setStatus(mismatch ? 'mismatch' : 'tracking')
          setAccuracy(mismatch ? null : manualAccuracy(calibration, size.width, size.height))
        }
      }
    }

    video.srcObject = stream
    video.muted = true
    video.addEventListener('loadedmetadata', onMetadata)
    onMetadata()
    void video.play().catch(() => undefined)

    cornersRef.current = null
    setView(NO_VIEW)

    return () => {
      video.removeEventListener('loadedmetadata', onMetadata)
    }
  }, [stream, calibration])

  // Detection: read a downscaled frame, find the marker, keep its corners. The printerless path
  // owns its corners already, so no detector runs and no marker is needed in frame.
  useEffect(() => {
    if (!stream || calibration.method === 'manual') return
    const canvas = document.createElement('canvas')

    const tick = (): void => {
      const video = videoRef.current
      if (!video || video.videoWidth === 0) return
      const width = Math.min(video.videoWidth, DETECT_WIDTH)
      const height = Math.round((width / video.videoWidth) * video.videoHeight)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }

      const frame = captureFrame(video, canvas)
      if (!frame) return
      const found = detectFiducial(frame, FIDUCIAL_ID)
      if (!found) {
        cornersRef.current = null
        setStatus('no-marker')
        setAccuracy(null)
        return
      }

      const up = video.videoWidth / width
      const previous = cornersRef.current
      const corners = found.corners.map((corner, index) => {
        const next = { x: corner.x * up, y: corner.y * up }
        const last = previous?.[index]
        if (!last) return next
        return {
          x: last.x + (next.x - last.x) * TRACK_SMOOTHING,
          y: last.y + (next.y - last.y) * TRACK_SMOOTHING
        }
      })
      cornersRef.current = corners
      setStatus('tracking')
      setAccuracy(accuracyOfDetectedCorners(corners, FIDUCIAL_SIZE_MM, up))
    }

    setCameraMismatch(false)
    const id = window.setInterval(tick, DETECT_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [stream, calibration.method])

  // Redraw the overlay as fast as the display allows, from the latest corners and nudge.
  useEffect(() => {
    let frame = 0
    const draw = (): void => {
      frame = requestAnimationFrame(draw)
      const canvas = overlayRef.current
      const context = canvas?.getContext('2d')
      if (!canvas || !context) return

      context.clearRect(0, 0, canvas.width, canvas.height)
      if (!pattern || cameraMismatch) return
      const manual = calibration.method === 'manual'
      const corners = manual
        ? frameSize
          ? frameCorners(calibration.corners, frameSize.width, frameSize.height)
          : null
        : cornersRef.current
      if (!corners) return

      const transform: Homography | null = overlayHomographyForReference({
        detected: corners,
        reference:
          calibration.method === 'manual'
            ? rectangleCorners(calibration.widthMm, calibration.heightMm)
            : fiducialSquare(FIDUCIAL_SIZE_MM),
        mmPerPx: pattern.outline.widthMm / pattern.outline.widthPx,
        nudge: nudgeRef.current
      })
      if (!transform) return

      context.strokeStyle = OVERLAY_COLOUR
      context.lineWidth = overlayStrokeWidth(canvas.width, lineThickness)
      context.lineJoin = 'round'
      context.lineCap = 'round'
      for (const warped of warpPaths(pattern.outline.paths, transform)) {
        context.stroke(pathFromCommands(warped.commands))
      }
    }

    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [pattern, calibration, frameSize, cameraMismatch, lineThickness])

  // --- pan and zoom ------------------------------------------------------
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ distance: number; view: View; mid: Point } | null>(null)

  const sizeOf = useCallback((): Size => {
    const rect = containerRef.current?.getBoundingClientRect()
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 }
  }, [])

  const beginPinch = useCallback(() => {
    const [a, b] = [...pointers.current.values()]
    const rect = containerRef.current?.getBoundingClientRect()
    if (!a || !b || !rect) return
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    if (distance < 1) return
    pinch.current = {
      distance,
      view,
      mid: { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top }
    }
  }, [view])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!zoomable) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    event.currentTarget.setPointerCapture?.(event.pointerId)
    if (pointers.current.size === 2) beginPinch()
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!zoomable) return
    const previous = pointers.current.get(event.pointerId)
    if (!previous) return
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (pointers.current.size >= 2) {
      const start = pinch.current
      const [a, b] = [...pointers.current.values()]
      const rect = containerRef.current?.getBoundingClientRect()
      if (!start || !a || !b || !rect) return
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top }
      setView(zoomAt(start.view, start.view.scale * (distance / start.distance), mid, sizeOf()))
      return
    }

    if (view.scale <= 1) return
    setView((current) =>
      panBy(current, event.clientX - previous.x, event.clientY - previous.y, sizeOf())
    )
  }

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>): void => {
    pointers.current.delete(event.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }

  const stepZoom = (factor: number): void => {
    const rect = containerRef.current?.getBoundingClientRect()
    const focus = { x: (rect?.width ?? 0) / 2, y: (rect?.height ?? 0) / 2 }
    setView((current) => zoomAt(current, current.scale * factor, focus, sizeOf()))
  }

  const resetView = (): void => setView(NO_VIEW)

  const bounds = sizeOf()
  const settled = clampView(view, { width: bounds.width, height: bounds.height })
  // The fullscreen stage fits the picture by its own shape rather than assuming a camera's 16:9.
  const stageStyle = {
    ...(zoomable ? { transform: viewTransform(settled) } : {}),
    '--stream-aspect': aspect ? String(aspect) : undefined
  } as CSSProperties

  return (
    <>
      <div
        className={`stage${zoomable ? ' zoomable' : ''}`}
        ref={containerRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={endPointer}
      >
        <div className="stage-content" style={stageStyle}>
          <video ref={videoRef} className="camera" autoPlay playsInline muted />
          <canvas ref={overlayRef} className="overlay" aria-hidden="true" />
        </div>

        {children}

        {status !== 'tracking' && (
          <p className="stage-status">
            {status === 'starting'
              ? 'Starting the camera…'
              : status === 'mismatch'
                ? 'The camera changed since calibration. Place the rectangle again on the Calibrate tab.'
                : markerHint}
          </p>
        )}
      </div>

      {zoomable && (
        <div className="zoom-controls no-print">
          <button type="button" onClick={() => stepZoom(1 / ZOOM_STEP)} aria-label="Zoom out">
            −
          </button>
          <output aria-live="off">{settled.scale.toFixed(1)}×</output>
          <button type="button" onClick={() => stepZoom(ZOOM_STEP)} aria-label="Zoom in">
            +
          </button>
          {isMoved(settled) && (
            <button type="button" className="link" onClick={resetView}>
              Reset view
            </button>
          )}
        </div>
      )}

      <div className="nudge no-print">
        <Slider
          label="Line thickness"
          value={lineThickness}
          min={MIN_LINE_THICKNESS}
          max={MAX_LINE_THICKNESS}
          step={0.25}
          format={(v) => `${v.toFixed(2)}×`}
          onChange={setLineThickness}
        />
        <Slider
          label="Scale"
          value={nudge.scale}
          min={0.9}
          max={1.1}
          step={0.001}
          format={(v) => `${(v * 100).toFixed(1)}%`}
          onChange={(scale) => setNudge((n) => ({ ...n, scale }))}
        />
        <Slider
          label="Rotation"
          value={nudge.rotation}
          min={-0.1}
          max={0.1}
          step={0.001}
          format={(v) => `${((v * 180) / Math.PI).toFixed(1)}°`}
          onChange={(rotation) => setNudge((n) => ({ ...n, rotation }))}
        />
        <Slider
          label="Shift X"
          value={nudge.offsetX}
          min={-200}
          max={200}
          step={1}
          format={(v) => `${Math.round(v)} px`}
          onChange={(offsetX) => setNudge((n) => ({ ...n, offsetX }))}
        />
        <Slider
          label="Shift Y"
          value={nudge.offsetY}
          min={-200}
          max={200}
          step={1}
          format={(v) => `${Math.round(v)} px`}
          onChange={(offsetY) => setNudge((n) => ({ ...n, offsetY }))}
        />
        <button type="button" className="link" onClick={() => setNudge(NO_NUDGE)}>
          Reset nudge
        </button>
      </div>

      <div className={`accuracy ${accuracy?.verdict ?? ''} no-print`}>
        {accuracy && (
          <p className="accuracy-headline">
            Good to about <strong>±{formatLength(accuracy.errorMm, unit)}</strong> at{' '}
            {calibration.method === 'manual' ? 'the first corner' : 'the marker'}
            {accuracy.verdict === 'coarse'
              ? calibration.method === 'manual'
                ? '. Too coarse to cut against — fill more of the frame when calibrating.'
                : '. Move closer: too coarse to cut against.'
              : '.'}
          </p>
        )}
        <p className="caveat">
          The overlay assumes a <strong>flat surface</strong> — error grows away from the{' '}
          {calibration.method === 'manual' ? 'first corner' : 'marker'}, and a draped or curved
          cloth breaks it outright.{' '}
          {calibration.method === 'manual'
            ? 'It also assumes the rectangle was measured true.'
            : 'It also assumes the sheet printed true size (the Calibrate tab compensates).'}{' '}
          Where the overlay is off, measure: the lines are a guide to cut against, not a guarantee.
        </p>
      </div>
    </>
  )
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange
}: {
  readonly label: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
  readonly format: (value: number) => string
  readonly onChange: (value: number) => void
}) {
  return (
    <label className="slider">
      <span>
        {label} <em>{format(value)}</em>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  )
}
