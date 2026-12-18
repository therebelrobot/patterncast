/**
 * Overlay line colour presets.
 *
 * Colour is presentation only. It never feeds the homography, the pattern transform, the nudge or
 * the accuracy figure — a person changing what the line looks like cannot move the line. The
 * choice lives in CastStage's state for the session; nothing here is persisted.
 *
 * A preset is a stack of strokes applied outer first. Most presets are a single stroke; the
 * high-contrast one puts a dark halo under a light core so the line reads on light and dark cloth
 * alike. Every stroke is a line: there is no fill, so the overlay stays line-only.
 */

export interface LineColourStroke {
  /** CSS stroke colour, applied to the canvas. */
  readonly colour: string
  /** Multiplier on the base stroke width from `overlayStrokeWidth`. */
  readonly width: number
}

export interface LineColourPreset {
  readonly id: string
  readonly label: string
  /** Outer strokes first, core last. */
  readonly strokes: readonly LineColourStroke[]
}

export const SATURATED_LINE: LineColourPreset = {
  id: 'saturated',
  label: 'Pink',
  strokes: [{ colour: '#ff2d55', width: 1 }]
}

export const LIGHT_LINE: LineColourPreset = {
  id: 'light',
  label: 'Light',
  strokes: [{ colour: '#fffdf7', width: 1 }]
}

export const DARK_LINE: LineColourPreset = {
  id: 'dark',
  label: 'Dark',
  strokes: [{ colour: '#16161a', width: 1 }]
}

export const HIGH_CONTRAST_LINE: LineColourPreset = {
  id: 'high-contrast',
  label: 'High contrast',
  strokes: [
    { colour: '#16161a', width: 2.5 },
    { colour: '#fffdf7', width: 1 }
  ]
}

/** The shipped pink stays the default: it reads on light and dark cloth and preserves the look. */
export const DEFAULT_LINE_COLOUR = SATURATED_LINE

export const LINE_COLOUR_PRESETS: readonly LineColourPreset[] = [
  SATURATED_LINE,
  LIGHT_LINE,
  DARK_LINE,
  HIGH_CONTRAST_LINE
]

/** An unknown id falls back to the default rather than leaving the overlay with no stroke. */
export function lineColourById(id: string): LineColourPreset {
  return LINE_COLOUR_PRESETS.find((preset) => preset.id === id) ?? DEFAULT_LINE_COLOUR
}

/** The two colours the button swatch shows: the core, ringed by the halo when there is one. */
export function swatchOf(preset: LineColourPreset): { readonly core: string; readonly halo: string } {
  const halo = preset.strokes[0]
  const core = preset.strokes[preset.strokes.length - 1] ?? halo
  if (!halo || !core) return { core: '#ff2d55', halo: '#ff2d55' }
  return { core: core.colour, halo: halo.colour }
}
