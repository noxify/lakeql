import type { EndpointFieldNode } from "@lakeql/schema-generator/endpoint-schema"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function mapValue(value: unknown, node: EndpointFieldNode): unknown {
  const { children } = node

  if (children === undefined) {
    return value
  }

  if (Array.isArray(value)) {
    return value.map((item: unknown) =>
      isRecord(item) ? toColumns(item, children) : item
    )
  }

  return isRecord(value) ? toColumns(value, children) : value
}

/**
 * Renames a record from API names to real columns, recursively through
 * `Object` fields and `Array` items of objects. Keys that are absent from the
 * input stay absent, so no key is created for an omitted optional field; keys
 * the field map does not know are dropped; scalar arrays pass through.
 *
 * The field map includes the auto-fill companion columns (such as
 * `created_at_year`), so a record that carries them keeps them. The server
 * overwrites those columns on write, whatever value the record holds.
 *
 * Run it after validating the record with its API keys.
 *
 * @param record - A record keyed by API names.
 * @param fields - One level of the field map, see {@link endpointFieldMap}.
 * @returns A new record keyed by the effective columns.
 */
export function toColumns(
  record: Record<string, unknown>,
  fields: readonly EndpointFieldNode[]
): Record<string, unknown> {
  const byName = new Map(fields.map((node) => [node.name, node]))

  // fromEntries defines own properties, so a column named `__proto__` is kept.
  return Object.fromEntries(
    Object.entries(record).flatMap(([name, value]) => {
      const node = byName.get(name)
      return node === undefined ? [] : [[node.column, mapValue(value, node)]]
    })
  )
}
