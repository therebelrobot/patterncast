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
import {
  NO_NUDGE,
  multiplyHomography,
  type Homography,
  type Nudge,
  type Point
} from '../homography'
import { accuracyLine, accuracyOfDetectedCorners, type Accuracy } from '../accuracy'
import {
  GUIDE_IDS,
  GUIDE_LABELS,
  buildGuides,
  type GuideId
} from '../guides'
import {
  fiducialSquare,
  overlayHomographyForReference,
  pixelsPerMillimetre,
  warpCommands,
  warpPaths
} from '../overlay'
import {
  MAX_RESIZE_PERCENT,
  MIN_RESIZE_PERCENT,
  NO_PATTERN_TRANSFORM,
  PHYSICAL_NUDGE_MM,
  RESIZE_STEP_PERCENT,
  isMirrored,
  isResized,
  isTransformed,
  mirrorPattern,
  patternTransformHomography,
  resizePattern,
  rotatePattern,
  type PatternTransform
} from '../patternTransform'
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
import { DEFAULT_PAPER, FIDUCIAL_ID, FIDUCIAL_SIZE_MM, PAPER_IDS, PAPER_SIZES, type PaperId } from '../sheet'
import {
  DEFAULT_LINE_THICKNESS,
  MAX_LINE_THICKNESS,
  MIN_LINE_THICKNESS,
  overlayStrokeWidth
} from '../lineWidth'
import {
  DEFAULT_LINE_COLOUR,
  LINE_COLOUR_PRESETS,
  lineColourById,
  swatchOf
} from '../lineColour'
import { DEFAULT_UNITS, formatLength, type UnitSystem } from '../units'
import { pathFromCommands } from '../renderOutline'
import {
  MAX_SCALE,
  NO_VIEW,
  ZOOM_STEP,
  clampView,
  isMoved,
  panBy,
  viewTransform,
  zoomAt,
  zoomInAt,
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


/** A press that moves less than this is a tap, not a pan (CSS pixels). */
const TAP_SLOP_PX = 8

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
  const patternTransformRef = useRef<PatternTransform>(NO_PATTERN_TRANSFORM)

  const [status, setStatus] = useState<Status>('starting')
  const [accuracy, setAccuracy] = useState<Accuracy | null>(null)
  const [nudge, setNudge] = useState<Nudge>(NO_NUDGE)
  /** A deliberate pose change, kept separate from the calibration nudge and from the view. */
  const [patternTransform, setPatternTransform] = useState<PatternTransform>(NO_PATTERN_TRANSFORM)
  const [lineThickness, setLineThickness] = useState(DEFAULT_LINE_THICKNESS)
  /** Legibility only: session state, never written anywhere. */
  const [lineColourId, setLineColourId] = useState(DEFAULT_LINE_COLOUR.id)
  const [activeGuides, setActiveGuides] = useState<Readonly<Record<GuideId, boolean>>>({
    grid: false,
    border: false,
    paper: false,
    wrongSide: false
  })
  const [guidePaper, setGuidePaper] = useState<PaperId>(DEFAULT_PAPER)
  const [view, setView] = useState<View>(NO_VIEW)
  /** The zoom a Fit gave up, so a tap or the Back button can bring it straight back. */
  const [savedView, setSavedView] = useState<View | null>(null)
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

  useEffect(() => {
    patternTransformRef.current = patternTransform
  }, [patternTransform])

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
    setSavedView(null)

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

      const mmPerPx = pattern.outline.widthMm / pattern.outline.widthPx
      const solve: Homography | null = overlayHomographyForReference({
        detected: corners,
        reference:
          calibration.method === 'manual'
            ? rectangleCorners(calibration.widthMm, calibration.heightMm)
            : fiducialSquare(FIDUCIAL_SIZE_MM),
        mmPerPx,
        nudge: nudgeRef.current
      })
      if (!solve) return

      const pose = patternTransformRef.current
      // The deliberate pose is applied in page space before the solve, so it never changes what
      // calibration or the accuracy figure mean. Both are composed from the same page centre.
      const transform = isTransformed(pose)
        ? multiplyHomography(
            solve,
            patternTransformHomography(pose, {
              width: pattern.outline.widthPx,
              height: pattern.outline.heightPx
            })
          )
        : solve

      const guides = buildGuides({
        grid: activeGuides.grid,
        border: activeGuides.border,
        paper: activeGuides.paper,
        wrongSide: activeGuides.wrongSide,
        unit,
        paperId: guidePaper,
        widthPx: pattern.outline.widthPx,
        heightPx: pattern.outline.heightPx,
        mmPerPx,
        paths: pattern.outline.paths,
        mirrored: isMirrored(pose)
      })

      const colour = lineColourById(lineColourId)
      const baseWidth = overlayStrokeWidth(canvas.width, lineThickness)
      context.lineJoin = 'round'
      context.lineCap = 'round'

      const guidePaths = [guides.grid, guides.border, guides.paper]
        .filter((commands) => commands.length > 0)
        .map((commands) => pathFromCommands(warpCommands(commands, transform)))
      const paths = warpPaths(pattern.outline.paths, transform).map((warped) =>
        pathFromCommands(warped.commands)
      )
      const wrongSidePath =
        guides.wrongSide.length > 0
          ? pathFromCommands(warpCommands(guides.wrongSide, transform))
          : null

      // Outer strokes first, core last. Colour and width only: the geometry comes from the solve.
      // Guides and the wrong-side marks share the chosen colour, like the pattern line.
      for (const layer of colour.strokes) {
        context.strokeStyle = layer.colour
        context.lineWidth = baseWidth * layer.width
        for (const path of guidePaths) context.stroke(path)
      }
      for (const layer of colour.strokes) {
        context.strokeStyle = layer.colour
        context.lineWidth = baseWidth * layer.width
        for (const path of paths) context.stroke(path)
      }
      if (wrongSidePath) {
        context.globalAlpha = 0.5
        for (const layer of colour.strokes) {
          context.strokeStyle = layer.colour
          context.lineWidth = baseWidth * layer.width * 0.75
          context.stroke(wrongSidePath)
        }
        context.globalAlpha = 1
      }
    }

    // Paint once now, not only on the next frame: a control change or a new frame size must never
    // leave the canvas cleared with the new picture not yet drawn.
    draw()
    return () => cancelAnimationFrame(frame)
  }, [pattern, calibration, frameSize, cameraMismatch, lineThickness, lineColourId, activeGuides, guidePaper, unit])

  // --- pan and zoom ------------------------------------------------------
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ distance: number; view: View; mid: Point } | null>(null)
  const tapCandidate = useRef<{
    id: number
    x: number
    y: number
    moved: boolean
    multi: boolean
  } | null>(null)

  const sizeOf = useCallback((): Size => {
    const rect = containerRef.current?.getBoundingClientRect()
    return { width: rect?.width ?? 0, height: rect?.height ?? 0 }
  }, [])

  const fitView = useCallback((): void => {
    if (!isMoved(view)) return
    setSavedView(view)
    setView(NO_VIEW)
  }, [view])

  const restoreView = useCallback((): void => {
    if (!savedView) return
    // The frame can have changed shape (a rotation or fullscreen) while the view was away.
    setView(clampView(savedView, sizeOf()))
    setSavedView(null)
  }, [savedView, sizeOf])

  const tapAt = useCallback(
    (point: Point): void => {
      if (!zoomable) return
      // After a Fit, the next tap is the way back to the zoom the person just gave up.
      if (!isMoved(view) && savedView) {
        restoreView()
        return
      }
      setSavedView(null)
      setView((current) => zoomInAt(current, point, sizeOf()))
    },
    [zoomable, view, savedView, restoreView, sizeOf]
  )

  const stepZoom = useCallback(
    (factor: number): void => {
      const rect = containerRef.current?.getBoundingClientRect()
      const focus = { x: (rect?.width ?? 0) / 2, y: (rect?.height ?? 0) / 2 }
      setSavedView(null)
      setView((current) => zoomAt(current, current.scale * factor, focus, sizeOf()))
    },
    [sizeOf]
  )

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
    if (pointers.current.size === 1) {
      tapCandidate.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        moved: false,
        multi: false
      }
    } else if (tapCandidate.current) {
      tapCandidate.current.multi = true
    }
    if (pointers.current.size === 2) beginPinch()
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!zoomable) return
    const previous = pointers.current.get(event.pointerId)
    if (!previous) return
    const candidate = tapCandidate.current
    if (
      candidate?.id === event.pointerId &&
      Math.hypot(event.clientX - candidate.x, event.clientY - candidate.y) > TAP_SLOP_PX
    ) {
      candidate.moved = true
    }
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (pointers.current.size >= 2) {
      const start = pinch.current
      const [a, b] = [...pointers.current.values()]
      const rect = containerRef.current?.getBoundingClientRect()
      if (!start || !a || !b || !rect) return
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      const mid = { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top }
      setSavedView(null)
      setView(zoomAt(start.view, start.view.scale * (distance / start.distance), mid, sizeOf()))
      return
    }

    if (view.scale <= 1) return
    setSavedView(null)
    setView((current) =>
      panBy(current, event.clientX - previous.x, event.clientY - previous.y, sizeOf())
    )
  }

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (tapCandidate.current?.id === event.pointerId) tapCandidate.current = null
    pointers.current.delete(event.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const candidate = tapCandidate.current
    const wasTap = Boolean(
      candidate &&
        candidate.id === event.pointerId &&
        !candidate.moved &&
        !candidate.multi
    )
    const rect = containerRef.current?.getBoundingClientRect()
    endPointer(event)
    if (wasTap && rect) {
      tapAt({ x: event.clientX - rect.left, y: event.clientY - rect.top })
    }
  }

  // A fixed physical step for the arrow keys, taken at the calibration's own scale. It moves the
  // overlay by a known distance without touching a slider or the calibration itself.
  const nudgeByStep = useCallback(
    (dx: number, dy: number): void => {
      const corners =
        calibration.method === 'manual'
          ? frameSize
            ? frameCorners(calibration.corners, frameSize.width, frameSize.height)
            : null
          : cornersRef.current
      if (!corners) return
      const per = pixelsPerMillimetre(
        corners,
        calibration.method === 'manual' ? calibration.widthMm : FIDUCIAL_SIZE_MM,
        calibration.method === 'manual' ? calibration.heightMm : FIDUCIAL_SIZE_MM
      )
      if (!per) return
      const step = PHYSICAL_NUDGE_MM * per
      setNudge((current) => ({
        ...current,
        offsetX: current.offsetX + dx * step,
        offsetY: current.offsetY + dy * step
      }))
    },
    [calibration, frameSize]
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      ) {
        return
      }

      switch (event.key.toLowerCase()) {
        case 'f':
          if (!zoomable) break
          event.preventDefault()
          if (isMoved(view)) fitView()
          else restoreView()
          break
        case '+':
        case '=':
          if (!zoomable) break
          event.preventDefault()
          stepZoom(ZOOM_STEP)
          break
        case '-':
        case '_':
          if (!zoomable) break
          event.preventDefault()
          stepZoom(1 / ZOOM_STEP)
          break
        case 'h':
          setPatternTransform((current) => mirrorPattern(current, 'horizontal'))
          break
        case 'v':
          setPatternTransform((current) => mirrorPattern(current, 'vertical'))
          break
        case 'r':
          setPatternTransform((current) => rotatePattern(current, 1))
          break
        case 'c':
          setPatternTransform((current) => rotatePattern(current, -1))
          break
        case '0':
          setPatternTransform(NO_PATTERN_TRANSFORM)
          break
        case 'arrowleft':
          event.preventDefault()
          nudgeByStep(-1, 0)
          break
        case 'arrowright':
          event.preventDefault()
          nudgeByStep(1, 0)
          break
        case 'arrowup':
          event.preventDefault()
          nudgeByStep(0, -1)
          break
        case 'arrowdown':
          event.preventDefault()
          nudgeByStep(0, 1)
          break
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [nudgeByStep, zoomable, view, fitView, restoreView])

  const bounds = sizeOf()
  const settled = clampView(view, { width: bounds.width, height: bounds.height })
  const line = accuracy
    ? accuracyLine(accuracy, unit, calibration.method === 'manual' ? 'the first corner' : 'the marker')
    : null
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
        onPointerUp={onPointerUp}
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
        <div className="zoom-controls no-print" role="group" aria-label="View zoom">
          <button
            type="button"
            aria-label="Zoom out"
            aria-keyshortcuts="-"
            onClick={() => stepZoom(1 / ZOOM_STEP)}
          >
            −
          </button>
          <output aria-live="off">{settled.scale.toFixed(1)}×</output>
          <button
            type="button"
            aria-label="Zoom in"
            aria-keyshortcuts="+"
            title={
              settled.scale >= MAX_SCALE
                ? `Maximum ${MAX_SCALE}× zoom — further detail is empty magnification`
                : undefined
            }
            onClick={() => stepZoom(ZOOM_STEP)}
          >
            +
          </button>
          {isMoved(settled) && (
            <button
              type="button"
              className="link"
              aria-label="Fit the whole view"
              aria-keyshortcuts="F"
              onClick={fitView}
            >
              Fit view <kbd>F</kbd>
            </button>
          )}
          {savedView && (
            <button
              type="button"
              className="link"
              aria-label="Back to the previous zoom"
              onClick={restoreView}
            >
              Back to zoom
            </button>
          )}
        </div>
      )}

      <div className="pattern-controls no-print" role="group" aria-label="Pattern transform">
        <button
          type="button"
          aria-label="Mirror horizontally"
          aria-keyshortcuts="H"
          aria-pressed={patternTransform.flipH}
          onClick={() => setPatternTransform((current) => mirrorPattern(current, 'horizontal'))}
        >
          Mirror H <kbd>H</kbd>
        </button>
        <button
          type="button"
          aria-label="Mirror vertically"
          aria-keyshortcuts="V"
          aria-pressed={patternTransform.flipV}
          onClick={() => setPatternTransform((current) => mirrorPattern(current, 'vertical'))}
        >
          Mirror V <kbd>V</kbd>
        </button>
        <button
          type="button"
          aria-label="Rotate clockwise"
          aria-keyshortcuts="R"
          onClick={() => setPatternTransform((current) => rotatePattern(current, 1))}
        >
          Turn ↻ <kbd>R</kbd>
        </button>
        <button
          type="button"
          aria-label="Rotate anticlockwise"
          aria-keyshortcuts="C"
          onClick={() => setPatternTransform((current) => rotatePattern(current, -1))}
        >
          Turn ↺ <kbd>C</kbd>
        </button>
        {isTransformed(patternTransform) && (
          <button
            type="button"
            aria-label="Reset pattern transform"
            aria-keyshortcuts="0"
            className="link"
            onClick={() => setPatternTransform(NO_PATTERN_TRANSFORM)}
          >
            Reset pattern <kbd>0</kbd>
          </button>
        )}
      </div>

      <div className="resize-controls no-print" role="group" aria-label="Pattern size">
        <label htmlFor="resize-percent">Pattern size</label>
        <button
          type="button"
          aria-label="Smaller pattern"
          onClick={() =>
            setPatternTransform((current) =>
              resizePattern(current, current.resizePercent - RESIZE_STEP_PERCENT)
            )
          }
        >
          −
        </button>
        <input
          id="resize-percent"
          type="number"
          inputMode="numeric"
          min={MIN_RESIZE_PERCENT}
          max={MAX_RESIZE_PERCENT}
          step={1}
          value={patternTransform.resizePercent}
          onChange={(event) =>
            setPatternTransform((current) => resizePattern(current, Number(event.target.value)))
          }
        />
        <button
          type="button"
          aria-label="Larger pattern"
          onClick={() =>
            setPatternTransform((current) =>
              resizePattern(current, current.resizePercent + RESIZE_STEP_PERCENT)
            )
          }
        >
          +
        </button>
        <output aria-live="polite">{patternTransform.resizePercent}%</output>
        {isResized(patternTransform) && <span className="not-one-to-one-badge">NOT 1:1</span>}
        {isResized(patternTransform) && (
          <button
            type="button"
            className="link"
            onClick={() => setPatternTransform((current) => resizePattern(current, 100))}
          >
            Back to 100%
          </button>
        )}
      </div>

      <div className="guide-controls no-print" role="group" aria-label="Alignment guides">
        <span className="guide-title">Alignment guides</span>
        {GUIDE_IDS.map((id) => (
          <label key={id} className="guide-toggle">
            <input
              type="checkbox"
              checked={activeGuides[id]}
              onChange={(event) =>
                setActiveGuides((current) => ({ ...current, [id]: event.target.checked }))
              }
            />
            {GUIDE_LABELS[id]}
          </label>
        ))}
        {activeGuides.paper && (
          <label className="guide-paper">
            Paper
            <select value={guidePaper} onChange={(event) => setGuidePaper(event.target.value as PaperId)}>
              {PAPER_IDS.map((id) => (
                <option key={id} value={id}>
                  {PAPER_SIZES[id].name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="nudge no-print">
        <div className="line-colour-controls" role="group" aria-label="Overlay colour">
          <span className="line-colour-label">Line colour</span>
          {LINE_COLOUR_PRESETS.map((preset) => {
            const { core, halo } = swatchOf(preset)
            return (
              <button
                key={preset.id}
                type="button"
                aria-label={preset.label}
                aria-pressed={lineColourId === preset.id}
                onClick={() => setLineColourId(preset.id)}
              >
                <span
                  className="line-colour-swatch"
                  style={{ background: core, borderColor: halo }}
                />
                {preset.label}
              </button>
            )
          })}
        </div>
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
        {line && (
          <p className="accuracy-headline">
            {line.lead}
            <strong>{line.measurement}</strong>
            {line.tail}
          </p>
        )}
        {isResized(patternTransform) && (
          <p className="not-one-to-one">
            The pattern is deliberately at {patternTransform.resizePercent}%, so this cast is not
            1:1. The reading above is about the solve, not the resize.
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
