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
 * One character the Hive metastore accepts in a struct field name: a Unicode
 * letter or decimal digit, `_`, `.`, `$` or the ASCII space. Measured against
 * Trino 479's Hive connector; it matches the type parser of the metastore.
 */
const HIVE_STRUCT_FIELD_CHAR = /^[\p{L}\p{Nd}_.$ ]$/u

/** Shows a printable character in quotes and any other as its code point. */
function describeChar(char: string): string {
  if (/^[\p{L}\p{N}\p{P}\p{S}]$/u.test(char)) {
    return `'${char}'`
  }
  const code = char.codePointAt(0) ?? 0
  return `U+${code.toString(16).toUpperCase().padStart(4, "0")}`
}

/** Returns the first character of `name` that Hive refuses, if any. */
function findInvalidStructFieldChar(name: string): string | undefined {
  for (const char of name) {
    // The metastore checks UTF-16 units, so a character outside the Basic
    // Multilingual Plane (an emoji, for example) fails as a surrogate.
    const code = char.codePointAt(0) ?? 0
    if (code > 0xff_ff || !HIVE_STRUCT_FIELD_CHAR.test(char)) {
      return char
    }
  }
  return undefined
}

/**
 * Rejects column and nested field names the Hive metastore cannot store.
 *
 * Top-level column names may contain any character except `,`; Trino's Hive
 * connector refuses a comma there. Nested struct field names are stricter:
 * the metastore refuses any character other than a letter, a digit, `_`, `.`,
 * `$` or a space, even when the name is quoted. Both rules were verified
 * against Trino's Hive connector. The write paths run this check on the table
 * definition before they upload a file or create a table, so the failure is
 * clear and nothing is left behind.
 *
 * @param columns - The top-level columns of the table definition.
 * @throws {Error} Naming the refused character and the column or the full
 *   field path, when a name contains a character Hive refuses.
 */
export function assertHiveColumnNames(
  columns: readonly { name: string; type: ColumnTypeNode }[]
): void {
  for (const column of columns) {
    if (column.name.includes(",")) {
      throw new Error(
        `Hive does not allow ',' in column names; set a different column for "${column.name}"`
      )
    }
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
        const invalid = findInvalidStructFieldChar(field.name)
        if (invalid !== undefined) {
          throw new Error(
            `Hive does not allow ${describeChar(invalid)} in nested field names; set a different column for "${fieldPath.join(".")}"`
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
