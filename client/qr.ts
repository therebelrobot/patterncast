import { encode } from 'uqr'

/**
 * A QR code as one SVG path.
 *
 * The app draws it itself rather than rendering a third party's SVG string, so the markup is ours
 * and the module is one unit wide. The quiet zone is CSS padding — a scanner needs four white
 * modules around the code, and the wrapper provides them at any size.
 */

export interface QrPath {
  /** The code's width and height in modules. */
  size: number
  /** `d` for a `<path>` in a `0 0 size size` viewBox. */
  path: string
}

export function qrPath(text: string): QrPath | null {
  try {
    // 'M' recovers 15% of the code, which is enough for a phone screen at an angle in a workroom.
    const { data, size } = encode(text, { ecc: 'M', border: 0 })
    let path = ''
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (data[y]?.[x]) path += `M${x} ${y}h1v1h-1z`
      }
    }
    return { size, path }
  } catch {
    return null
  }
}
