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
      normalizeRowValue(values[index], signatures[index]),
    ])
  )
}

/**
 * Normalizes a value against its Trino type signature: a `ROW` array becomes
 * an object keyed by field name, an `ARRAY` is normalized element by element,
 * and everything else (including a `ROW` that already is an object) is kept.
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
    return value.map((element) => normalizeRowValue(element, parameter.value))
  }
  return value
}
