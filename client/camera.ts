import type { Frame } from './detect'

/**
 * The camera, kept on the device.
 *
 * A live stream from a chosen camera feeds a `<video>`; the overlay is a canvas drawn over it. No
 * frame is sent anywhere — there is no upload path in this module or the one that uses it.
 *
 * `getUserMedia` needs a secure context, which is why the dev server is reached through a tunnel
 * (`docs`/README) rather than a bare LAN IP.
 */

export interface CameraHandle {
  readonly stream: MediaStream
  /** Stop this stream's tracks. It does **not** detach the video — the caller owns `srcObject`. */
  stop: () => void
}

export interface CameraDevice {
  readonly deviceId: string
  readonly label: string
}

/** The cameras the browser will offer. Labels are only populated after permission is granted. */
export async function listCameras(): Promise<CameraDevice[]> {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((device) => device.kind === 'videoinput')
    .map((device, index) => ({
      deviceId: device.deviceId,
      label: device.label || `Camera ${index + 1}`
    }))
}

/**
 * Start a camera into `video`, and return a handle to stop it.
 *
 * With no `deviceId`, the rear camera is preferred; with one, that exact camera is used. The
 * caller is responsible for clearing `video.srcObject` — stopping the handle only ends the tracks,
 * so a superseded start cannot blank a newer stream (which is exactly what a React StrictMode
 * double-mount used to do).
 */
export async function startCamera(video: HTMLVideoElement, deviceId?: string): Promise<CameraHandle> {
  const videoConstraints: MediaTrackConstraints = deviceId
    ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
    : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }

  const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false })

  video.srcObject = stream
  video.muted = true
  // iOS needs these at the element level, or the stream shows a black frame.
  video.setAttribute('playsinline', 'true')
  video.setAttribute('webkit-playsinline', 'true')
  video.setAttribute('autoplay', 'true')
  await video.play().catch(() => undefined)

  return {
    stream,
    stop: () => {
      for (const track of stream.getTracks()) track.stop()
    }
  }
}

/**
 * Copy the current video frame into `canvas` and return it as pixels for detection.
 *
 * The canvas is sized by the caller — detection runs on a downscaled copy, so the frame is small
 * and the corners come back in the small frame's coordinates.
 */
export function captureFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): Frame | null {
  if (video.videoWidth === 0 || video.videoHeight === 0) return null
  const context = canvas.getContext('2d')
  if (!context) return null
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  return { data: image.data, width: image.width, height: image.height }
}
