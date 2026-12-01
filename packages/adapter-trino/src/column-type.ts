import type { ColumnTypeNode } from "@lakeql/datasource"

import { quoteIdentifier } from "./sql-helpers"

/**
 * Renders a structured column type as Trino DDL.
 *
 * Scalars come from a closed set and are rendered by an exhaustive `switch`;
 * row field names are quoted with {@link quoteIdentifier}. Nothing is parsed
 * and no caller-provided string reaches the output unquoted.
 *
 * @param node - The column type tree.
 * @returns The Trino type text, for example `ARRAY(ROW("a b" VARCHAR))`.
 * @throws {Error} When a row field name is empty or contains control
 *   characters, or the node is not a known kind.
 */
export function renderColumnType(node: ColumnTypeNode): string {
  switch (node.kind) {
    case "scalar": {
      return renderScalar(node.name)
    }
    case "array": {
      return `ARRAY(${renderColumnType(node.item)})`
    }
    case "row": {
      if (node.fields.length === 0) {
        throw new Error("Row column type must have at least one field")
      }
      const fields = node.fields
        .map((f) => `${quoteIdentifier(f.name)} ${renderColumnType(f.type)}`)
        .join(", ")
      return `ROW(${fields})`
    }
    default: {
      const unknownNode: never = node
      throw new Error(
        `Unsupported column type node: ${JSON.stringify(unknownNode)}`
      )
    }
  }
}

/** Renders one scalar of the closed set. */
function renderScalar(
  name: Extract<ColumnTypeNode, { kind: "scalar" }>["name"]
) {
  switch (name) {
    case "VARCHAR": {
      return "VARCHAR"
    }
    case "BIGINT": {
      return "BIGINT"
    }
    case "DOUBLE": {
      return "DOUBLE"
    }
    case "BOOLEAN": {
      return "BOOLEAN"
    }
    case "TIMESTAMP(3)": {
      return "TIMESTAMP(3)"
    }
    default: {
      const unknownName: never = name
      throw new Error(`Unsupported scalar column type: ${String(unknownName)}`)
    }
  }
}

/**
 * Rejects nested field names the Hive metastore cannot store.
 *
 * The metastore refuses `-` in struct field names even when the name is
 * quoted (verified against Trino's Hive connector), while top-level column
 * names with `-` work. The storage write path runs this check on the table
 * definition before it uploads any file, so the failure is clear and nothing
 * is left behind.
 *
 * @param columns - The top-level columns of the table definition.
 * @throws {Error} Naming the full field path and the rule, when a nested
 *   field name contains `-`.
 */
export function assertHiveStructFieldNames(
  columns: readonly { name: string; type: ColumnTypeNode }[]
): void {
  for (const column of columns) {
    visit(column.type, [column.name])
  }
}

/** Walks a type tree; `path` holds the names from the top-level column down. */
function visit(node: ColumnTypeNode, path: readonly string[]): void {
  switch (node.kind) {
    case "scalar": {
      return
    }
    case "array": {
      visit(node.item, path)
      return
    }
    case "row": {
      for (const field of node.fields) {
        const fieldPath = [...path, field.name]
        if (field.name.includes("-")) {
          throw new Error(
            `Hive does not allow '-' in nested field names; set a different column for "${fieldPath.join(".")}"`
          )
        }
        visit(field.type, fieldPath)
      }
      return
    }
    default: {
      const unknownNode: never = node
      throw new Error(
        `Unsupported column type node: ${JSON.stringify(unknownNode)}`
      )
    }
  }
}
