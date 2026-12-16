import { parseDecimalParameters } from "@lakeql/datasource"
import type { ParsedColumnType, PrimitiveType } from "@lakeql/datasource"

/**
 * A test-only parser for the DuckDB type text in `information_schema`
 * (`STRUCT(city VARCHAR, zip INTEGER)`, `VARCHAR[]`, `MAP(VARCHAR, INTEGER)`,
 * `DECIMAL(18,3)`, `HUGEINT`, `TIMESTAMP WITH TIME ZONE`). It exists to check
 * that the neutral tree can carry DuckDB types; no DuckDB adapter ships with
 * it.
 */
const LEAVES: Record<string, PrimitiveType> = {
  VARCHAR: "String",
  INTEGER: "Integer",
  BIGINT: "Integer",
  HUGEINT: "Integer",
  DOUBLE: "Float",
  DECIMAL: "Decimal",
  BOOLEAN: "Boolean",
  DATE: "Date",
  TIMESTAMP: "DateTime",
  "TIMESTAMP WITH TIME ZONE": "DateTime",
}

/** Splits `text` at top-level commas. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (const [index, char] of [...text].entries()) {
    if (char === "(") {
      depth += 1
    } else if (char === ")") {
      depth -= 1
    } else if (char === "," && depth === 0) {
      parts.push(text.slice(start, index).trim())
      start = index + 1
    }
  }
  parts.push(text.slice(start).trim())
  return parts
}

/** Parses a DuckDB type text into the neutral tree. */
export function parseDuckDbType(type: string): ParsedColumnType {
  const text = type.trim()
  if (text.endsWith("[]")) {
    return { kind: "array", item: parseDuckDbType(text.slice(0, -2)) }
  }
  const container = /^(?<name>STRUCT|MAP)\((?<body>.*)\)$/su.exec(text)?.groups
  if (container?.name === "MAP" && container.body !== undefined) {
    const [key, value] = splitTopLevel(container.body)
    if (key === undefined || value === undefined) {
      return { kind: "unreadable", sourceType: type }
    }
    return {
      kind: "map",
      key: parseDuckDbType(key),
      value: parseDuckDbType(value),
    }
  }
  if (container?.name === "STRUCT" && container.body !== undefined) {
    return {
      kind: "row",
      fields: splitTopLevel(container.body).map((field) => {
        const space = field.indexOf(" ")
        return {
          name: field.slice(0, space),
          type: parseDuckDbType(field.slice(space + 1)),
        }
      }),
    }
  }
  const leaf = LEAVES[text.replace(/\(.*\)$/u, "")]
  if (leaf === undefined) {
    return { kind: "unreadable", sourceType: type }
  }
  return leaf === "Decimal"
    ? { kind: "primitive", type: leaf, ...parseDecimalParameters(text) }
    : { kind: "primitive", type: leaf }
}
