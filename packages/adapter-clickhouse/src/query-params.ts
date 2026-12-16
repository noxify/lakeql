import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"

/**
 * Maximum number of query parameters in one request. ClickHouse accepted 998
 * parameters over plain HTTP in measurements; larger requests are rejected
 * before they are sent.
 */
export const MAX_QUERY_PARAMETERS = 998

/** Maximum size of a single string parameter value, in bytes of UTF-8 (128 KiB). */
export const MAX_PARAMETER_BYTES = 131_072

/** Value types the ClickHouse client accepts as a query parameter. */
type NamedParamValue = string | number | boolean | bigint

function pad(value: number, length: number): string {
  return String(value).padStart(length, "0")
}

/** Formats a date as `YYYY-MM-DD hh:mm:ss.fff` in UTC. */
function formatDate(value: Date, index: number): string {
  if (Number.isNaN(value.getTime())) {
    throw new TypeError(`Query parameter ${index} is an invalid Date`)
  }
  const year = value.getUTCFullYear()
  const signedYear = year < 0 ? `-${pad(-year, 6)}` : pad(year, 4)
  return `${signedYear}-${pad(value.getUTCMonth() + 1, 2)}-${pad(value.getUTCDate(), 2)} ${pad(value.getUTCHours(), 2)}:${pad(value.getUTCMinutes(), 2)}:${pad(value.getUTCSeconds(), 2)}.${pad(value.getUTCMilliseconds(), 3)}`
}

/**
 * Converts positional query parameters into the named parameters of the
 * ClickHouse client. The parameter at 1-based position `n` becomes `p<n>`,
 * matching the `{p<n>:Type}` placeholders of the query compiler.
 *
 * `Date` values are sent as `YYYY-MM-DD hh:mm:ss.fff` in UTC, `bigint`
 * values as decimal strings and `DecimalValue` values as their text.
 *
 * @param parameters - Positional parameters of the compiled query.
 * @returns The named parameters, empty when there are none.
 * @throws {DataSourceValidationError} When more than
 *   {@link MAX_QUERY_PARAMETERS} parameters are given or a string value
 *   exceeds {@link MAX_PARAMETER_BYTES}. The message names the limit and the
 *   1-based position, never the value.
 * @throws {TypeError} When a `Date` is invalid or a value has no supported type.
 */
export function toNamedParams(
  parameters: readonly unknown[] | undefined
): Record<string, NamedParamValue> {
  const named: Record<string, NamedParamValue> = {}
  if (parameters === undefined) {
    return named
  }
  if (parameters.length > MAX_QUERY_PARAMETERS) {
    throw new DataSourceValidationError(
      `Query has ${parameters.length} parameters; ClickHouse accepts at most ${MAX_QUERY_PARAMETERS} per request`,
      { field: "parameters" }
    )
  }
  for (const [offset, value] of parameters.entries()) {
    const index = offset + 1
    const key = `p${index}`
    if (value instanceof Date) {
      named[key] = formatDate(value, index)
    } else if (DecimalValue.is(value)) {
      named[key] = value.text
    } else if (typeof value === "bigint") {
      named[key] = value.toString()
    } else if (typeof value === "string") {
      if (Buffer.byteLength(value, "utf-8") > MAX_PARAMETER_BYTES) {
        throw new DataSourceValidationError(
          `Query parameter ${index} exceeds the limit of ${MAX_PARAMETER_BYTES} bytes`,
          { field: "parameters" }
        )
      }
      named[key] = value
    } else if (typeof value === "number" || typeof value === "boolean") {
      named[key] = value
    } else {
      throw new TypeError(`Query parameter ${index} has an unsupported type`)
    }
  }
  return named
}
