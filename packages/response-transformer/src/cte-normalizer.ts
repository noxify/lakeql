/**
 * Shared factory for the CTE-based {@link ResponseNormalizer} used by SQL
 * adapters.
 *
 * Both the Trino and Fabric adapters drive the same Kysely-based
 * `generateQuery()`, which produces an identical CTE result shape: a
 * `__lakeql_total_records` column from the count CTE propagated to every row via a FULL
 * JOIN, and a `__lakeql_record_present` sentinel that is `null` on the synthetic
 * count-only row and truthy on real data rows. This factory owns that shared
 * decoding; adapters inject only what genuinely differs between them.
 *
 * @module
 */

import type { AdapterName } from "@lakeql/datasource"

import type {
  NormalizedResponse,
  ResponseNormalizationInput,
  ResponseNormalizer,
} from "./normalizer"

/**
 * Column name emitted by the `total_count` CTE and propagated to every result
 * row via the FULL JOIN.
 */
const TOTAL_RECORDS_KEY = "__lakeql_total_records"

/**
 * Sentinel column emitted by the `records` CTE. A `null` value identifies the
 * synthetic count-only row produced by the FULL JOIN when the records CTE is
 * empty; any other value is validated by the adapter-injected predicate.
 */
const RECORD_PRESENT_KEY = "__lakeql_record_present"

/**
 * Validate and extract the total count from a raw `__lakeql_total_records` value.
 *
 * @throws {Error} If the value is absent, non-numeric, negative, non-finite,
 *   non-integral, or above `Number.MAX_SAFE_INTEGER`.
 */
function extractTotalCount(value: unknown): number {
  if (value === undefined || value === null) {
    throw new Error(
      "Malformed count metadata: __lakeql_total_records is absent or null"
    )
  }

  if (typeof value !== "number") {
    throw new TypeError(
      `Malformed count metadata: __lakeql_total_records must be a number, got ${typeof value}`
    )
  }

  if (!Number.isFinite(value)) {
    throw new TypeError(
      `Malformed count metadata: __lakeql_total_records must be finite, got ${String(value)}`
    )
  }

  if (value < 0) {
    throw new RangeError(
      `Malformed count metadata: __lakeql_total_records must be non-negative, got ${value}`
    )
  }

  if (!Number.isInteger(value)) {
    throw new TypeError(
      `Malformed count metadata: __lakeql_total_records must be an integer, got ${value}`
    )
  }

  if (!Number.isSafeInteger(value)) {
    throw new RangeError(
      `Malformed count metadata: __lakeql_total_records must be a safe integer, got ${value}`
    )
  }

  return value
}

/**
 * Largest absolute millisecond value a JavaScript `Date` can represent
 * (about year 275760).
 */
const MAX_DATE_MILLISECONDS = 8.64e15

/**
 * Validate and convert a date-field value from seconds to milliseconds.
 *
 * A value whose millisecond result lies outside the range of a JavaScript
 * `Date` (`+/-8.64e15`) becomes `null` on purpose, so one unrepresentable
 * stored value never fails the whole response. Values exactly at the range
 * limits are kept.
 *
 * @returns The value multiplied by 1000, or `null` if the input is `null` or
 *   the result is outside the valid date range.
 * @throws {Error} If the value is non-numeric or non-finite.
 */
function convertDateValue(value: unknown, fieldName: string): unknown {
  if (value === null) {
    return null
  }

  if (typeof value !== "number") {
    throw new TypeError(
      `Invalid date field "${fieldName}": expected a finite number, got ${typeof value}`
    )
  }

  if (!Number.isFinite(value)) {
    throw new TypeError(
      `Invalid date field "${fieldName}": expected a finite number, got ${String(value)}`
    )
  }

  const milliseconds = value * 1000
  return Math.abs(milliseconds) > MAX_DATE_MILLISECONDS ? null : milliseconds
}

/**
 * Validate that a response entry is a non-null plain object suitable for
 * property access.
 *
 * @throws {Error} If the entry is not a non-null plain object.
 */
function assertRowObject(
  entry: unknown,
  index: number,
  isPlainObject: (value: unknown) => boolean
): Record<string, unknown> {
  if (!isPlainObject(entry)) {
    throw new Error(
      `Malformed adapter response: row at index ${index} must be a non-null plain object, got ${entry === null ? "null" : typeof entry}`
    )
  }
  return entry as Record<string, unknown>
}

/**
 * Options for {@link createCteResponseNormalizer}.
 */
export interface CteResponseNormalizerOptions {
  /** Open identifier of the adapter that owns this normalizer. */
  adapterName: AdapterName
  /**
   * Predicate deciding whether a non-null sentinel value marks a real data
   * row. This is adapter-specific and MUST stay injected: Trino accepts only
   * the boolean `true`, while Fabric's TDS driver returns `1`. Widening one
   * adapter's predicate to the other's would change validation behavior.
   */
  isPresentSentinel: (value: unknown) => boolean
  /**
   * Human-readable description of the accepted sentinel values, used in the
   * error thrown for an invalid sentinel (e.g. `"true"` or `"true/1"`).
   */
  acceptedSentinelDescription: string
  /**
   * Strict plain-object guard. Injected because each adapter already ships its
   * own (identical) implementation; passing it keeps this package free of a
   * dependency on either adapter's `sql-helpers`.
   */
  isPlainObject: (value: unknown) => boolean
  /**
   * Prefix of the alias under which the query selects a decimal column as text
   * (the `DECIMAL_TEXT_ALIAS_PREFIX` of `@lakeql/query-builder`). When set, the
   * normalizer copies every other key first, then each prefixed key under its
   * name without the prefix. The text therefore replaces a raw column of the
   * same name that the query kept for sorting.
   */
  textAliasPrefix?: string
}

/**
 * Creates a {@link ResponseNormalizer} for the shared CTE query shape.
 *
 * The returned normalizer extracts and validates `__lakeql_total_records`, drops the
 * synthetic count-only row and the internal metadata columns, converts date
 * fields from seconds to milliseconds, and preserves all other values. Date
 * fields are the root `DateTime` fields of the field map. A date outside the
 * range of a JavaScript `Date` becomes `null`. The only adapter-specific
 * behavior is the sentinel predicate.
 *
 * @param options - Adapter name, sentinel predicate and description, and the
 *   plain-object guard.
 * @returns A normalizer implementing the neutral {@link ResponseNormalizer}.
 */
export function createCteResponseNormalizer(
  options: CteResponseNormalizerOptions
): ResponseNormalizer {
  const {
    adapterName,
    isPresentSentinel,
    acceptedSentinelDescription,
    isPlainObject,
    textAliasPrefix,
  } = options
  const isTextAlias = (key: string): boolean =>
    textAliasPrefix !== undefined && key.startsWith(textAliasPrefix)

  return {
    adapterName,

    normalize<T>(input: ResponseNormalizationInput): NormalizedResponse<T> {
      const { response, fields } = input

      if (response.length === 0) {
        return { totalCount: 0, data: [] }
      }

      const firstRow = assertRowObject(response[0], 0, isPlainObject)
      const totalCount = extractTotalCount(firstRow[TOTAL_RECORDS_KEY])

      const dateColumns = new Set(
        fields
          .filter((node) => node.type === "DateTime")
          .map((node) => node.column)
      )

      const data: T[] = []

      let rowIndex = 0
      for (const raw of response) {
        const row = assertRowObject(raw, rowIndex, isPlainObject)
        rowIndex += 1

        const sentinel = row[RECORD_PRESENT_KEY]

        // Synthetic count-only row: sentinel is exactly null.
        if (sentinel === null) {
          continue
        }

        // Real data row: the adapter's predicate decides what is acceptable.
        if (!isPresentSentinel(sentinel)) {
          throw new Error(
            `Malformed adapter response: "${RECORD_PRESENT_KEY}" must be ${acceptedSentinelDescription} for data rows or null for synthetic rows, got ${typeof sentinel === "string" ? `"${sentinel}"` : String(sentinel)}`
          )
        }

        const output: Record<string, unknown> = {}
        // Own-property definition: a column named `__proto__` must not hit
        // the prototype setter.
        const define = (key: string, value: unknown): void => {
          Object.defineProperty(output, key, {
            configurable: true,
            enumerable: true,
            value,
            writable: true,
          })
        }
        const keys = Object.keys(row)
        for (const key of keys) {
          if (
            key === TOTAL_RECORDS_KEY ||
            key === RECORD_PRESENT_KEY ||
            isTextAlias(key)
          ) {
            continue
          }
          define(
            key,
            dateColumns.has(key) ? convertDateValue(row[key], key) : row[key]
          )
        }
        // The decimal text replaces a raw column of the same name.
        for (const key of keys) {
          if (isTextAlias(key) && textAliasPrefix !== undefined) {
            define(key.slice(textAliasPrefix.length), row[key])
          }
        }
        data.push(output as T)
      }

      return { totalCount, data }
    },
  }
}
