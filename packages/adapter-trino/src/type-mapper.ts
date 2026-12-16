/**
 * Trino type mapping: parses the type strings of the Trino metadata into the
 * adapter-neutral {@link ParsedColumnType} tree.
 *
 * The grammar reads `array(T)`, `row(name T, ...)` and `map(K, V)` by bracket
 * depth. Everything else is a leaf and keeps its exact text, so multi-word and
 * multi-parameter types (`timestamp(3) with time zone`, `decimal(10, 2)`)
 * stay whole for the leaf lookup. A `decimal` leaf carries its precision and
 * scale (`decimal` without parentheses is `(38, 0)`, the Trino default).
 *
 * @module
 */
import { createTypeMapper, parseDecimalParameters } from "@lakeql/datasource"
import type {
  ColumnTypeParser,
  LeafTypeMapper,
  ParsedColumnType,
  ParsedRowField,
  PrimitiveType,
} from "@lakeql/datasource"
/** Maps normalized Trino types to LakeQL {@link PrimitiveType}s. */
const TRINO_TO_PRIMITIVE: Record<string, PrimitiveType> = {
  varchar: "String",
  char: "String",
  text: "String",
  json: "String",
  uuid: "String",
  varbinary: "String",
  bigint: "BigInt",
  integer: "Integer",
  int: "Integer",
  smallint: "Integer",
  tinyint: "Integer",
  double: "Float",
  real: "Float",
  decimal: "Decimal",
  numeric: "Decimal",
  boolean: "Boolean",
  date: "Date",
  timestamp: "DateTime",
  "timestamp with time zone": "DateTime",
}

/** Deepest `array(...)` / `row(...)` / `map(...)` nesting the parser reads. */
const MAX_DEPTH = 128

class UnreadableTypeError extends Error {
  override readonly name = "UnreadableTypeError"
}

/**
 * Reads one Trino type from `source` by bracket depth.
 *
 * @throws {UnreadableTypeError} When the text is not a type the grammar reads.
 */
function readType(
  source: string,
  toPrimitive: LeafTypeMapper
): ParsedColumnType {
  let pos = 0
  const fail = (): never => {
    throw new UnreadableTypeError(
      `Cannot read type at position ${pos}: ${source}`
    )
  }
  const skipSpaces = (): void => {
    while (/\s/u.test(source[pos] ?? "")) {
      pos += 1
    }
  }
  /** Consumes `char` after optional spaces when it is next. */
  const accept = (char: string): boolean => {
    skipSpaces()
    if (source[pos] === char) {
      pos += 1
      return true
    }
    return false
  }
  /** Consumes `keyword(` after optional spaces when it is next. */
  const acceptContainer = (keyword: string): boolean => {
    skipSpaces()
    const start = pos
    if (!source.startsWith(keyword, start)) {
      return false
    }
    pos = start + keyword.length
    if (accept("(")) {
      return true
    }
    pos = start
    return false
  }
  /** A quoted name (`""` is a quote) or a run up to the next space or bracket. */
  const readFieldName = (): string => {
    skipSpaces()
    if (source[pos] === '"') {
      let name = ""
      pos += 1
      for (;;) {
        const char = source[pos]
        if (char === undefined) {
          return fail()
        }
        pos += 1
        if (char !== '"') {
          name += char
        } else if (source[pos] === '"') {
          name += '"'
          pos += 1
        } else {
          return name
        }
      }
    }
    const start = pos
    while (!/[\s(),]/u.test(source[pos] ?? " ")) {
      pos += 1
    }
    if (pos === start) {
      fail()
    }
    return source.slice(start, pos)
  }
  /** The text up to the next `,` or `)` outside parentheses. */
  const readLeaf = (): string => {
    skipSpaces()
    const start = pos
    let open = 0
    for (; pos < source.length; pos += 1) {
      const char = source[pos]
      if (char === "(") {
        open += 1
      } else if (char === ")") {
        if (open === 0) {
          break
        }
        open -= 1
      } else if (char === "," && open === 0) {
        break
      }
    }
    const leaf = source.slice(start, pos).trimEnd()
    if (open !== 0 || leaf === "") {
      fail()
    }
    return leaf
  }
  const read = (depth: number): ParsedColumnType => {
    if (depth > MAX_DEPTH) {
      fail()
    }
    if (acceptContainer("array")) {
      const item = read(depth + 1)
      if (!accept(")")) {
        fail()
      }
      return { kind: "array", item }
    }
    if (acceptContainer("map")) {
      const key = read(depth + 1)
      if (!accept(",")) {
        fail()
      }
      const value = read(depth + 1)
      if (!accept(")")) {
        fail()
      }
      return { kind: "map", key, value }
    }
    if (acceptContainer("row")) {
      const fields: ParsedRowField[] = []
      const seen = new Set<string>()
      do {
        const name = readFieldName()
        // A repeated name cannot be kept without dropping a field.
        if (seen.has(name)) {
          fail()
        }
        seen.add(name)
        fields.push({ name, type: read(depth + 1) })
      } while (accept(","))
      if (!accept(")")) {
        fail()
      }
      return { kind: "row", fields }
    }
    const leaf = readLeaf()
    const type = toPrimitive(leaf)
    if (type !== "Decimal") {
      return { kind: "primitive", type }
    }
    // `decimal` without parentheses is (38, 0) in Trino. Text whose
    // parameters are not readable keeps the leaf without them.
    const parameters = leaf.includes("(")
      ? parseDecimalParameters(leaf)
      : { precision: 38, scale: 0 }
    return { kind: "primitive", type, ...parameters }
  }
  const type = read(0)
  skipSpaces()
  if (pos !== source.length) {
    fail()
  }
  return type
}

/**
 * Parses a Trino type string. Never throws: text the grammar does not read
 * becomes an `unreadable` node that keeps the source text.
 */
const parseTrinoType: ColumnTypeParser = (engineType, toPrimitive) => {
  try {
    return readType(engineType, toPrimitive)
  } catch (error) {
    if (error instanceof UnreadableTypeError) {
      return { kind: "unreadable", sourceType: engineType }
    }
    throw error
  }
}

/** Shared {@link TypeMapper} for Trino SQL types. */
export const trinoTypeMapper = createTypeMapper({
  toPrimitive: TRINO_TO_PRIMITIVE,
  parse: parseTrinoType,
})
