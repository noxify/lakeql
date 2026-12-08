/**
 * Validates the `--amount` flag value.
 *
 * @param value - Parsed flag value.
 * @returns The same value when it is a finite integer >= 1.
 * @throws {Error} When the value is NaN, infinite, fractional, zero or negative.
 */
export function parseAmount(value: number): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Invalid --amount "${value}": expected a positive integer`)
  }
  return value
}
