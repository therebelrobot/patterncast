import type { Frame } from './detect'

/**
 * The camera, kept on the device.
 *
 * A live stream from the rear camera feeds a `<video>`; the overlay is a canvas drawn over it. No
 * frame is sent anywhere — there is no upload path in this module or the one that uses it.
 *
 * `getUserMedia` needs a secure context, which is why the dev server is reached through a tunnel
 * (`docs`/README) rather than a bare LAN IP.
 */

export interface CameraHandle {
  readonly stream: MediaStream
  stop: () => void
}

/** Start the rear camera into `video`, and return a handle to stop it. */
export async function startCamera(video: HTMLVideoElement): Promise<CameraHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 1920 },
      height: { ideal: 1080 }
    },
    audio: false
  })

  video.srcObject = stream
  video.muted = true
  video.setAttribute('playsinline', 'true')
  await video.play().catch(() => undefined)

  return {
    stream,
    stop: () => {
      for (const track of stream.getTracks()) track.stop()
      video.srcObject = null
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
