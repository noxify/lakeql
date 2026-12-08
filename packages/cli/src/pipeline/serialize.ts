import { deepSortKeys } from "@lakeql/schema-generator/json-schema"

/**
 * Deterministic JSON serializer that produces byte-identical output
 * for the same logical input regardless of key insertion order.
 *
 * Key sorting is `deepSortKeys` from `@lakeql/schema-generator/json-schema`.
 *
 * Output guarantees:
 * - Recursively sorted keys (lexicographic) at all nesting levels
 * - 2-space indentation
 * - LF line endings exclusively (no \r\n)
 * - Single trailing newline character
 */

/**
 * Produces deterministic JSON with:
 * - Recursively sorted keys at all levels (lexicographic order)
 * - 2-space indentation
 * - LF (`\n`) line endings exclusively (no `\r\n`)
 * - Single trailing newline character
 *
 * @throws {TypeError} When the value has no JSON representation (for example
 *   `undefined`, a function, or a symbol).
 */
export function serializeDeterministic(value: unknown): string {
  const sorted = deepSortKeys(value)
  const json: string | undefined = JSON.stringify(sorted, null, 2)
  if (json === undefined) {
    throw new TypeError("value is not JSON-serializable")
  }

  // Ensure LF line endings (replace any \r\n with \n)
  const normalized = json.replaceAll("\r\n", "\n")

  // Add single trailing newline
  return `${normalized}\n`
}
