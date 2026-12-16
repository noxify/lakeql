/**
 * Row value handling for ClickHouse: the read direction (JSON responses) and
 * the write direction (rows sent as `JSONEachRow`).
 *
 * Read direction: the adapter asks ClickHouse for 64-bit integers as bare JSON
 * numbers and for decimals as JSON strings (`output_format_json_quote_decimals`),
 * so a decimal is exact. JavaScript cannot hold integers beyond 2^53 exactly,
 * so the JSON reviver inspects the source text of every integer and returns a
 * `bigint` for one outside the safe range. Safe integers stay numbers. The
 * response transformer then converts each value to the form of its field type
 * and fills a decimal up to its scale (ClickHouse trims trailing zeros).
 *
 * Write direction: ClickHouse accepts many wrong values without an error
 * (an integer overflow wraps, an epoch number in a `DateTime64` becomes
 * `9999-12-31`, a tuple without a field is filled with a default). Every
 * value is therefore checked against the column type before it is sent, and a
 * value that does not fit is rejected with a message that names the row and
 * the column and never contains the value.
 *
 * @module
 */
import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"

import type { IntBits, WriteColumn, WriteType } from "./column-type"
import { isPlainObject } from "./sql-helpers"
/** Third argument of a `JSON.parse` reviver; absent from older TS lib typings. */
interface ReviverContext {
  source?: string
}
const INTEGER_SOURCE = /^-?\d+$/u
function reviver(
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
      "The JavaScript runtime does not provide JSON.parse source text access (context.source); the ClickHouse adapter requires Node.js 24 or newer"
    )
  }
  if (INTEGER_SOURCE.test(source) && !Number.isSafeInteger(value)) {
    return BigInt(source)
  }
  return value
}
/**
 * Parses a ClickHouse JSON document. An integer outside the safe range of a
 * JavaScript number (+/-(2^53 - 1)) is returned as a `bigint`, exactly.
 *
 * Floats and exponent forms are returned as parsed numbers; decimals arrive as
 * strings. `null` stays `null`.
 *
 * @param text - The JSON text of one row.
 * @returns The parsed value.
 * @throws {Error} When the runtime does not provide the source text of a
 *   number (`context.source`, Node.js 24 or newer).
 */
export function parseClickHouseJson(text: string): unknown {
  return JSON.parse(
    text,
    reviver as unknown as Parameters<typeof JSON.parse>[1]
  )
}
/** Where a value sits, for error messages: row, column and path inside it. */
interface Where {
  row: number
  column: string
  path: string
}

function reject(where: Where, reason: string): never {
  throw new DataSourceValidationError(
    `Row ${where.row}, column "${where.path}": ${reason}`,
    { field: where.column }
  )
}

function intRange(bits: IntBits, signed: boolean): [bigint, bigint] {
  const width = BigInt(bits)
  return signed
    ? [-(2n ** (width - 1n)), 2n ** (width - 1n) - 1n]
    : [0n, 2n ** width - 1n]
}

/** The longest decimal string read as an integer. */
const MAX_INTEGER_TEXT = 80
const INTEGER_TEXT = /^-?\d+$/u

function toInteger(
  type: Extract<WriteType, { kind: "int" }>,
  value: unknown,
  where: Where
): number | string {
  let integer: bigint
  if (typeof value === "number") {
    if (!Number.isInteger(value)) {
      return reject(where, "must be an integer")
    }
    if (type.bits >= 64 && !Number.isSafeInteger(value)) {
      return reject(
        where,
        "number is beyond 2^53 and has lost precision; pass a bigint or a decimal string"
      )
    }
    integer = BigInt(value)
  } else if (typeof value === "bigint") {
    integer = value
  } else if (
    typeof value === "string" &&
    value.length <= MAX_INTEGER_TEXT &&
    INTEGER_TEXT.test(value)
  ) {
    integer = BigInt(value)
  } else {
    return reject(where, `must be an integer for ${type.text}`)
  }
  const [min, max] = intRange(type.bits, type.signed)
  if (integer < min || integer > max) {
    return reject(where, `is out of range for ${type.text}`)
  }
  // 64-bit and wider values travel as decimal strings: a JSON number would
  // be read as a double by some servers and clients.
  return type.bits >= 64 ? integer.toString() : Number(integer)
}

/** The largest finite `Float32`: (2 - 2^-23) * 2^127. */
const FLOAT32_MAX = 2 ** 128 - 2 ** 104
const DECIMAL_TEXT = /^-?(?<integer>\d+)(?:\.(?<fraction>\d+))?$/u

function toFloat(
  type: Extract<WriteType, { kind: "float" }>,
  value: unknown,
  where: Where
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return reject(where, `must be a finite number for ${type.text}`)
  }
  if (type.bits === 32 && Math.abs(value) > FLOAT32_MAX) {
    return reject(where, `is out of range for ${type.text}`)
  }
  return value
}

function toDecimal(
  type: Extract<WriteType, { kind: "decimal" }>,
  value: unknown,
  where: Where
): string {
  let text: string
  if (typeof value === "string") {
    text = value
  } else if (DecimalValue.is(value)) {
    text = value.toString()
  } else if (typeof value === "bigint") {
    text = value.toString()
  } else if (typeof value === "number" && Number.isFinite(value)) {
    text = String(value)
  } else {
    return reject(where, `must be a decimal for ${type.text}`)
  }
  const match = DECIMAL_TEXT.exec(text)
  if (match === null || text.length > MAX_INTEGER_TEXT) {
    return reject(
      where,
      `must be a plain decimal number for ${type.text}; pass exponent forms as a decimal string`
    )
  }
  const integerDigits = (match.groups?.integer ?? "").replace(/^0+/u, "").length
  const fractionDigits = (match.groups?.fraction ?? "").length
  if (fractionDigits > type.scale) {
    return reject(where, `has more fractional digits than ${type.text} holds`)
  }
  if (integerDigits > type.precision - type.scale) {
    return reject(where, `is out of range for ${type.text}`)
  }
  return text
}

const DATE_TEXT = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u
const DATE_TIME_TEXT =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})[T ](?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})(?:\.(?<fraction>\d{1,9}))?(?<zone>Z|[+-]\d{2}:\d{2})$/u

const MIN_YEAR = 1900
const MAX_DATE_NARROW = "2149-06-06"
const MAX_DATE_WIDE = "2299-12-31"
const MIN_DATE_NARROW = "1970-01-01"
const MIN_DATE_WIDE = "1900-01-01"
/** Largest instant of a second-precision `DateTime`: 2106-02-07 06:28:15 UTC. */
const MAX_DATE_TIME_MS = 4_294_967_295 * 1000
const MIN_DATE_TIME_WIDE_MS = Date.UTC(1900, 0, 1)
/** End of 2299-12-31 UTC, the last day of `DateTime64`. */
const MAX_DATE_TIME_WIDE_MS = Date.UTC(2299, 11, 31, 23, 59, 59, 999)

/** Whether year, month and day name a real calendar day. */
function isCalendarDay(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

function toDate(
  type: Extract<WriteType, { kind: "date" }>,
  value: unknown,
  where: Where
): string {
  let text: string
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime()) || value.getTime() % 86_400_000 !== 0) {
      return reject(
        where,
        `must be a valid Date at midnight UTC for ${type.text}`
      )
    }
    text = value.toISOString().slice(0, 10)
  } else if (typeof value === "string") {
    text = value
  } else {
    return reject(
      where,
      `must be an ISO date string (YYYY-MM-DD) for ${type.text}`
    )
  }
  const match = DATE_TEXT.exec(text)
  const { year, month, day } = match?.groups ?? {}
  if (
    match === null ||
    !isCalendarDay(Number(year), Number(month), Number(day))
  ) {
    return reject(
      where,
      `must be an ISO date string (YYYY-MM-DD) for ${type.text}`
    )
  }
  const min = type.wide ? MIN_DATE_WIDE : MIN_DATE_NARROW
  const max = type.wide ? MAX_DATE_WIDE : MAX_DATE_NARROW
  if (text < min || text > max) {
    return reject(where, `is out of range for ${type.text}`)
  }
  return text
}

interface DateTimeParts {
  /** Milliseconds since the epoch of the whole second, in UTC. */
  seconds: number
  /** Fractional second digits as written, without trailing zeros. */
  fraction: string
}

/**
 * Reads an ISO 8601 date time with a zone and checks every field.
 *
 * @returns The instant in UTC and the fraction digits kept.
 */
function readDateTime(
  type: Extract<WriteType, { kind: "datetime" }>,
  text: string,
  where: Where
): DateTimeParts {
  const groups = DATE_TIME_TEXT.exec(text)?.groups
  if (groups === undefined) {
    return reject(
      where,
      `must be an ISO 8601 string with a time zone (Z or +hh:mm) for ${type.text}`
    )
  }
  const year = Number(groups.year)
  const month = Number(groups.month)
  const day = Number(groups.day)
  const hour = Number(groups.hour)
  const minute = Number(groups.minute)
  const second = Number(groups.second)
  if (
    year < MIN_YEAR ||
    !isCalendarDay(year, month, day) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return reject(where, `is not a valid date and time for ${type.text}`)
  }
  const zone = groups.zone ?? "Z"
  const offsetHours = zone === "Z" ? 0 : Number(zone.slice(1, 3))
  const offsetMinutes = zone === "Z" ? 0 : Number(zone.slice(4, 6))
  if (offsetHours > 23 || offsetMinutes > 59) {
    return reject(where, `has an invalid time zone offset for ${type.text}`)
  }
  const fraction = groups.fraction ?? ""
  if (fraction.slice(type.precision).replaceAll("0", "") !== "") {
    return reject(
      where,
      `has more fractional second digits than ${type.text} holds`
    )
  }
  const sign = zone.startsWith("-") ? -1 : 1
  return {
    seconds:
      Date.UTC(year, month - 1, day, hour, minute, second) -
      sign * (offsetHours * 60 + offsetMinutes) * 60_000,
    fraction: fraction.replace(/0+$/u, ""),
  }
}

function toDateTime(
  type: Extract<WriteType, { kind: "datetime" }>,
  value: unknown,
  where: Where
): string {
  let text: string
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return reject(where, `must be a valid Date for ${type.text}`)
    }
    text = value.toISOString()
  } else if (typeof value === "string") {
    text = value
  } else {
    return reject(
      where,
      `must be an ISO 8601 string with a time zone, or a Date, for ${type.text}`
    )
  }
  const { seconds, fraction } = readDateTime(type, text, where)
  const min = type.wide ? MIN_DATE_TIME_WIDE_MS : 0
  const max = type.wide ? MAX_DATE_TIME_WIDE_MS : MAX_DATE_TIME_MS
  if (seconds < min || seconds > max) {
    return reject(where, `is out of range for ${type.text}`)
  }
  // One canonical form for the server: UTC with a Z, as measured to work.
  const utc = new Date(seconds).toISOString().slice(0, 19)
  return `${utc}${fraction === "" ? "" : `.${fraction}`}Z`
}

/**
 * Keys of a map as the JSON object the server reads. A key must come out as
 * a string, number or boolean of its key type; a duplicate key is refused
 * instead of silently keeping one of the two.
 */
function mapEntries(
  value: unknown,
  where: Where
): readonly { key: unknown; value: unknown }[] {
  if (Array.isArray(value)) {
    return value.map((entry: unknown, index) => {
      const keys = isPlainObject(entry) ? Object.keys(entry) : []
      if (
        !isPlainObject(entry) ||
        keys.length !== 2 ||
        !keys.includes("key") ||
        !keys.includes("value")
      ) {
        return reject(
          where,
          `map entry ${index + 1} must be an object with exactly the fields "key" and "value"`
        )
      }
      return { key: entry.key, value: entry.value }
    })
  }
  if (isPlainObject(value)) {
    return Object.entries(value).map(([key, entryValue]) => ({
      key,
      value: entryValue,
    }))
  }
  return reject(
    where,
    "must be an object or a list of { key, value } entries for a Map"
  )
}

function toMap(
  type: Extract<WriteType, { kind: "map" }>,
  value: unknown,
  where: Where
): Record<string, unknown> {
  const seen = new Set<string>()
  const result: [string, unknown][] = []
  for (const [index, entry] of mapEntries(value, where).entries()) {
    const entryWhere = { ...where, path: `${where.path}{${index + 1}}` }
    const key = convert(type.key, entry.key, entryWhere)
    if (
      typeof key !== "string" &&
      typeof key !== "number" &&
      typeof key !== "boolean"
    ) {
      return reject(entryWhere, "has a map key that cannot be sent")
    }
    const keyText = String(key)
    if (seen.has(keyText)) {
      return reject(entryWhere, "has a map key that occurs twice")
    }
    seen.add(keyText)
    result.push([keyText, convert(type.value, entry.value, entryWhere)])
  }
  return Object.fromEntries(result)
}

function toTuple(
  type: Extract<WriteType, { kind: "tuple" }>,
  value: unknown,
  where: Where
): unknown {
  const named = type.fields.every((field) => field.name !== undefined)
  if (!named) {
    if (!Array.isArray(value) || value.length !== type.fields.length) {
      return reject(
        where,
        `must be a list of exactly ${type.fields.length} values for a Tuple`
      )
    }
    return type.fields.map((field, index) =>
      convert(field.type, value[index], {
        ...where,
        path: `${where.path}[${index}]`,
      })
    )
  }
  if (!isPlainObject(value) || Array.isArray(value)) {
    return reject(where, "must be an object for a Tuple")
  }
  const names = new Set(type.fields.map((field) => field.name as string))
  const surplus = Object.keys(value).filter((key) => !names.has(key))
  if (surplus.length > 0) {
    return reject(
      where,
      `has fields the Tuple does not have: ${surplus.join(", ")}`
    )
  }
  const missing = [...names].filter((name) => !Object.hasOwn(value, name))
  if (missing.length > 0) {
    return reject(where, `is missing the Tuple fields: ${missing.join(", ")}`)
  }
  return Object.fromEntries(
    type.fields.map((field) => {
      const name = field.name as string
      return [
        name,
        convert(field.type, value[name], {
          ...where,
          path: `${where.path}.${name}`,
        }),
      ]
    })
  )
}

function toStringValue(
  type: Extract<WriteType, { kind: "string" }>,
  value: unknown,
  where: Where
): string {
  if (typeof value !== "string") {
    return reject(where, `must be a string for ${type.text}`)
  }
  if (
    type.maxBytes !== undefined &&
    Buffer.byteLength(value, "utf-8") > type.maxBytes
  ) {
    return reject(where, `is longer than ${type.text} holds`)
  }
  return value
}

function toArray(
  type: Extract<WriteType, { kind: "array" }>,
  value: unknown,
  where: Where
): unknown[] {
  if (!Array.isArray(value)) {
    return reject(where, "must be an array")
  }
  return value.map((item: unknown, index) =>
    convert(type.item, item, { ...where, path: `${where.path}[${index}]` })
  )
}

function convert(type: WriteType, value: unknown, where: Where): unknown {
  if (type.kind === "nullable") {
    return value === null || value === undefined
      ? null
      : convert(type.inner, value, where)
  }
  if (value === null || value === undefined) {
    return reject(where, "must not be null; the column type is not Nullable")
  }
  switch (type.kind) {
    case "string": {
      return toStringValue(type, value, where)
    }
    case "int": {
      return toInteger(type, value, where)
    }
    case "float": {
      return toFloat(type, value, where)
    }
    case "decimal": {
      return toDecimal(type, value, where)
    }
    case "bool": {
      return typeof value === "boolean"
        ? value
        : reject(where, "must be a boolean")
    }
    case "date": {
      return toDate(type, value, where)
    }
    case "datetime": {
      return toDateTime(type, value, where)
    }
    case "array": {
      return toArray(type, value, where)
    }
    case "tuple": {
      return toTuple(type, value, where)
    }
    case "map": {
      return toMap(type, value, where)
    }
    case "unsupported": {
      return reject(where, `has the type ${type.text}, which cannot be written`)
    }
    default: {
      const unknownType: never = type
      throw new Error(`Unknown write type: ${JSON.stringify(unknownType)}`)
    }
  }
}

/**
 * Checks every record against the column types and returns the rows to send
 * as `JSONEachRow`.
 *
 * Every column is sent in every row (a missing value becomes `null`), so the
 * server fills no default. A record with a field that is not a column, a
 * value outside the range of its type, a non-integer or non-finite number, a
 * 64-bit number beyond 2^53, a date that is not an ISO string, a tuple whose
 * fields differ from the type or a `null` for a column that is not Nullable
 * is rejected. A map accepts its value as an object or as a list of
 * `{ key, value }` entries. 64-bit and wider integers are sent as decimal
 * strings.
 *
 * @param records - The records to write.
 * @param columns - The columns to send, with their types.
 * @returns One row per record.
 * @throws {DataSourceValidationError} Naming the row (1-based) and the
 *   column. The message never contains the value.
 */
export function toInsertRows(
  records: readonly Record<string, unknown>[],
  columns: readonly WriteColumn[]
): Record<string, unknown>[] {
  const names = new Set(columns.map((column) => column.name))
  return records.map((record, index) => {
    const row = index + 1
    if (!isPlainObject(record) || Array.isArray(record)) {
      throw new DataSourceValidationError(`Row ${row}: must be an object`)
    }
    const surplus = Object.keys(record).filter((key) => !names.has(key))
    if (surplus.length > 0) {
      throw new DataSourceValidationError(
        `Row ${row}: has fields that are not columns: ${surplus.join(", ")}`,
        { field: surplus[0] }
      )
    }
    return Object.fromEntries(
      columns.map((column) => [
        column.name,
        convert(
          column.type,
          Object.hasOwn(record, column.name) ? record[column.name] : undefined,
          { row, column: column.name, path: column.name }
        ),
      ])
    )
  })
}
