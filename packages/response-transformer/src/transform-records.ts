/**
 * Adapter-neutral, schema-aware transformation for keyed raw records.
 *
 * Runs after an adapter's `ResponseNormalizer` has decoded the wire protocol
 * into keyed records. Walks each record against a schema, converting nested
 * objects and arrays, renaming columns to API names through the endpoint
 * field map, and normalizing null-ish scalar values. It never branches on
 * adapter names and never decodes date/timestamp or timezone information —
 * that stays adapter-owned in the normalizer.
 *
 * Integers: an adapter reader hands over an integer outside ±(2^53 − 1) as a
 * `bigint` (and Fabric hands over a 64-bit integer as a string). This module
 * makes the value match its field type: a `BigInt` field becomes a string of
 * digits, an `UnsignedInteger` field a number, a `Float` field a (rounded)
 * number. An `Integer` field cannot hold such a value and is an error.
 *
 * Decimals: an adapter delivers a `Decimal` field as text. This module checks
 * the text, fills it up with zeros to the scale of the field, and rejects a
 * number or `bigint` (it may already be rounded). A `Float` field on a decimal
 * text becomes a number, and an `Integer` field on a decimal text with
 * fraction digits is an error.
 *
 * @module
 */

import type { EndpointFieldNode, MapFormat } from "@lakeql/datasource"

/**
 * Minimal JSON-Schema subset interpreted by {@link transformRecords}.
 */
export interface TransformSchema {
  /** JSON-Schema type. Only `"object"` and `"array"` trigger recursion. */
  type?: string
  /**
   * JSON-Schema format. `"bigint"` marks a `BigInt` field and `"uint"` an
   * `UnsignedInteger` field (both have the type `"integer"`); `"decimal"`
   * marks a `Decimal` field (type `"string"`).
   */
  format?: string
  /** Property schemas for `"object"` types, keyed by the real column. */
  properties?: Record<string, TransformSchema>
  /** Item schema for `"array"` types. */
  items?: TransformSchema
  /** Number of digits of a `format: "decimal"` string. */
  precision?: number
  /** Number of fraction digits of a `format: "decimal"` string; the scale the text is filled up to. */
  scale?: number
}

/**
 * Input for {@link transformRecords}.
 */
export interface TransformRecordsInput {
  /** Already-keyed records produced by an adapter normalizer. */
  records: readonly Record<string, unknown>[]
  /** Schema used to interpret nested object/array fields. */
  schema: TransformSchema
  /**
   * Endpoint field map for the record level. Each schema property is looked
   * up by its column, case-insensitively, to get the API name and the
   * children of the next level. Properties without a node are skipped.
   */
  fields: readonly EndpointFieldNode[]
}

/**
 * Returns `true` when a schema type denotes a nested structure that requires
 * recursive transformation.
 */
function isStructuralType(type: string | undefined): boolean {
  return type === "object" || type === "array"
}

/** The kind of a scalar field that needs conversion, from its schema or its field type. */
type ScalarKind = "integer" | "bigint" | "unsigned" | "float" | "decimal"
/** What the field-map type of a map key says about its integer kind. */
function kindOfNode(node: EndpointFieldNode): ScalarKind | undefined {
  switch (node.type) {
    case "Integer": {
      return "integer"
    }
    case "BigInt": {
      return "bigint"
    }
    case "UnsignedInteger": {
      return "unsigned"
    }
    case "Float": {
      return "float"
    }
    case "Decimal": {
      return "decimal"
    }
    default: {
      return undefined
    }
  }
}
/** What a field schema says about its integer kind. */
function kindOfSchema(schema: TransformSchema): ScalarKind | undefined {
  if (schema.type === "integer") {
    if (schema.format === "bigint") {
      return "bigint"
    }
    return schema.format === "uint" ? "unsigned" : "integer"
  }
  if (schema.type === "string" && schema.format === "decimal") {
    return "decimal"
  }
  return schema.type === "number" ? "float" : undefined
}
const INTEGER_TEXT = /^-?\d+$/u
const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/u
const FRACTIONAL_TEXT = /^-?\d+\.\d+$/u
/** The text of a `BigInt` field value. */
function toBigIntText(value: unknown, name: string): string {
  if (typeof value === "bigint") {
    return value.toString()
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return String(value)
  }
  if (typeof value === "string" && INTEGER_TEXT.test(value)) {
    return value
  }
  throw new TypeError(
    `Malformed adapter response: field "${name}" is a BigInt field but the value is not an integer`
  )
}
/** The number of an `UnsignedInteger` field value. */
function toUnsignedNumber(value: unknown, name: string): number {
  const number = typeof value === "bigint" ? Number(value) : value
  if (
    typeof number === "number" &&
    Number.isSafeInteger(number) &&
    number >= 0 &&
    (typeof value !== "bigint" || BigInt(number) === value)
  ) {
    return number
  }
  throw new RangeError(
    `Malformed adapter response: field "${name}" is an UnsignedInteger field but the value is not an integer from 0 to ${Number.MAX_SAFE_INTEGER}`
  )
}
/**
 * The text of a `Decimal` field value, filled up with zeros to the scale.
 * Without a known scale the text is kept as it is.
 */
function toDecimalText(
  value: unknown,
  name: string,
  scale: number | undefined
): string {
  if (typeof value !== "string" || !DECIMAL_TEXT.test(value)) {
    throw new TypeError(
      `Malformed adapter response: field "${name}" is a Decimal field but the value is not decimal text; the adapter must deliver decimals as text`
    )
  }
  if (scale === undefined) {
    return value
  }
  const dot = value.indexOf(".")
  const fractionDigits = dot === -1 ? 0 : value.length - dot - 1
  if (fractionDigits > scale) {
    throw new RangeError(
      `Malformed adapter response: field "${name}" is a Decimal field with scale ${scale} but the value has more fractional digits`
    )
  }
  if (fractionDigits === scale) {
    return value
  }
  return dot === -1
    ? `${value}.${"0".repeat(scale)}`
    : `${value}${"0".repeat(scale - fractionDigits)}`
}
/** Checks that an `Integer` field value is a safe number. */
function assertSafeInteger(value: unknown, name: string): void {
  if (typeof value === "string" && FRACTIONAL_TEXT.test(value)) {
    throw new RangeError(
      `Field "${name}" is an Integer field but the value is a decimal text. Run "lakeql pull" to regenerate the endpoint, or set the field type to "Decimal".`
    )
  }
  if (
    typeof value === "bigint" ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      !Number.isSafeInteger(value))
  ) {
    throw new RangeError(
      `Field "${name}" is an Integer field but the value is outside the safe range (±${Number.MAX_SAFE_INTEGER}). Run "lakeql pull" to regenerate the endpoint, or set the field type to "BigInt".`
    )
  }
}
/**
 * Makes a scalar value match its field type.
 *
 * @param kind - The kind of the field.
 * @param value - The value as the adapter handed it over.
 * @param name - The API name of the field, for the error message.
 * @param scale - The scale of a `decimal` field, when known.
 * @returns A string of digits (`bigint`), a number (`unsigned`, `float`),
 *   decimal text filled up to the scale (`decimal`) or the value as it is
 *   (`integer`, when it is safe). A `float` field turns decimal text into a
 *   number.
 * @throws {RangeError} When an `integer` field gets a `bigint` or an unsafe
 *   number, or an `unsigned` field a value outside 0 to 2^53 − 1.
 * @throws {TypeError} When a `bigint` field gets a value that is not an
 *   integer, or a `decimal` field gets anything but decimal text.
 * @throws {RangeError} Also when a `decimal` value has more fraction digits
 *   than the scale, or an `integer` field gets decimal text with a fraction.
 */
function convertScalar(
  kind: ScalarKind,
  value: unknown,
  name: string,
  scale?: number
): unknown {
  if (value === null || value === undefined) {
    return null
  }
  switch (kind) {
    case "bigint": {
      return toBigIntText(value, name)
    }
    case "unsigned": {
      return toUnsignedNumber(value, name)
    }
    case "float": {
      if (typeof value === "bigint") {
        return Number(value)
      }
      return typeof value === "string" && DECIMAL_TEXT.test(value)
        ? Number(value)
        : value
    }
    case "decimal": {
      return toDecimalText(value, name, scale)
    }
    default: {
      assertSafeInteger(value, name)
      return value
    }
  }
}
/**
 * Replaces every `bigint` inside a JSON-like value by its decimal string, so
 * the value can be serialized. Plain objects and arrays are copied; any other
 * value is returned as it is.
 */
function stringifyBigInts(value: unknown): unknown {
  if (typeof value === "bigint") {
    return value.toString()
  }
  if (Array.isArray(value)) {
    return value.map((item) => stringifyBigInts(item))
  }
  if (typeof value === "object" && value !== null && isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, stringifyBigInts(item)])
    )
  }
  return value
}
/**
 * Indexes the nodes of one level by their lower-cased column.
 *
 * Trino and the Hive metastore store nested field names in lower case, so a
 * nested value can arrive under a different case than the real column.
 */
function indexByColumn(
  nodes: readonly EndpointFieldNode[]
): Map<string, EndpointFieldNode> {
  const index = new Map<string, EndpointFieldNode>()
  for (const node of nodes) {
    index.set(node.column.toLowerCase(), node)
  }
  return index
}

/**
 * Reads the value stored for a column: the exact key first, then the one key
 * that differs from it only in case.
 *
 * @throws {Error} When no key matches exactly and several keys differ from
 *   the column only in case. The endpoint validator rejects columns that
 *   differ only in case, so such a record is a malformed adapter response.
 */
function readColumn(
  record: Readonly<Record<string, unknown>>,
  column: string
): unknown {
  if (Object.hasOwn(record, column)) {
    return record[column]
  }
  const lowered = column.toLowerCase()
  const matches = Object.keys(record).filter(
    (key) => key.toLowerCase() === lowered
  )
  if (matches.length > 1) {
    throw new Error(
      `Malformed adapter response: column "${column}" matches several keys that differ only in case: ${matches.map((key) => `"${key}"`).join(", ")}`
    )
  }
  const [match] = matches
  return match === undefined ? undefined : record[match]
}

/**
 * Returns `true` for a plain object: one made by an object literal, by
 * `Object.create(null)` or by JSON parsing. A Date, a Map or a class instance
 * is not.
 */
function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Transforms a single record against an object schema.
 *
 * @param record - The keyed record to transform.
 * @param schema - Object schema whose `properties` drive field iteration.
 * @param nodes - Field map nodes of this level.
 * @returns A new record keyed by API names with schema-driven nested handling.
 */
function transformObjectRecord(
  record: Record<string, unknown>,
  schema: TransformSchema,
  nodes: readonly EndpointFieldNode[]
): Record<string, unknown> {
  const properties = schema.properties ?? {}
  const byColumn = indexByColumn(nodes)
  const entries: [string, unknown][] = []
  // Iterate schema properties: fields present on the record but absent from
  // the schema are skipped (unknown fields); fields declared in the schema
  // are transformed, with missing scalar values normalized to null.
  for (const column of Object.keys(properties)) {
    const fieldSchema = properties[column]
    const node = byColumn.get(column.toLowerCase())
    if (fieldSchema === undefined || node === undefined) {
      continue
    }
    entries.push([
      node.name,
      transformValue(
        readColumn(record, column),
        fieldSchema,
        node.children ?? [],
        node.map,
        node.name
      ),
    ])
  }
  // fromEntries defines own properties, so an API name such as `__proto__` is
  // kept as a key instead of setting the prototype of the result.
  return Object.fromEntries(entries)
}

/** The `{ key, value }` entries of an engine map value, or `undefined` when it is none. */
function readMapEntries(
  value: unknown
): { key: unknown; value: unknown; fromObject: boolean }[] | undefined {
  if (value instanceof Map) {
    return [...value.entries()].map(([key, item]) => ({
      key,
      value: item,
      fromObject: false,
    }))
  }
  if (Array.isArray(value)) {
    const entries: { key: unknown; value: unknown; fromObject: boolean }[] = []
    for (const element of value) {
      if (
        typeof element !== "object" ||
        element === null ||
        Array.isArray(element) ||
        !Object.hasOwn(element, "key")
      ) {
        return undefined
      }
      const entry = element as { key: unknown; value?: unknown }
      entries.push({ key: entry.key, value: entry.value, fromObject: false })
    }
    return entries
  }
  if (typeof value === "object" && value !== null && isPlainObject(value)) {
    return Object.entries(value).map(([key, item]) => ({
      key,
      value: item,
      fromObject: true,
    }))
  }
  return undefined
}

/**
 * Makes a map key match its key type.
 *
 * A key that came from an object key is always a string: `Integer`, `Float`
 * and `UnsignedInteger` keys are read back as numbers and `Boolean` keys as
 * booleans. A `BigInt` key stays a string, because a number would round it.
 * Other keys (a `Map` or an entries list) are converted like a field value.
 *
 * @throws {RangeError} When an `UnsignedInteger` key is not an integer from 0
 *   to 2^53 − 1 or an `Integer` key is a `bigint`.
 */
function typeMapKey(
  key: unknown,
  node: EndpointFieldNode | undefined,
  fromObject: boolean
): unknown {
  if (node === undefined) {
    return key
  }
  const kind = kindOfNode(node)
  if (kind === "decimal" && fromObject) {
    // The key of an object has no scale: it stays the text the engine sent.
    return key
  }
  if (typeof key !== "string" || !fromObject) {
    return kind === undefined
      ? key
      : convertScalar(kind, key, node.name, node.scale)
  }
  if (kind === "integer" || kind === "float") {
    const number = Number(key)
    return key.trim() !== "" && Number.isFinite(number) ? number : key
  }
  if (kind === "unsigned") {
    return convertScalar(
      kind,
      INTEGER_TEXT.test(key) ? Number(key) : key,
      "key"
    )
  }
  if (node.type === "Boolean") {
    if (key === "true") {
      return true
    }
    if (key === "false") {
      return false
    }
  }
  return key
}
/**
 * Converts the engine value of a map field to the chosen form.
 *
 * The engine delivers a plain object (ClickHouse, Trino), a `Map` or a list of
 * `{ key, value }` entries (DuckDB). `"entries"` returns a list of
 * `{ key, value }` objects in source order, with the value transformed
 * against the `value` node. `"object"` returns one plain object; a value is
 * passed through as the engine delivered it, except that a `bigint` becomes a
 * string of digits (JSON cannot carry it). A value that is none of these is
 * kept as is.
 */
function transformMapValue(
  value: unknown,
  schema: TransformSchema,
  nodes: readonly EndpointFieldNode[],
  map: MapFormat
): unknown {
  if (value === null || value === undefined) {
    return null
  }
  const entries = readMapEntries(value)
  if (entries === undefined) {
    return value
  }
  if (map === "object") {
    // fromEntries defines own properties, so a key `__proto__` is kept.
    return Object.fromEntries(
      entries.map((entry) => [String(entry.key), stringifyBigInts(entry.value)])
    )
  }
  const keyNode = nodes.find((node) => node.name === "key")
  const valueNode = nodes.find((node) => node.name === "value")
  const itemProperties = schema.items?.properties ?? {}
  const valueSchema: TransformSchema =
    itemProperties[valueNode?.column ?? "value"] ?? {}
  return entries.map((entry) => ({
    key: typeMapKey(entry.key, keyNode, entry.fromObject),
    value: transformValue(
      entry.value,
      valueSchema,
      valueNode?.children ?? [],
      valueNode?.map,
      valueNode?.name ?? "value"
    ),
  }))
}

/**
 * Transforms a single value according to its field schema.
 *
 * - Object values recurse via `schema.properties`.
 * - Array values recurse via `schema.items` (objects are transformed
 *   element-by-element, integer scalars are converted per element).
 * - Scalar values are copied through, normalizing `null`/`undefined` to `null`;
 *   integer-like scalars are made to match their field type.
 */
function transformValue(
  value: unknown,
  schema: TransformSchema,
  nodes: readonly EndpointFieldNode[],
  map?: MapFormat,
  name = ""
): unknown {
  if (map !== undefined) {
    return transformMapValue(value, schema, nodes, map)
  }
  if (schema.type === "object") {
    if (value === null || value === undefined) {
      return null
    }
    if (
      typeof value !== "object" ||
      Array.isArray(value) ||
      !isPlainObject(value)
    ) {
      // Schema expects an object but the value is not a plain one: preserve
      // as-is.
      return value
    }
    return transformObjectRecord(
      value as Record<string, unknown>,
      schema,
      nodes
    )
  }
  if (schema.type === "array") {
    if (value === null || value === undefined) {
      return null
    }
    if (!Array.isArray(value)) {
      return value
    }
    const itemSchema = schema.items
    if (itemSchema === undefined) {
      return value
    }
    if (!isStructuralType(itemSchema.type)) {
      const itemKind = kindOfSchema(itemSchema)
      return itemKind === undefined
        ? value
        : value.map((element) =>
            convertScalar(itemKind, element, name, itemSchema.scale)
          )
    }
    return value.map((element) => transformValue(element, itemSchema, nodes))
  }
  // Scalar field: normalize null-ish to null, otherwise preserve.
  const kind = kindOfSchema(schema)
  return kind === undefined
    ? (value ?? null)
    : convertScalar(kind, value, name, schema.scale)
}

/**
 * Transforms keyed raw records against a schema.
 *
 * @param input - Records, schema, and the field map of the root level.
 * @returns A new array of transformed records keyed by API names.
 */
export function transformRecords(
  input: TransformRecordsInput
): Record<string, unknown>[] {
  const { records, schema, fields } = input
  return records.map((record) => transformObjectRecord(record, schema, fields))
}
