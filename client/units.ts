/**
 * The unit system a person reads measurements in, and the one way to format a length.
 *
 * **Imperial is the default.** Sewing is a trade that still works in inches, and the ruler on
 * the wall is usually an imperial one — which is the ruler the calibration sheet has to be
 * checked against. Defaulting to metric makes that check impossible for most people, so the
 * default lives here, in one place, and `test/units.test.ts` fails if it ever changes.
 *
 * Every length the app shows goes through `formatLength`, so no surface can print "mm" while the
 * app is set to inches.
 */

export type UnitSystem = 'imperial' | 'metric'

export const DEFAULT_UNITS: UnitSystem = 'imperial'

export const UNIT_SYSTEMS: readonly UnitSystem[] = ['imperial', 'metric']

export const UNIT_LABELS: Readonly<Record<UnitSystem, string>> = {
  imperial: 'Inches',
  metric: 'Metric'
}

export const INCH_MM = 25.4

/** The numeric part of a length in millimetres, in the chosen unit, with no suffix. */
export function formatQuantity(mm: number, unit: UnitSystem = DEFAULT_UNITS): string {
  return trim(unit === 'metric' ? mm : mm / INCH_MM)
}

/** A length in millimetres, written the way the chosen unit reads it. */
export function formatLength(mm: number, unit: UnitSystem = DEFAULT_UNITS): string {
  return `${formatQuantity(mm, unit)} ${unit === 'metric' ? 'mm' : 'in'}`
}

/**
 * Read a length a person typed into millimetres, or null if it is not usable.
 *
 * Imperial allows fractions, because that is how a ruler is marked and how people write down what
 * they measured: `5 5/8`, `5-5/8`, `5 5/8 in` and `5.625` all mean the same length. A plain
 * decimal is fine in either unit.
 */
export function parseLength(input: string, unit: UnitSystem = DEFAULT_UNITS): number | null {
  const quantity = parseQuantity(input)
  if (quantity === null) return null
  return unit === 'imperial' ? quantity * INCH_MM : quantity
}

/**
 * Re-express a length already typed in one unit when the person changes units.
 *
 * A field is a string while it is being edited, so it cannot know which unit its text was written
 * in. Left alone, `5 5/8` typed against inches becomes 5.625 mm the moment the suffix says mm.
 * Parse it in the *old* unit and write it back in the new one; an unusable or empty entry stays
 * exactly as typed so a half-finished measurement is never turned into a different valid one.
 */
export function convertLength(input: string, from: UnitSystem, to: UnitSystem): string {
  if (from === to) return input
  const mm = parseLength(input, from)
  return mm === null ? input : formatQuantity(mm, to)
}

/** A plain number, or a whole number and/or a fraction, as written: `5 5/8`, `3/4`, `5.625`. */
export function parseQuantity(input: string): number | null {
  const cleaned = input
    .toLowerCase()
    .replace(/[\u2019'"]/g, '')
    .replace(/,/g, '.')
    .replace(/(?:in|inch|inches|mm|millimet(?:er|re)s?)\b/g, '')
    .trim()
  if (!cleaned) return null

  const mixed = cleaned.match(/^(\d+)\s*[-\s]\s*(\d+)\s*\/\s*(\d+)$/)
  if (mixed) {
    const [, whole = '0', numerator = '0', denominator = '1'] = mixed
    const den = Number(denominator)
    if (den === 0) return null
    return Number(whole) + Number(numerator) / den
  }

  const fraction = cleaned.match(/^(\d+)\s*\/\s*(\d+)$/)
  if (fraction) {
    const [, numerator = '0', denominator = '1'] = fraction
    const den = Number(denominator)
    if (den === 0) return null
    return Number(numerator) / den
  }

  // A stray slash is a typo, not a number: refuse it rather than reading the part before it.
  if (cleaned.includes('/')) return null

  // A field is text so a fractional inch can be typed, so the numeric form must be read whole:
  // `parseFloat` would accept the "5" in "5abc" and turn a typo into a real measurement.
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.exec(cleaned)
  if (!decimal) return null
  const value = Number(decimal[0])
  return Number.isFinite(value) ? value : null
}

function trim(value: number): string {
  return String(Number(value.toFixed(2)))
}
