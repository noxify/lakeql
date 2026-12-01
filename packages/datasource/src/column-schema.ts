import type { ColumnTypeNode } from "./types/column-type"

/**
 * The part of a JSON Schema that determines a column type. Structural, so any
 * JSON Schema type with these optional keys is accepted.
 */
export interface ColumnSchema {
  /** JSON Schema type; a union such as `["string", "null"]` uses its first non-null member. */
  type?: string | string[]
  /** JSON Schema format; `"date-time"` on a string maps to `TIMESTAMP(3)`. */
  format?: string
  /** Object properties keyed by real column name, in column order. */
  properties?: Record<string, ColumnSchema>
  /** Array item schema. */
  items?: ColumnSchema
}

/**
 * A top-level table column: the real column name and its structured type.
 */
export interface ColumnDefinition {
  /** Real column name, used as plain data; adapters quote it when rendering. */
  name: string
  /** Structured type tree of the column. */
  type: ColumnTypeNode
}

/**
 * Derives the typed column definitions of a table from a JSON Schema. The
 * property keys are the real column names; the order is the schema's key
 * order.
 *
 * Objects with properties become `row` nodes and arrays become `array` nodes,
 * at any depth. An object without properties is `VARCHAR`, and an array
 * without items has `VARCHAR` items. Row field names stay verbatim data.
 *
 * @param schema - The schema keyed by real column name at every level.
 * @returns One column per top-level property, with a structured type tree.
 */
export function jsonSchemaToColumns(schema: ColumnSchema): ColumnDefinition[] {
  const { properties } = schema
  if (!properties) {
    return []
  }
  return Object.entries(properties).map(([name, fieldSchema]) => ({
    name,
    type: resolveColumnType(fieldSchema),
  }))
}

/** Resolves one JSON Schema field to a structured column type. */
function resolveColumnType(schema: ColumnSchema): ColumnTypeNode {
  const type = Array.isArray(schema.type)
    ? (schema.type.find((t) => t !== "null") ?? "string")
    : (schema.type ?? "string")

  switch (type) {
    case "string": {
      return {
        kind: "scalar",
        name: schema.format === "date-time" ? "TIMESTAMP(3)" : "VARCHAR",
      }
    }
    case "integer": {
      return { kind: "scalar", name: "BIGINT" }
    }
    case "number": {
      return { kind: "scalar", name: "DOUBLE" }
    }
    case "boolean": {
      return { kind: "scalar", name: "BOOLEAN" }
    }
    case "object": {
      if (!schema.properties) {
        return { kind: "scalar", name: "VARCHAR" }
      }
      return {
        kind: "row",
        fields: Object.entries(schema.properties).map(([name, field]) => ({
          name,
          type: resolveColumnType(field),
        })),
      }
    }
    case "array": {
      return {
        kind: "array",
        item: schema.items
          ? resolveColumnType(schema.items)
          : { kind: "scalar", name: "VARCHAR" },
      }
    }
    default: {
      return { kind: "scalar", name: "VARCHAR" }
    }
  }
}
