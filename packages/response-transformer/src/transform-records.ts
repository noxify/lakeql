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
 * @module
 */

import type { EndpointFieldNode } from "@lakeql/datasource"

/**
 * Minimal JSON-Schema subset interpreted by {@link transformRecords}.
 */
export interface TransformSchema {
  /** JSON-Schema type. Only `"object"` and `"array"` trigger recursion. */
  type?: string
  /** Property schemas for `"object"` types, keyed by the real column. */
  properties?: Record<string, TransformSchema>
  /** Item schema for `"array"` types. */
  items?: TransformSchema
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
        node.children ?? []
      ),
    ])
  }
  // fromEntries defines own properties, so an API name such as `__proto__` is
  // kept as a key instead of setting the prototype of the result.
  return Object.fromEntries(entries)
}

/**
 * Transforms a single value according to its field schema.
 *
 * - Object values recurse via `schema.properties`.
 * - Array values recurse via `schema.items` (scalars pass through, objects
 *   are transformed element-by-element).
 * - Scalar values are copied through, normalizing `null`/`undefined` to `null`.
 */
function transformValue(
  value: unknown,
  schema: TransformSchema,
  nodes: readonly EndpointFieldNode[]
): unknown {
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
    // Arrays of scalars (or no item schema) pass through unchanged.
    if (itemSchema === undefined || !isStructuralType(itemSchema.type)) {
      return value
    }
    return value.map((element) => transformValue(element, itemSchema, nodes))
  }
  // Scalar field: normalize null-ish to null, otherwise preserve.
  return value ?? null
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
