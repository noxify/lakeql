/**
 * Adapter-owned ClickHouse SQL rendering helpers for identifier quoting.
 *
 * @module
 */
import { quoteQualified, rejectControlChars } from "@lakeql/datasource"

export { isPlainObject } from "@lakeql/datasource"

/**
 * Quote a single SQL identifier segment for ClickHouse.
 *
 * The input is treated as exactly one identifier segment. Dots are kept as
 * part of the segment. ClickHouse evaluates backslash escapes inside quoted
 * identifiers, so both `"` and `\` are escaped by doubling them before the
 * result is wrapped in double quotes.
 *
 * @param segment - The raw identifier segment to quote.
 * @returns The safely double-quoted identifier string.
 * @throws {Error} If `segment` is empty or contains C0/C1 control characters.
 *
 * @example
 * ```ts
 * quoteIdentifier("order_id") // => '"order_id"'
 * quoteIdentifier('a"b') // => '"a""b"'
 * quoteIdentifier("a\\") // => '"a\\\\"'
 * ```
 */
export function quoteIdentifier(segment: string): string {
  if (segment.length === 0) {
    throw new Error("Identifier segment must not be empty")
  }
  rejectControlChars(segment, "Identifier segment")
  return `"${segment.replaceAll("\\", "\\\\").replaceAll('"', '""')}"`
}

/**
 * Quote a qualified ClickHouse identifier composed of one or more segments.
 *
 * Applies {@link quoteIdentifier} to each segment and joins them with dots.
 *
 * @param segments - One or more raw identifier segments (for example schema and table).
 * @returns The safely quoted qualified identifier string.
 * @throws {Error} If no segments are provided, or if any segment is invalid.
 */
export function quoteQualifiedIdentifier(...segments: string[]): string {
  return quoteQualified(quoteIdentifier, ...segments)
}
