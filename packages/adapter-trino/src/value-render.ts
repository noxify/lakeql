/**
 * Type-aware rendering of JavaScript values into Trino SQL literals for the
 * INSERT write strategy and for bound read parameters. Nested `row` / `array`
 * columns render as one typed `CAST(ROW(...) / ARRAY[...] AS <type>)`.
 *
 * This slice renders literals rather than using prepared statements; each
 * conversion is deliberately narrow and rejects values that cannot be
 * represented safely (NaN, Infinity, invalid dates).
 *
 * @module
 */

import type {
  ColumnDefinition,
  ColumnTypeNode,
  ScalarColumnType,
} from "@lakeql/datasource"
import {
  DataSourceValidationError,
  DecimalValue,
  fitDecimal,
  rejectControlCharsInValue,
} from "@lakeql/datasource"
import { parseISODate } from "@lakeql/parquet"

import { renderColumnType } from "./column-type"
import { escapeLiteral, isPlainObject } from "./sql-helpers"

/**
 * Renders a single value as a Trino SQL literal.
 *
 * - `null`/`undefined` → `NULL`
 * - `string` → single-quoted, quote-escaped literal
 * - `boolean` → `TRUE` / `FALSE`
 * - `number` → numeric literal; `NaN`/`Infinity` are rejected
 * - `bigint` → decimal literal
 * - `Date` → `TIMESTAMP '...'` (millisecond precision); invalid dates rejected
 *
 * @param value - The value to render.
 * @param column - Column name used only for error context.
 * @param field - Path of the field the value belongs to. Set on the error for
 *   a string with a control character; omit it when no field is known.
 * @returns The Trino SQL literal.
 * @throws {DataSourceValidationError} When a string contains a control
 *   character.
 * @throws {TypeError} When the value cannot be safely represented.
 */
export function renderValue(
  value: unknown,
  column: string,
  field?: string
): string {
  if (value === null || value === undefined) {
    return "NULL"
  }

  switch (typeof value) {
    case "string": {
      rejectControlCharsInValue(value, `Value for "${column}"`, field)
      return escapeLiteral(value)
    }
    case "boolean": {
      return value ? "TRUE" : "FALSE"
    }
    case "number": {
      if (!Number.isFinite(value)) {
        throw new TypeError(
          `Cannot render non-finite number for column "${column}": ${String(value)}`
        )
      }
      return String(value)
    }
    case "bigint": {
      return value.toString()
    }
    case "object": {
      if (value instanceof Date) {
        return renderDate(value, column)
      }
      throw new TypeError(
        `Cannot render value for column "${column}": unsupported object type`
      )
    }
    default: {
      throw new TypeError(
        `Cannot render value for column "${column}": unsupported type "${typeof value}"`
      )
    }
  }
}

const INT64_MIN_PARAMETER = -(2n ** 63n)
const INT64_MAX_PARAMETER = 2n ** 63n - 1n
/**
 * Renders a `bigint` read parameter as an exact `bigint` literal.
 *
 * A bare literal beyond the 64-bit range would be read as a `decimal`, and a
 * small one as `integer`. The cast fixes the type, and the range check stops
 * a value that no `bigint` column holds before the query runs. A `number`
 * parameter is a safe integer or a double and needs neither.
 *
 * @param value - The parameter value.
 * @returns `CAST(<digits> AS bigint)`.
 * @throws {DataSourceValidationError} When the value is outside the Trino
 *   `bigint` range (-2^63 to 2^63-1). The message never contains the value.
 */
export function renderBigintParameter(value: bigint): string {
  if (value < INT64_MIN_PARAMETER || value > INT64_MAX_PARAMETER) {
    throw new DataSourceValidationError(
      "A filter value is outside the Trino bigint range (-9223372036854775808 to 9223372036854775807)"
    )
  }
  return `CAST(${value.toString()} AS bigint)`
}
/** The largest precision of a Trino `decimal`. */
const MAX_DECIMAL_PRECISION = 38
/**
 * Renders a `DecimalValue` read parameter as an exact `DECIMAL` literal.
 *
 * Trino types the literal by its own digits (`DECIMAL '0.05'` is
 * `decimal(2,2)`) and compares it exactly with a column of another scale, so
 * no cast is needed. The text is checked by `DecimalValue`, so it holds only
 * digits, a minus and a point.
 *
 * @param value - The parameter value.
 * @returns `DECIMAL '<text>'`.
 * @throws {DataSourceValidationError} When the value has more than 38 digits.
 *   The message never contains the value.
 */
export function renderDecimalParameter(value: DecimalValue): string {
  if (value.precision > MAX_DECIMAL_PRECISION) {
    throw new DataSourceValidationError(
      `A filter value is outside the Trino decimal range (at most ${MAX_DECIMAL_PRECISION} digits)`
    )
  }
  return `DECIMAL '${value.text}'`
}
/**
 * Renders a value for a `decimal(p, s)` column as `CAST('<text>' AS
 * decimal(p,s))`. The digits are counted here, because the cast would round a
 * value with too many fraction digits.
 *
 * @throws {DataSourceValidationError} When the value is not decimal text, a
 *   `bigint` or a `DecimalValue`, or has more fraction or integer digits than
 *   the column. The message never contains the value.
 */
function renderDecimalColumnValue(
  value: unknown,
  type: Extract<ColumnTypeNode, { kind: "decimal" }>,
  path: readonly string[]
): string {
  const dotted = path.join(".")
  if (
    typeof value !== "string" &&
    typeof value !== "bigint" &&
    !DecimalValue.is(value)
  ) {
    throw shapeError(path, "a decimal as text", value)
  }
  const fit = fitDecimal(value, type.precision, type.scale)
  if (!fit.ok) {
    if (fit.reason === "invalid") {
      throw shapeError(path, "a decimal as text", value)
    }
    throw new DataSourceValidationError(
      fit.reason === "scale"
        ? `Cannot write ${dotted}: expected at most ${type.scale} fractional digits`
        : `Cannot write ${dotted}: expected at most ${type.precision - type.scale} integer digits`,
      { field: dotted }
    )
  }
  return `CAST('${fit.text}' AS decimal(${type.precision},${type.scale}))`
}
/**
 * Renders a `Date` as a Trino `TIMESTAMP` literal with millisecond precision.
 */
function renderDate(value: Date, column: string): string {
  const time = value.getTime()
  if (Number.isNaN(time)) {
    throw new TypeError(`Cannot render invalid Date for column "${column}"`)
  }
  // "YYYY-MM-DD HH:MM:SS.mmm" in UTC — Trino parses this as a TIMESTAMP.
  const iso = value.toISOString().replace("T", " ").replace("Z", "")
  return `TIMESTAMP '${iso}'`
}

/**
 * Renders a value for a column of the given type.
 *
 * - A scalar column renders as {@link renderValue}; for `TIMESTAMP(3)` an ISO
 *   string is parsed first, so it becomes a `TIMESTAMP` literal.
 * - A `row` or `array` column renders as one `CAST(<expr> AS <type>)`, where
 *   `<expr>` is `ROW(...)` / `ARRAY[...]` built from the type tree. Row fields
 *   are read by name in tree order (missing fields are `NULL`, unknown keys
 *   are ignored); the outer cast types empty arrays and `NULL` fields.
 * - `null` / `undefined` render as `NULL` at every level.
 *
 * Nested scalars are shape-checked, because the cast would otherwise convert
 * silently (for example `1.5` to `BIGINT`).
 *
 * @param value - The value to render.
 * @param type - The column's type tree.
 * @param path - Real column names from the top-level column down, for errors.
 * @returns The Trino SQL expression.
 * @throws {DataSourceValidationError} When the value does not match its
 *   type; the message and `field` name the dotted path.
 * @throws {TypeError} When the value has no safe literal.
 */
export function renderTypedValue(
  value: unknown,
  type: ColumnTypeNode,
  path: readonly string[]
): string {
  if (type.kind === "scalar") {
    return renderValue(
      coerceTimestamp(value, type, path),
      path.join("."),
      path.join(".")
    )
  }
  if (value === null || value === undefined) {
    return "NULL"
  }
  // A decimal renders its own cast; wrapping it again would nest two casts.
  if (type.kind === "decimal") {
    return renderDecimalColumnValue(value, type, path)
  }
  return `CAST(${renderNested(value, type, path)} AS ${renderColumnType(type)})`
}

/** Renders a nested value without casts; the caller casts the whole tree. */
function renderNested(
  value: unknown,
  type: ColumnTypeNode,
  path: readonly string[]
): string {
  if (value === null || value === undefined) {
    return "NULL"
  }
  switch (type.kind) {
    case "scalar": {
      assertScalarShape(value, type.name, path)
      return renderValue(
        coerceTimestamp(value, type, path),
        path.join("."),
        path.join(".")
      )
    }
    case "decimal": {
      return renderDecimalColumnValue(value, type, path)
    }
    case "row": {
      if (!isPlainObject(value)) {
        throw shapeError(path, "an object", value)
      }
      const fields = type.fields.map((field) =>
        renderNested(
          Object.hasOwn(value, field.name) ? value[field.name] : undefined,
          field.type,
          [...path, field.name]
        )
      )
      return `ROW(${fields.join(", ")})`
    }
    case "array": {
      if (!Array.isArray(value)) {
        throw shapeError(path, "an array", value)
      }
      const items = value.map((item: unknown) =>
        renderNested(item, type.item, path)
      )
      return `ARRAY[${items.join(", ")}]`
    }
    default: {
      const unknownNode: never = type
      throw new TypeError(
        `Unsupported column type node: ${JSON.stringify(unknownNode)}`
      )
    }
  }
}

const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n

/** Rejects a nested scalar whose JavaScript type does not fit the column type. */
function assertScalarShape(
  value: unknown,
  name: ScalarColumnType,
  path: readonly string[]
): void {
  switch (name) {
    case "VARCHAR": {
      if (typeof value !== "string") {
        throw shapeError(path, "a string", value)
      }
      return
    }
    case "BIGINT": {
      if (
        typeof value !== "bigint" &&
        !(typeof value === "number" && Number.isInteger(value))
      ) {
        throw shapeError(path, "an integer", value)
      }
      if (
        typeof value === "bigint"
          ? value < INT64_MIN || value > INT64_MAX
          : value < -(2 ** 63) || value >= 2 ** 63
      ) {
        throw shapeError(path, "a 64-bit integer", value)
      }
      return
    }
    case "DOUBLE": {
      if (typeof value !== "number") {
        throw shapeError(path, "a number", value)
      }
      return
    }
    case "BOOLEAN": {
      if (typeof value !== "boolean") {
        throw shapeError(path, "a boolean", value)
      }
      return
    }
    case "TIMESTAMP(3)": {
      if (typeof value !== "string" && !(value instanceof Date)) {
        throw shapeError(path, "a date-time", value)
      }
      return
    }
    default: {
      const unknownName: never = name
      throw new TypeError(
        `Unsupported scalar column type: ${String(unknownName)}`
      )
    }
  }
}

/**
 * Parses an ISO 8601 string for a `TIMESTAMP(3)` column; other values pass
 * through. A datetime without an offset is read as UTC.
 */
function coerceTimestamp(
  value: unknown,
  type: Extract<ColumnTypeNode, { kind: "scalar" }>,
  path: readonly string[]
): unknown {
  if (type.name !== "TIMESTAMP(3)" || typeof value !== "string") {
    return value
  }
  const date = parseISODate(value)
  if (date === null) {
    throw new DataSourceValidationError(
      `Cannot write "${value}" to timestamp column "${path.join(".")}": not a valid ISO 8601 date-time`,
      { field: path.join(".") }
    )
  }
  return date
}

/**
 * Builds a shape error without echoing the value. It is invalid caller input,
 * so it is a DataSourceValidationError the API sends back as a 400.
 */
function shapeError(
  path: readonly string[],
  expected: string,
  value: unknown
): DataSourceValidationError {
  const actual = Array.isArray(value)
    ? "an array"
    : value instanceof Date
      ? "a Date"
      : typeof value
  return new DataSourceValidationError(
    `Cannot write ${path.join(".")}: expected ${expected}, got ${actual}`,
    { field: path.join(".") }
  )
}

/**
 * Renders one record as a parenthesized `VALUES` tuple, in the given column
 * order, with each value rendered for its column type.
 *
 * @param record - The source record, keyed by real column.
 * @param columns - Ordered columns to emit, with their types.
 * @returns A `(v1, v2, ...)` tuple.
 * @throws {DataSourceValidationError} When a value does not match its column
 *   type.
 */
export function renderRow(
  record: Record<string, unknown>,
  columns: readonly ColumnDefinition[]
): string {
  const rendered = columns.map((column) =>
    renderTypedValue(
      Object.hasOwn(record, column.name) ? record[column.name] : undefined,
      column.type,
      [column.name]
    )
  )
  return `(${rendered.join(", ")})`
}
