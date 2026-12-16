/**
 * JSON reviver that keeps 64-bit integers exact.
 *
 * `response.json()` reads every JSON number as a double, so a Trino `bigint`
 * above 2^53 is rounded without an error. {@link parseTrinoJson} reads the
 * source text of each number instead and returns a `bigint` for an integer
 * outside the safe range. This needs `context.source` of `JSON.parse`
 * (Node.js 24 or newer).
 *
 * @module
 */
/** Third argument of a `JSON.parse` reviver; absent from older TS lib typings. */
interface ReviverContext {
  source?: string
}
const INTEGER_SOURCE = /^-?\d+$/u
/**
 * The reviver of {@link parseTrinoJson}. Exported so a runtime without
 * `context.source` can be simulated in tests; not part of the package API.
 *
 * @throws {Error} When `context.source` is missing for a number.
 */
export function trinoJsonReviver(
  _key: string,
  value: unknown,
  context?: ReviverContext
): unknown {
  if (typeof value !== "number") {
    return value
  }
  const source = context?.source
  if (source === undefined) {
    throw new Error(
      "The JavaScript runtime does not provide JSON.parse source text access (context.source); @lakeql/trino-client requires Node.js 24 or newer"
    )
  }
  if (INTEGER_SOURCE.test(source) && !Number.isSafeInteger(value)) {
    return BigInt(source)
  }
  return value
}
/**
 * Parses a Trino JSON response. An integer outside ±(2^53 - 1) is returned as
 * a `bigint`, exactly; safe integers, decimals and exponent forms stay
 * numbers. Strings, `null` and structure are unchanged.
 *
 * @param text - The JSON text of one response.
 * @returns The parsed value.
 * @throws {SyntaxError} When the text is not valid JSON.
 * @throws {Error} When the runtime does not provide the source text of a
 *   number (`context.source`, Node.js 24 or newer). A number is never rounded
 *   silently.
 */
export function parseTrinoJson(text: string): unknown {
  return JSON.parse(
    text,
    trinoJsonReviver as unknown as Parameters<typeof JSON.parse>[1]
  )
}
