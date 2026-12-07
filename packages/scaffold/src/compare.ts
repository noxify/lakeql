/**
 * String comparison helpers for deterministic output order.
 *
 * @module
 */

/**
 * Compares two strings by UTF-16 code unit. Unlike `localeCompare`, the result
 * does not depend on the process locale, so generated files are identical on
 * every machine.
 */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) {
    return -1
  }
  return a > b ? 1 : 0
}
