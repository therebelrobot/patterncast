/**
 * Minimal types for `js-aruco2`, which ships none.
 *
 * The package is CommonJS: it builds a global `AR` and re-exports it as the default export
 * (`{ AR }`). Only what `client/detect.ts` uses is declared here; the rest is deliberately absent
 * so nothing else reaches into the library directly.
 */
declare module 'js-aruco2' {
  export interface ArUcoCorner {
    x: number
    y: number
  }

  export interface ArUcoMarker {
    id: number
    corners: ArUcoCorner[]
    hammingDistance?: number
  }

  export interface ArUcoImage {
    data: Uint8ClampedArray
    width: number
    height: number
  }

  export class Detector {
    constructor(options?: { dictionaryName?: string; maxHammingDistance?: number })
    detect(image: ArUcoImage): ArUcoMarker[]
  }

  const AR: { Detector: typeof Detector }

  const jsAruco: { AR: typeof AR }
  export default jsAruco
}
