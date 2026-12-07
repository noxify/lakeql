import { DataSourceValidationError } from "@lakeql/datasource"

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
 * - `integer` → `BigInt`
 * - `object` → recursively coerced record
 * - `array` → element-wise coerced array (per `items` schema)
 * - `null`/`undefined` → `null`
 * - everything else → passed through unchanged
 *
 * @param value - The value to coerce.
 * @param schema - The field schema.
 * @param path - Column names from the top-level column down, for errors.
 * @throws {DataSourceValidationError} When a `date-time` string is not a valid
 *   ISO 8601 datetime, a `Date` in a `date` column is invalid, or a string
 *   contains a lone surrogate; the message
 *   and `field` name the dotted column path.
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
      return BigInt(value as number | string)
    }
    case "object": {
      return coerceObject(value as Record<string, unknown>, schema, path)
    }
    case "array": {
      return coerceArray(value as unknown[], schema, path)
    }
    default: {
      return value
    }
  }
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
 * @yields {Record<string, unknown>} Each record coerced to the Parquet-writer representation.
 */
export function* transformRows(
  records: readonly Record<string, unknown>[],
  jsonSchema: JsonSchema
): Generator<Record<string, unknown>> {
  for (const record of records) {
    yield transformRecord(record, jsonSchema)
  }
}
