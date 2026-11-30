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

function trim(value: number): string {
  return String(Number(value.toFixed(2)))
}
