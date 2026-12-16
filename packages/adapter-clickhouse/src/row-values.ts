/**
 * Row value handling for ClickHouse JSON responses.
 *
 * The adapter asks ClickHouse for 64-bit integers and decimals as bare JSON
 * numbers. JavaScript cannot hold integers beyond 2^53 exactly, so the JSON
 * reviver inspects the source text of every integer and fails loudly instead
 * of returning a rounded value.
 *
 * @module
 */

/**
 * Raised when a response value cannot be represented without loss. Carries a
 * safe message that names the field and never contains the value.
 */
export class ClickHouseValueError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ClickHouseValueError"
  }
}

/** Third argument of a `JSON.parse` reviver; absent from older TS lib typings. */
interface ReviverContext {
  source?: string
}

const INTEGER_SOURCE = /^-?\d+$/u

function reviver(
  key: string,
  value: unknown,
  context?: ReviverContext
): unknown {
  if (typeof value !== "number") {
    return value
  }
  const source = context?.source
  if (source === undefined) {
    throw new Error(
      "The JavaScript runtime does not provide JSON.parse source text access (context.source); the ClickHouse adapter requires Node.js 22 or newer"
    )
  }
  if (INTEGER_SOURCE.test(source) && !Number.isSafeInteger(value)) {
    throw new ClickHouseValueError(
      `ClickHouse returned an integer outside the safe range for field "${key}"`
    )
  }
  return value
}

/**
 * Parses a ClickHouse JSON document and rejects integers outside the safe
 * range of a JavaScript number.
 *
 * Decimals, floats and exponent forms are returned as parsed. `null` stays
 * `null`.
 *
 * @param text - The JSON text of one row.
 * @returns The parsed value.
 * @throws {ClickHouseValueError} When an integer is outside +/-(2^53 - 1).
 *   The message names the field, never the value.
 */
export function parseClickHouseJson(text: string): unknown {
  return JSON.parse(
    text,
    reviver as unknown as Parameters<typeof JSON.parse>[1]
  )
}
