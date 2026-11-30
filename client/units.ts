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

/** A length in millimetres, written the way the chosen unit reads it. */
export function formatLength(mm: number, unit: UnitSystem = DEFAULT_UNITS): string {
  if (unit === 'metric') return `${trim(mm)} mm`
  return `${trim(mm / INCH_MM)} in`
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

/** A plain number, or a whole number and/or a fraction, as written: `5 5/8`, `3/4`, `5.625`. */
export function parseQuantity(input: string): number | null {
  const cleaned = input
    .toLowerCase()
    .replace(/[\u2019'"]/g, '')
    .replace(/,/g, '.')
    .replace(/\b(?:in|inch|inches|mm|millimet(?:er|re)s?)\b/g, '')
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

  const decimal = Number.parseFloat(cleaned)
  return Number.isFinite(decimal) ? decimal : null
}

function trim(value: number): string {
  return String(Number(value.toFixed(2)))
}
