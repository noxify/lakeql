import {
  DataSourceValidationError,
  DecimalValue,
  fitDecimal,
} from "@lakeql/datasource"

import type { JsonSchema } from "./converter"
import { parseISODate } from "./iso-date"

/**
 * Resolves the effective type from a JSON Schema, handling union types
 * (e.g. `["string", "null"]`) by returning the first non-null type.
 */
export function resolveType(schema: JsonSchema): string {
  if (!schema.type) {
    return "unknown"
  }
  if (Array.isArray(schema.type)) {
    return schema.type.find((t) => t !== "null") ?? "unknown"
  }
  return schema.type
}

/**
 * Reads an own property of `record`; a name that only exists on the prototype
 * chain (`toString`, `constructor`) counts as absent.
 */
function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined
}
/**
 * Coerces a single JSON value to the representation expected by the Parquet
 * writer, according to its field schema.
 *
 * Conversions:
 * - `date-time` string → `Date`, strict ISO 8601; a datetime without an
 *   offset is read as UTC
 * - `Date` in a `format: "date"` string column → `YYYY-MM-DD` in UTC
 * - a string with a lone surrogate is rejected
 * - `decimal` string → the unscaled `bigint` of the value (digits without the
 *   point, up to the scale); accepts a `DecimalValue` or decimal text, never a
 *   number, and rejects more fraction or integer digits than the column holds
 * - `integer` → `BigInt`; accepts a safe integer, a `bigint` or a decimal
 *   integer string (`-?\d+`), nothing else, and only within -2^63 to 2^63-1
 * - `object` → recursively coerced record; accepts a plain object only
 * - `array` → element-wise coerced array (per `items` schema); accepts an
 *   array only
 * - `null`/`undefined` → `null`
 * - everything else → passed through unchanged
 *
 * @param value - The value to coerce.
 * @param schema - The field schema.
 * @param path - Column names from the top-level column down, for errors.
 * @throws {DataSourceValidationError} When a `date-time` string is not a valid
 *   ISO 8601 datetime, a `Date` in a `date` column is invalid, a string
 *   contains a lone surrogate, or a value does not fit an `integer` (also one
 *   outside the 64-bit range), `object` or `array` column; the message and `field` name the dotted column path.
 *   A value is never changed silently.
 */
export function coerceValue(
  value: unknown,
  schema: JsonSchema,
  path: readonly string[] = []
): unknown {
  if (value === null || value === undefined) {
    return null
  }

  switch (resolveType(schema)) {
    case "string": {
      return coerceString(value, schema, path)
    }
    case "integer": {
      return coerceInteger(value, path)
    }
    case "object": {
      if (!isPlainObject(value)) {
        throw invalidValue(path, "an object")
      }
      return coerceObject(value, schema, path)
    }
    case "array": {
      if (!Array.isArray(value)) {
        throw invalidValue(path, "an array")
      }
      return coerceArray(value, schema, path)
    }
    default: {
      return value
    }
  }
}

const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n
/**
 * Coerces a value of an integer column to a `BigInt` and checks that it fits
 * the 64-bit signed integer of the Parquet column.
 */
function coerceInteger(value: unknown, path: readonly string[]): bigint {
  let integer: bigint
  if (typeof value === "bigint") {
    integer = value
  } else if (typeof value === "number" && Number.isSafeInteger(value)) {
    integer = BigInt(value)
  } else if (typeof value === "string" && /^-?\d+$/u.test(value)) {
    integer = BigInt(value)
  } else {
    throw invalidValue(path, "an integer")
  }
  if (integer < INT64_MIN || integer > INT64_MAX) {
    throw invalidValue(path, "an integer from -2^63 to 2^63-1")
  }
  return integer
}

/** Whether `value` is an object literal or a null-prototype object. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false
  }
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Coerces a value of a string column per its `format`. */
function coerceString(
  value: unknown,
  schema: JsonSchema,
  path: readonly string[]
): unknown {
  if (schema.format === "date-time") {
    if (typeof value !== "string") {
      return new Date(value as Date)
    }
    const date = parseISODate(value)
    if (date === null) {
      throw invalidValue(path, "an ISO 8601 date-time")
    }
    return date
  }
  if (schema.format === "decimal") {
    return coerceDecimal(value, schema, path)
  }
  if (schema.format === "date" && value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw invalidValue(path, "a valid date")
    }
    return value.toISOString().slice(0, 10)
  }
  if (typeof value === "string" && !isWellFormed(value)) {
    throw invalidValue(path, "text without a lone surrogate")
  }
  return value
}
/**
 * Coerces a value of a decimal column to the unscaled `bigint` of its Parquet
 * `DECIMAL`: the digits without the point, with zeros up to the scale. Only a
 * `DecimalValue` or decimal text is accepted, never a number (it may already
 * be rounded). Nothing is rounded: a value with more fraction digits or more
 * integer digits than the column is an error.
 */
function coerceDecimal(
  value: unknown,
  schema: JsonSchema,
  path: readonly string[]
): bigint {
  const { precision, scale } = schema
  if (precision === undefined || scale === undefined) {
    throw invalidValue(path, "a decimal column with precision and scale")
  }
  if (typeof value !== "string" && !DecimalValue.is(value)) {
    throw invalidValue(path, "a decimal as text")
  }
  const fit = fitDecimal(value, precision, scale)
  if (fit.ok) {
    return fit.unscaled
  }
  switch (fit.reason) {
    case "scale": {
      throw invalidValue(path, `at most ${scale} fractional digits`)
    }
    case "precision": {
      throw invalidValue(path, `at most ${precision - scale} integer digits`)
    }
    default: {
      throw invalidValue(path, "a decimal as text")
    }
  }
}
/** Whether `value` has no lone surrogate. */
function isWellFormed(value: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(
    value
  )
}

/** Builds the error for a value that does not fit its column; the value is not echoed. */
function invalidValue(
  path: readonly string[],
  expected: string
): DataSourceValidationError {
  const column = path.join(".")
  return new DataSourceValidationError(
    `Cannot write column "${column}": expected ${expected}`,
    { field: column }
  )
}

/**
 * Recursively coerces the fields of a nested object per its schema properties.
 */
function coerceObject(
  value: Record<string, unknown>,
  schema: JsonSchema,
  path: readonly string[]
): Record<string, unknown> {
  const properties = schema.properties ?? {}
  return Object.fromEntries(
    Object.entries(properties).map(([key, subSchema]) => [
      key,
      coerceValue(ownValue(value, key), subSchema, [...path, key]),
    ])
  )
}

/**
 * Coerces each element of an array per the array's `items` schema.
 */
function coerceArray(
  value: unknown[],
  schema: JsonSchema,
  path: readonly string[]
): unknown[] {
  const itemsSchema = schema.items
  if (!itemsSchema) {
    return value
  }
  return value.map((item) => coerceValue(item, itemsSchema, path))
}

/**
 * Transforms one record into the Parquet-writer representation by coercing
 * each top-level property per the schema.
 *
 * @param record - The source record.
 * @param jsonSchema - The object schema describing the record's properties.
 * @returns A new record with coerced values.
 */
export function transformRecord(
  record: Record<string, unknown>,
  jsonSchema: JsonSchema
): Record<string, unknown> {
  const properties = jsonSchema.properties ?? {}
  return Object.fromEntries(
    Object.entries(properties).map(([name, fieldSchema]) => [
      name,
      coerceValue(ownValue(record, name), fieldSchema, [name]),
    ])
  )
}

/**
 * Lazily transforms records one at a time, yielding each coerced record.
 *
 * Keeping this a generator bounds peak memory: only one transformed record
 * exists at a time, which lets the caller stream row groups.
 *
 * @param records - The source records.
 * @param jsonSchema - The object schema describing each record.
 * @throws {DataSourceValidationError} As {@link coerceValue}; the message is
 *   prefixed with the zero-based row index.
 * @yields {Record<string, unknown>} Each record coerced to the Parquet-writer representation.
 */
export function* transformRows(
  records: readonly Record<string, unknown>[],
  jsonSchema: JsonSchema
): Generator<Record<string, unknown>> {
  let row = 0
  for (const record of records) {
    let transformed: Record<string, unknown>
    try {
      transformed = transformRecord(record, jsonSchema)
    } catch (error) {
      if (error instanceof DataSourceValidationError) {
        throw new DataSourceValidationError(`Row ${row}: ${error.message}`, {
          field: error.field,
          cause: error,
        })
      }
      throw error
    }
    yield transformed
    row += 1
  }
}
