import { useEffect, useRef, useState } from 'react'
import { captureFrame, listCameras, startCamera, type CameraDevice } from '../camera'
import { detectFiducial } from '../detect'
import { NO_NUDGE, type Homography, type Nudge, type Point } from '../homography'
import { accuracyOf, type Accuracy } from '../accuracy'
import { overlayHomography, warpPaths } from '../overlay'
import type { Pattern } from '../pattern'
import { FIDUCIAL_ID, FIDUCIAL_SIZE_MM } from '../sheet'
import { pathFromCommands } from '../renderOutline'

/** Detection runs on a downscaled copy: full resolution is wasted on a marker and slow on a phone. */
const DETECT_WIDTH = 640
const DETECT_INTERVAL_MS = 120

/** How much each detection pulls the tracked corners toward the new ones, so the overlay glides. */
const TRACK_SMOOTHING = 0.4

const OVERLAY_COLOUR = '#ff2d55'

type Status = 'starting' | 'no-marker' | 'tracking' | 'error'

/**
 * The cast view: a live camera picture with the line-only pattern drawn on top at 1:1, locked to
 * the calibration sheet's marker.
 *
 * Nothing leaves the device — the stream feeds a `<video>`, detection reads pixels from a canvas,
 * and the overlay is drawn locally. See `overlay.ts` for the geometry and `detect.ts` for the
 * marker.
 */
export function CameraScreen({ pattern }: { readonly pattern: Pattern | null }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const cornersRef = useRef<readonly Point[] | null>(null)
  const nudgeRef = useRef<Nudge>(NO_NUDGE)

  const [nudge, setNudge] = useState<Nudge>(NO_NUDGE)
  const [status, setStatus] = useState<Status>('starting')
  const [accuracy, setAccuracy] = useState<Accuracy | null>(null)
  const [devices, setDevices] = useState<readonly CameraDevice[]>([])
  const [deviceId, setDeviceId] = useState<string | undefined>(undefined)

  useEffect(() => {
    nudgeRef.current = nudge
  }, [nudge])

  // Start the chosen camera, size the overlay to the video, and stop the stream on the way out.
  // Stopping only ends the tracks; the srcObject is cleared here and only if it is still ours, so
  // a superseded start (React StrictMode mounts us twice) cannot blank the live stream.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    let current: MediaStream | null = null

    const onMetadata = (): void => {
      const overlay = overlayRef.current
      if (overlay) {
        overlay.width = video.videoWidth
        overlay.height = video.videoHeight
      }
    }
    video.addEventListener('loadedmetadata', onMetadata)

    startCamera(video, deviceId)
      .then((handle) => {
        if (cancelled) {
          handle.stop()
          return undefined
        }
        current = handle.stream
        setStatus('no-marker')
        return listCameras()
      })
      .then((cameras) => {
        if (cameras && !cancelled) setDevices(cameras)
      })
      .catch(() => {
        if (!cancelled) setStatus('error')
      })

    return () => {
      cancelled = true
      video.removeEventListener('loadedmetadata', onMetadata)
      if (current) {
        for (const track of current.getTracks()) track.stop()
        if (video.srcObject === current) video.srcObject = null
      }
    }
  }, [deviceId])

  // Detection: read a downscaled frame, find the marker, keep its corners.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const canvas = document.createElement('canvas')

    const tick = (): void => {
      if (video.videoWidth === 0) return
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
        setStatus((value) => (value === 'error' ? value : 'no-marker'))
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
      setAccuracy(accuracyOf(corners, FIDUCIAL_SIZE_MM))
    }

    const id = window.setInterval(tick, DETECT_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [])

  // Redraw the overlay as fast as the display allows, from the latest corners and nudge.
  useEffect(() => {
    let frame = 0
    const draw = (): void => {
      frame = requestAnimationFrame(draw)
      const canvas = overlayRef.current
      const context = canvas?.getContext('2d')
      if (!canvas || !context) return

      context.clearRect(0, 0, canvas.width, canvas.height)
      const corners = cornersRef.current
      if (!corners || !pattern) return

      const transform: Homography | null = overlayHomography({
        detected: corners,
        markerMm: FIDUCIAL_SIZE_MM,
        mmPerPx: pattern.page.widthMm / pattern.page.widthPx,
        nudge: nudgeRef.current
      })
      if (!transform) return

      context.strokeStyle = OVERLAY_COLOUR
      // Width tracks the display. Making it adjustable from here is #18.
      context.lineWidth = Math.max(1, canvas.width / 900)
      context.lineJoin = 'round'
      context.lineCap = 'round'
      for (const warped of warpPaths(pattern.page.paths, transform)) {
        context.stroke(pathFromCommands(warped.commands))
      }
    }

    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [pattern])

  return (
    <section className="cast">
      <div className="stage">
        <video ref={videoRef} className="camera" autoPlay playsInline muted />
        <canvas ref={overlayRef} className="overlay" aria-hidden="true" />
        {status !== 'tracking' && (
          <p className="stage-status">
            {status === 'starting' && 'Starting the camera…'}
            {status === 'no-marker' && 'Point the camera at the calibration sheet.'}
            {status === 'error' && 'No camera. This needs a secure (https) context.'}
          </p>
        )}
      </div>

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

      <div className="nudge no-print">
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
            Marker reads at <strong>{accuracy.pxPerMm.toFixed(1)} px/mm</strong> — good to about{' '}
            <strong>±{accuracy.errorMm.toFixed(1)} mm</strong> at the marker
            {accuracy.verdict === 'coarse' ? '. Move closer: too coarse to cut against.' : '.'}
          </p>
        )}
        <p className="caveat">
          The overlay assumes a <strong>flat surface</strong> — error grows away from the marker,
          and a draped or curved cloth breaks it outright. It also assumes the sheet printed true
          size (the <strong>Calibrate</strong> tab compensates). A cutting guide, not a replacement
          for a printed pattern where millimetres matter.
        </p>
      </div>
    </section>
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
