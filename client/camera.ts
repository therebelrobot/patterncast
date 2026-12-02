import type { Frame } from './detect'

/**
 * The camera, kept on the device.
 *
 * A live stream is opened here and handed to a `<video>` by the stage that renders it. This module
 * only acquires and releases tracks: it does not know whether the picture is being shown locally
 * (single-device cast) or sent to another device (the rig), and it has no upload path of its own.
 *
 * `getUserMedia` needs a secure context, which is why the dev server is reached through a tunnel
 * (README) rather than a bare LAN IP.
 */

export interface CameraHandle {
  readonly stream: MediaStream
  /** Stop this stream's tracks. It does **not** detach any video — the caller owns `srcObject`. */
  stop: () => void
}

export interface CameraDevice {
  readonly deviceId: string
  readonly label: string
}

export interface CameraOptions {
  readonly deviceId?: string
  /** Ideal capture size. The local cast wants detail; the rig sends it over a link, so it wants less. */
  readonly width?: number
  readonly height?: number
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
 * Open a camera and return a handle to stop it.
 *
 * With no `deviceId`, the rear camera is preferred; with one, that exact camera is used. The caller
 * attaches `stream` to a video and stops the handle when it is done.
 */
export async function openCamera(options: CameraOptions = {}): Promise<CameraHandle> {
  const width = options.width ?? 1920
  const height = options.height ?? 1080
  const videoConstraints: MediaTrackConstraints = options.deviceId
    ? { deviceId: { exact: options.deviceId }, width: { ideal: width }, height: { ideal: height } }
    : { facingMode: { ideal: 'environment' }, width: { ideal: width }, height: { ideal: height } }

  const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false })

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
