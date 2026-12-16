/**
 * Column types of the ClickHouse write path.
 *
 * {@link WriteType} is the type model the write path validates values
 * against. It comes from two sources: the neutral {@link ColumnTypeNode} tree
 * of a write schema (rendered as DDL for a table the adapter creates) and the
 * type string of an existing column (read from `system.columns`). Both end in
 * the same model, so a value is checked the same way for a new and for an
 * existing table.
 *
 * @module
 */

import type { ColumnTypeNode, ScalarColumnType } from "@lakeql/datasource"

import { quoteIdentifier } from "./sql-helpers"

/** Width in bits of a ClickHouse integer type. */
export type IntBits = 8 | 16 | 32 | 64 | 128 | 256

/**
 * A ClickHouse type as far as the write path needs it. Leaves keep their
 * ClickHouse type `text` so DDL can be rendered from them.
 */
export type WriteType =
  | { kind: "string"; text: string; maxBytes?: number }
  | { kind: "int"; text: string; bits: IntBits; signed: boolean }
  | { kind: "float"; text: string; bits: 32 | 64 }
  | { kind: "decimal"; text: string; precision: number; scale: number }
  | { kind: "bool"; text: string }
  | { kind: "date"; text: string; wide: boolean }
  | { kind: "datetime"; text: string; precision: number; wide: boolean }
  | { kind: "nullable"; inner: WriteType }
  | { kind: "array"; item: WriteType }
  | { kind: "tuple"; fields: readonly { name?: string; type: WriteType }[] }
  | { kind: "map"; key: WriteType; value: WriteType }
  | { kind: "unsupported"; text: string }

/** A column the write path sends values for. */
export interface WriteColumn {
  /** Real column name. */
  name: string
  /** Type the column values are validated against. */
  type: WriteType
}

/** The largest precision of a ClickHouse `Decimal` (`Decimal256`). */
const MAX_DECIMAL_PRECISION = 76
const SCALAR_TYPES: Record<ScalarColumnType, WriteType> = {
  VARCHAR: { kind: "string", text: "String" },
  BIGINT: { kind: "int", text: "Int64", bits: 64, signed: true },
  DOUBLE: { kind: "float", text: "Float64", bits: 64 },
  BOOLEAN: { kind: "bool", text: "Bool" },
  "TIMESTAMP(3)": {
    kind: "datetime",
    text: "DateTime64(3, 'UTC')",
    precision: 3,
    wide: true,
  },
}

/**
 * Builds the write type of a neutral column type.
 *
 * Scalars are `Nullable` unless `nullable` is `false`, and so are the
 * elements of arrays and tuples. Arrays, tuples and maps are never wrapped,
 * because ClickHouse does not allow `Nullable` around them.
 *
 * @param node - The neutral column type.
 * @param nullable - Whether a scalar is wrapped in `Nullable`.
 * @returns The write type.
 * @throws {Error} For a row without fields or an unknown node.
 */
export function toWriteType(
  node: ColumnTypeNode,
  nullable: boolean
): WriteType {
  switch (node.kind) {
    case "scalar": {
      const scalar = SCALAR_TYPES[node.name]
      return nullable ? { kind: "nullable", inner: scalar } : scalar
    }
    case "decimal": {
      const { precision, scale } = node
      if (
        !Number.isInteger(precision) ||
        !Number.isInteger(scale) ||
        precision < 1 ||
        precision > MAX_DECIMAL_PRECISION ||
        scale < 0 ||
        scale > precision
      ) {
        throw new Error(
          `Decimal column type needs an integer precision from 1 to ${MAX_DECIMAL_PRECISION} and a scale from 0 to the precision`
        )
      }
      const decimal: WriteType = {
        kind: "decimal",
        text: `Decimal(${precision}, ${scale})`,
        precision,
        scale,
      }
      return nullable ? { kind: "nullable", inner: decimal } : decimal
    }
    case "array": {
      return { kind: "array", item: toWriteType(node.item, true) }
    }
    case "row": {
      if (node.fields.length === 0) {
        throw new Error("Row column type must have at least one field")
      }
      return {
        kind: "tuple",
        fields: node.fields.map((field) => ({
          name: field.name,
          type: toWriteType(field.type, true),
        })),
      }
    }
    default: {
      const unknownNode: never = node
      throw new Error(
        `Unsupported column type node: ${JSON.stringify(unknownNode)}`
      )
    }
  }
}

/**
 * Renders a write type as ClickHouse DDL. Tuple field names are quoted.
 *
 * @param type - A type built by {@link toWriteType}.
 * @returns The ClickHouse type text, for example `Array(Nullable(String))`.
 * @throws {Error} When a tuple field name is empty or has control characters.
 */
export function renderWriteType(type: WriteType): string {
  switch (type.kind) {
    case "nullable": {
      return `Nullable(${renderWriteType(type.inner)})`
    }
    case "array": {
      return `Array(${renderWriteType(type.item)})`
    }
    case "tuple": {
      const fields = type.fields.map((field) =>
        field.name === undefined
          ? renderWriteType(field.type)
          : `${quoteIdentifier(field.name)} ${renderWriteType(field.type)}`
      )
      return `Tuple(${fields.join(", ")})`
    }
    case "map": {
      return `Map(${renderWriteType(type.key)}, ${renderWriteType(type.value)})`
    }
    default: {
      return type.text
    }
  }
}

/** Splits `text` at top-level commas, ignoring commas in brackets and quotes. */
function splitArguments(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | undefined
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string
    if (quote !== undefined) {
      if (char === "\\") {
        index += 1
      } else if (char === quote) {
        quote = undefined
      }
    } else if (char === "'" || char === '"' || char === "`") {
      quote = char
    } else if (char === "(") {
      depth += 1
    } else if (char === ")") {
      depth -= 1
    } else if (char === "," && depth === 0) {
      parts.push(text.slice(start, index))
      start = index + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map((part) => part.trim())
}

/** Reads a quoted tuple element name; returns the name and the rest. */
function readQuotedName(
  text: string
): { name: string; rest: string } | undefined {
  const [quote] = text
  if (quote !== "`" && quote !== '"') {
    return undefined
  }
  let name = ""
  for (let index = 1; index < text.length; index += 1) {
    const char = text[index] as string
    if (char === "\\") {
      name += text[index + 1] ?? ""
      index += 1
    } else if (char === quote) {
      if (text[index + 1] === quote) {
        name += quote
        index += 1
      } else {
        return { name, rest: text.slice(index + 1).trim() }
      }
    } else {
      name += char
    }
  }
  return undefined
}

/** Splits one tuple element into its optional name and its type text. */
function splitTupleElement(text: string): { name?: string; type: string } {
  const quoted = readQuotedName(text)
  if (quoted !== undefined) {
    return { name: quoted.name, type: quoted.rest }
  }
  const named = /^(?<name>[A-Za-z_]\w*)\s+(?<type>\S.*)$/su.exec(text)
  if (named?.groups?.name !== undefined && named.groups.type !== undefined) {
    return { name: named.groups.name, type: named.groups.type }
  }
  return { type: text }
}

const HEAD = /^(?<name>[A-Za-z_]\w*)(?:\((?<args>.*)\))?$/su
const INTEGER = /^(?<unsigned>U?)Int(?<bits>8|16|32|64|128|256)$/u
/** Types ClickHouse stores as text that the server checks itself. */
const STRING_TYPES: ReadonlySet<string> = new Set([
  "string",
  "uuid",
  "ipv4",
  "ipv6",
  "enum8",
  "enum16",
])
const DECIMAL_TYPES: ReadonlySet<string> = new Set([
  "decimal",
  "decimal32",
  "decimal64",
  "decimal128",
  "decimal256",
])
const DECIMAL_FIXED: Record<string, number> = {
  decimal32: 9,
  decimal64: 18,
  decimal128: 38,
  decimal256: 76,
}

/** Maximum nesting the parser reads. */
const MAX_DEPTH = 32

function unsupported(text: string): WriteType {
  return { kind: "unsupported", text }
}

function parseDecimal(lower: string, args: string[], text: string): WriteType {
  const numbers = args.map(Number)
  if (numbers.some((n) => !Number.isInteger(n) || n < 0)) {
    return unsupported(text)
  }
  const [first = 0, second = 0] = numbers
  if (lower === "decimal") {
    return args.length === 2
      ? { kind: "decimal", text, precision: first, scale: second }
      : unsupported(text)
  }
  const precision = DECIMAL_FIXED[lower]
  return precision !== undefined && args.length === 1
    ? { kind: "decimal", text, precision, scale: first }
    : unsupported(text)
}

function parseDateTime64(text: string, args: string[]): WriteType {
  const precision = Number(args[0])
  return args.length >= 1 &&
    args.length <= 2 &&
    Number.isInteger(precision) &&
    precision >= 0 &&
    precision <= 9
    ? { kind: "datetime", text, precision, wide: true }
    : unsupported(text)
}

function parseWrapped(
  lower: string,
  args: string[],
  depth: number
): WriteType | undefined {
  const [first = "", second = ""] = args
  switch (lower) {
    case "nullable": {
      return args.length === 1
        ? { kind: "nullable", inner: parseAt(first, depth + 1) }
        : undefined
    }
    case "lowcardinality": {
      return args.length === 1 ? parseAt(first, depth + 1) : undefined
    }
    case "simpleaggregatefunction": {
      // The first argument is the aggregate function, the second the type.
      return args.length === 2 ? parseAt(second, depth + 1) : undefined
    }
    case "array": {
      return args.length === 1
        ? { kind: "array", item: parseAt(first, depth + 1) }
        : undefined
    }
    case "map": {
      return args.length === 2
        ? {
            kind: "map",
            key: parseAt(first, depth + 1),
            value: parseAt(second, depth + 1),
          }
        : undefined
    }
    case "tuple": {
      const elements = args.map(splitTupleElement)
      const named = elements.filter((element) => element.name !== undefined)
      return elements.length > 0 &&
        (named.length === 0 || named.length === elements.length)
        ? {
            kind: "tuple",
            fields: elements.map((element) => ({
              name: element.name,
              type: parseAt(element.type, depth + 1),
            })),
          }
        : undefined
    }
    default: {
      return undefined
    }
  }
}

function parseAt(source: string, depth: number): WriteType {
  const text = source.trim()
  if (depth > MAX_DEPTH) {
    return unsupported(text)
  }
  const head = HEAD.exec(text)
  const name = head?.groups?.name
  if (name === undefined) {
    return unsupported(text)
  }
  const args =
    head?.groups?.args === undefined || head.groups.args.trim() === ""
      ? []
      : splitArguments(head.groups.args)
  const lower = name.toLowerCase()
  const wrapped = parseWrapped(lower, args, depth)
  if (wrapped !== undefined) {
    return wrapped
  }
  const integer = INTEGER.exec(name)?.groups
  if (integer !== undefined && args.length === 0) {
    return {
      kind: "int",
      text,
      bits: Number(integer.bits) as IntBits,
      signed: integer.unsigned === "",
    }
  }
  return parseLeaf(lower, args, text)
}

/** Parses the leaf types that need no nesting. */
function parseLeaf(lower: string, args: string[], text: string): WriteType {
  if (STRING_TYPES.has(lower)) {
    return { kind: "string", text }
  }
  if (DECIMAL_TYPES.has(lower)) {
    return parseDecimal(lower, args, text)
  }
  switch (lower) {
    case "fixedstring": {
      const length = Number(args[0])
      return Number.isInteger(length) && length > 0
        ? { kind: "string", text, maxBytes: length }
        : unsupported(text)
    }
    case "float32": {
      return { kind: "float", text, bits: 32 }
    }
    case "float64": {
      return { kind: "float", text, bits: 64 }
    }
    case "bool":
    case "boolean": {
      return { kind: "bool", text }
    }
    case "date": {
      return { kind: "date", text, wide: false }
    }
    case "date32": {
      return { kind: "date", text, wide: true }
    }
    case "datetime": {
      return { kind: "datetime", text, precision: 0, wide: false }
    }
    case "datetime64": {
      return parseDateTime64(text, args)
    }
    default: {
      return unsupported(text)
    }
  }
}

/**
 * Parses a ClickHouse type string, as `system.columns` reports it, into the
 * write type. `LowCardinality` and `SimpleAggregateFunction` are transparent.
 * Never throws: a type the write path cannot fill (`JSON`, `Variant`,
 * `Dynamic`, `AggregateFunction`, `Nested`, the geo types, text the grammar
 * does not read) becomes an `unsupported` node, which fails only when a
 * value is written to the column.
 *
 * @param source - The ClickHouse type text.
 * @returns The write type.
 */
export function parseWriteType(source: string): WriteType {
  return parseAt(source, 0)
}

/**
 * Whether a column of this type accepts `null`.
 *
 * @param type - A write type.
 * @returns `true` for `Nullable(T)`.
 */
export function isNullable(type: WriteType): boolean {
  return type.kind === "nullable"
}
