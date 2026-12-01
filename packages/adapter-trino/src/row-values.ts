/**
 * Normalization of nested `ROW` values delivered by the Trino protocol.
 *
 * Trino sends a `ROW` value as a positional array; the field names exist only
 * in the column's `typeSignature`. The adapter contract is that nested values
 * reach the read strategy as objects keyed by field name, so the row zipper
 * zips each positional value with the names from the signature, also inside
 * arrays and nested rows. Names are delivered as stored (Hive keeps them in
 * lower case); the response transformer matches them case-insensitively.
 *
 * @module
 */
import type { ClientTypeSignature } from "@lakeql/trino-client"

/**
 * Converts a positional `ROW` value to an object keyed by the signature's
 * field names, recursing into each field's own signature.
 *
 * @throws {Error} When the value count differs from the field count.
 */
function zipRowFields(
  values: unknown[],
  signature: ClientTypeSignature
): Record<string, unknown> | unknown[] {
  const names: string[] = []
  const signatures: ClientTypeSignature[] = []
  for (const parameter of signature.arguments) {
    if (parameter.kind !== "NAMED_TYPE") {
      return values
    }
    const name = parameter.value.fieldName?.name
    if (name === undefined) {
      // An anonymous field has no key to use; keep the positional array.
      return values
    }
    names.push(name)
    signatures.push(parameter.value.typeSignature)
  }
  if (values.length !== names.length) {
    throw new Error(
      `Row value count (${values.length}) does not match field count (${names.length})`
    )
  }
  return Object.fromEntries(
    names.map((name, index) => [
      name,
      normalizeNested(values[index], signatures[index]),
    ])
  )
}

/** Trino's text form of a `timestamp(p)` value. */
const TRINO_TIMESTAMP =
  /^(?<date>\d{4}-\d{2}-\d{2}) (?<time>\d{2}:\d{2}:\d{2})(?:\.(?<fraction>\d+))?$/u

/**
 * Converts Trino's `timestamp(p)` text (`2026-11-26 09:00:00.123456`) into an
 * ISO 8601 UTC string with millisecond precision (`2026-11-26T09:00:00.123Z`),
 * the same instant and precision a top-level `DateTime` field reads as. A
 * value in any other form is kept unchanged.
 */
function toIsoTimestamp(value: unknown): unknown {
  if (typeof value !== "string") {
    return value
  }
  const groups = TRINO_TIMESTAMP.exec(value)?.groups
  if (groups === undefined) {
    return value
  }
  const { date, time, fraction = "" } = groups
  const millis = fraction.padEnd(3, "0").slice(0, 3)
  return `${date}T${time}.${millis}Z`
}

/**
 * Normalizes a value nested inside a `ROW` or an `ARRAY`: like
 * {@link normalizeRowValue}, and a `timestamp` value becomes an ISO string.
 * Top-level timestamps are not touched; the read query converts top-level
 * `DateTime` fields itself.
 */
function normalizeNested(
  value: unknown,
  signature: ClientTypeSignature | undefined
): unknown {
  if (signature?.rawType.toLowerCase() === "timestamp") {
    return toIsoTimestamp(value)
  }
  return normalizeRowValue(value, signature)
}

/**
 * Normalizes a value against its Trino type signature: a `ROW` array becomes
 * an object keyed by field name, an `ARRAY` is normalized element by element,
 * a `timestamp` inside a row or an array becomes an ISO 8601 UTC string, and
 * everything else (including a `ROW` that already is an object and a
 * top-level timestamp) is kept.
 *
 * @param value - The value as delivered by the Trino client.
 * @param signature - The column's or field's type signature, when known.
 * @returns The value with nested `ROW` values converted to objects.
 * @throws {Error} When a `ROW` array does not match its signature's fields.
 */
export function normalizeRowValue(
  value: unknown,
  signature: ClientTypeSignature | undefined
): unknown {
  if (signature === undefined || value === null || value === undefined) {
    return value
  }
  const rawType = signature.rawType.toLowerCase()
  if (rawType === "row" && Array.isArray(value)) {
    return zipRowFields(value, signature)
  }
  if (rawType === "array" && Array.isArray(value)) {
    const [parameter] = signature.arguments
    if (parameter?.kind !== "TYPE") {
      return value
    }
    return value.map((element) => normalizeNested(element, parameter.value))
  }
  return value
}
