/**
 * Lowercases only the ASCII letters `A-Z` of a string.
 *
 * Unlike `String.prototype.toLowerCase`, this never maps a non-ASCII character
 * onto another one (for example the Kelvin sign U+212A onto `k`), so user names
 * that are distinct principals stay distinct.
 *
 * @param value - The string to lowercase.
 * @returns The string with `A-Z` replaced by `a-z` and everything else unchanged.
 */
export function asciiLowerCase(value: string): string {
  // The pattern only matches A-Z, for which toLowerCase is a plain ASCII map.
  return value.replaceAll(/[A-Z]/gu, (char) => char.toLowerCase())
}
