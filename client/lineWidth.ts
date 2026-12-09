export const DEFAULT_LINE_THICKNESS = 1
export const MIN_LINE_THICKNESS = 0.5
export const MAX_LINE_THICKNESS = 4

export function overlayStrokeWidth(frameWidth: number, thickness: number): number {
  return Math.max(1, frameWidth / 900) * thickness
}
