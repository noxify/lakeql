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
    case "decimal": {
      return renderDecimalType(node.precision, node.scale)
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

/** The largest precision of a Hive `DECIMAL`. */
const MAX_HIVE_DECIMAL_PRECISION = 38
/**
 * Renders `DECIMAL(p, s)`. Both numbers are checked, because they end up in
 * the statement text.
 */
function renderDecimalType(precision: number, scale: number): string {
  if (precision > MAX_HIVE_DECIMAL_PRECISION) {
    throw new Error(
      `DECIMAL precision must be at most ${MAX_HIVE_DECIMAL_PRECISION} for a Hive table`
    )
  }
  if (
    !Number.isInteger(precision) ||
    !Number.isInteger(scale) ||
    precision < 1 ||
    scale < 0 ||
    scale > precision
  ) {
    throw new Error(
      "DECIMAL needs an integer precision and scale, with 0 <= scale <= precision"
    )
  }
  return `DECIMAL(${precision}, ${scale})`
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
 * `$` or a space, even when the name is quoted. Within one level, the top
 * level or the fields of one row, two names must not differ only by case:
 * Trino refuses such top-level columns, and Hive creates a table with such
 * nested fields that no write can fill. The rules were verified against
 * Trino's Hive connector. The write paths run this check on the table
 * definition before they upload a file or create a table, so the failure is
 * clear and nothing is left behind.
 *
 * @param columns - The top-level columns of the table definition.
 * @throws {Error} Naming the refused character or the colliding name and the
 *   column or the full field path.
 */
export function assertHiveColumnNames(
  columns: readonly { name: string; type: ColumnTypeNode }[]
): void {
  assertNoCaseCollision(
    columns.map((column) => column.name),
    [],
    "Trino does not allow two columns whose names differ only by case"
  )
  for (const column of columns) {
    if (column.name.includes(",")) {
      throw new Error(
        `Hive does not allow ',' in column names; set a different column for "${column.name}"`
      )
    }
    visit(column.type, [column.name])
  }
}

/**
 * Throws when two names of one level fold to the same lower-case name, the
 * way Trino compares identifiers. `path` is the path of the level.
 */
function assertNoCaseCollision(
  names: readonly string[],
  path: readonly string[],
  rule: string
): void {
  const seen = new Map<string, string>()
  for (const name of names) {
    const key = name.toLowerCase()
    const first = seen.get(key)
    if (first !== undefined && first !== name) {
      const at = (n: string) => [...path, n].join(".")
      throw new Error(
        `${rule}; set a different column for "${at(name)}" ("${at(first)}" already exists)`
      )
    }
    seen.set(key, first ?? name)
  }
}

/** Walks a type tree; `path` holds the names from the top-level column down. */
function visit(node: ColumnTypeNode, path: readonly string[]): void {
  switch (node.kind) {
    case "scalar":
    case "decimal": {
      return
    }
    case "array": {
      visit(node.item, path)
      return
    }
    case "row": {
      assertNoCaseCollision(
        node.fields.map((field) => field.name),
        path,
        "Hive does not allow two nested fields whose names differ only by case"
      )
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
