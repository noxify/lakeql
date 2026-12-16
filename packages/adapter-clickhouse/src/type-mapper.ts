/**
 * ClickHouse type mapping: parses the type strings of `system.columns` into
 * the adapter-neutral {@link ParsedColumnType} tree.
 *
 * The wrappers `Nullable`, `LowCardinality` and `SimpleAggregateFunction` are
 * transparent (the tree carries no nullability). `Array` is an array, a named
 * `Tuple` is a row, `Map` is a map. Types the tree cannot represent
 * (`JSON`, `Variant`, `Dynamic`, `AggregateFunction`, `Object`, the geo types,
 * an unnamed `Tuple`) are `unreadable` nodes.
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

/**
 * Maps normalized ClickHouse type names to LakeQL {@link PrimitiveType}s.
 *
 * Integer types that fit a GraphQL `Int` (`Int8` to `Int32`, `UInt8`,
 * `UInt16`) map to `Integer`. `UInt32` maps to `UnsignedInteger`. Every type
 * that can exceed 2^53 (`Int64`, `Int128`, `Int256`, `UInt64`, `UInt128`,
 * `UInt256`) maps to `BigInt`. `Decimal`, `Decimal32` to `Decimal256` map to
 * `Decimal`; their leaf carries precision and scale.
 */
const CLICKHOUSE_TO_PRIMITIVE: Record<string, PrimitiveType> = {
  string: "String",
  fixedstring: "String",
  uuid: "String",
  ipv4: "String",
  ipv6: "String",
  enum8: "String",
  enum16: "String",
  int8: "Integer",
  int16: "Integer",
  int32: "Integer",
  int64: "BigInt",
  int128: "BigInt",
  int256: "BigInt",
  uint8: "Integer",
  uint16: "Integer",
  uint32: "UnsignedInteger",
  uint64: "BigInt",
  uint128: "BigInt",
  uint256: "BigInt",
  float32: "Float",
  float64: "Float",
  decimal: "Decimal",
  decimal32: "Decimal",
  decimal64: "Decimal",
  decimal128: "Decimal",
  decimal256: "Decimal",
  bool: "Boolean",
  date: "Date",
  date32: "Date",
  datetime: "DateTime",
  datetime64: "DateTime",
}

/** Type names (lower case) the tree cannot represent. */
const UNREADABLE_TYPES: ReadonlySet<string> = new Set([
  "json",
  "variant",
  "dynamic",
  "aggregatefunction",
  "object",
  "nested",
  "point",
  "ring",
  "linestring",
  "multilinestring",
  "polygon",
  "multipolygon",
  "geometry",
])

/** Precision of the fixed-width decimal types; the argument is the scale. */
const DECIMAL_FIXED_PRECISION: Record<string, number | undefined> = {
  decimal32: 9,
  decimal64: 18,
  decimal128: 38,
  decimal256: 76,
}
/**
 * Reads precision and scale of a decimal leaf: `Decimal(P, S)` and
 * `Decimal(P)` state both; `DecimalN(S)` has a fixed precision and the
 * argument is the scale. `undefined` when the text states them unreadably.
 */
function decimalParameters(
  lower: string,
  leaf: string
): { precision: number; scale: number } | undefined {
  const fixed = Object.hasOwn(DECIMAL_FIXED_PRECISION, lower)
    ? DECIMAL_FIXED_PRECISION[lower]
    : undefined
  if (fixed === undefined) {
    return parseDecimalParameters(leaf)
  }
  const argument = leaf.slice(leaf.indexOf("(") + 1, leaf.lastIndexOf(")"))
  const scale = /^\s*\d+\s*$/u.test(argument) ? Number(argument) : -1
  return scale >= 0 && scale <= fixed ? { precision: fixed, scale } : undefined
}
/** Deepest nesting the parser reads; deeper types are `unreadable`. */
const MAX_DEPTH = 64

/** Raised inside the parser for any text it does not read. */
class UnreadableTypeError extends Error {
  override readonly name = "UnreadableTypeError"
}

/** Whether a character may start or continue an unquoted ClickHouse name. */
function isNameChar(char: string | undefined): boolean {
  return char !== undefined && /\w/u.test(char)
}

/**
 * Parses one ClickHouse type string by recursive descent. Leaves keep their
 * exact text (including parameters) so the leaf mapper sees them whole.
 *
 * @throws {UnreadableTypeError} For text the grammar does not read or for a
 *   type the tree cannot represent.
 */
function readType(
  source: string,
  toPrimitive: LeafTypeMapper
): ParsedColumnType {
  let pos = 0
  const fail = (): never => {
    throw new UnreadableTypeError(`Cannot read type at ${pos}: ${source}`)
  }
  const skipSpaces = (): void => {
    while (/\s/u.test(source[pos] ?? "")) {
      pos += 1
    }
  }
  const accept = (char: string): boolean => {
    skipSpaces()
    if (source[pos] === char) {
      pos += 1
      return true
    }
    return false
  }
  const expect = (char: string): void => {
    if (!accept(char)) {
      fail()
    }
  }
  /** Reads an unquoted name; fails on an empty one. */
  const readIdentifier = (): string => {
    skipSpaces()
    const start = pos
    while (isNameChar(source[pos])) {
      pos += 1
    }
    if (pos === start) {
      fail()
    }
    return source.slice(start, pos)
  }
  /** Skips a quoted run (`'`, `"` or backtick) with `\` escapes and doubled quotes. */
  const skipQuoted = (): string => {
    const quote = source[pos] as string
    let text = ""
    pos += 1
    for (;;) {
      const char = source[pos]
      if (char === undefined) {
        return fail()
      }
      pos += 1
      if (char === "\\") {
        const next = source[pos]
        if (next === undefined) {
          return fail()
        }
        text += next
        pos += 1
      } else if (char === quote) {
        if (source[pos] === quote) {
          text += quote
          pos += 1
        } else {
          return text
        }
      } else {
        text += char
      }
    }
  }
  /**
   * Skips the arguments of a leaf after its `(` up to the matching `)`,
   * ignoring brackets inside quotes.
   */
  const skipArguments = (): void => {
    let open = 1
    while (open > 0) {
      const char = source[pos]
      if (char === undefined) {
        fail()
      } else if (char === "'" || char === '"' || char === "`") {
        skipQuoted()
      } else {
        pos += 1
        if (char === "(") {
          open += 1
        } else if (char === ")") {
          open -= 1
        }
      }
    }
  }
  /** Skips one argument (a function name with optional parameters) up to a top-level `,`. */
  const skipUntilComma = (): void => {
    let open = 0
    for (;;) {
      const char = source[pos]
      if (char === undefined) {
        fail()
      } else if (char === "'" || char === '"' || char === "`") {
        skipQuoted()
      } else if (char === "(") {
        open += 1
        pos += 1
      } else if (char === ")") {
        if (open === 0) {
          fail()
        }
        open -= 1
        pos += 1
      } else if (char === "," && open === 0) {
        return
      } else {
        pos += 1
      }
    }
  }
  /** Reads a tuple element name when the element is `name Type`. */
  const readTupleElementName = (): string | undefined => {
    skipSpaces()
    const first = source[pos]
    if (first === "`" || first === '"') {
      return skipQuoted()
    }
    const start = pos
    const name = readIdentifier()
    skipSpaces()
    const next = source[pos]
    // `Nullable(Int32)` or `String,` is a type; `a String` is a named element.
    if (next === "(" || next === "," || next === ")" || next === undefined) {
      pos = start
      return undefined
    }
    return name
  }
  const readTuple = (depth: number): ParsedColumnType => {
    const fields: ParsedRowField[] = []
    const seen = new Set<string>()
    let named: boolean | undefined
    do {
      const name = readTupleElementName()
      if (named !== undefined && named !== (name !== undefined)) {
        fail()
      }
      named = name !== undefined
      const type = read(depth + 1)
      if (name !== undefined) {
        if (seen.has(name)) {
          fail()
        }
        seen.add(name)
        fields.push({ name, type })
      }
    } while (accept(","))
    expect(")")
    // An unnamed tuple arrives as an array of values, a row needs field names.
    return named === true ? { kind: "row", fields } : fail()
  }
  const read = (depth: number): ParsedColumnType => {
    if (depth > MAX_DEPTH) {
      fail()
    }
    skipSpaces()
    const start = pos
    const name = readIdentifier()
    const lower = name.toLowerCase()
    const hasArguments = accept("(")
    if (hasArguments) {
      switch (lower) {
        case "nullable":
        case "lowcardinality": {
          const inner = read(depth + 1)
          expect(")")
          return inner
        }
        case "simpleaggregatefunction": {
          skipUntilComma()
          expect(",")
          const inner = read(depth + 1)
          expect(")")
          return inner
        }
        case "array": {
          const item = read(depth + 1)
          expect(")")
          return { kind: "array", item }
        }
        case "map": {
          const key = read(depth + 1)
          expect(",")
          const value = read(depth + 1)
          expect(")")
          return { kind: "map", key, value }
        }
        case "tuple": {
          return readTuple(depth)
        }
        default: {
          skipArguments()
        }
      }
    }
    if (UNREADABLE_TYPES.has(lower)) {
      fail()
    }
    const leaf = source.slice(start, pos)
    const type = toPrimitive(leaf)
    return type === "Decimal"
      ? { kind: "primitive", type, ...decimalParameters(lower, leaf) }
      : { kind: "primitive", type }
  }
  const type = read(0)
  skipSpaces()
  if (pos !== source.length) {
    fail()
  }
  return type
}

/**
 * Parses a ClickHouse type string. Never throws: text the grammar does not
 * read, a type the tree cannot represent and an excessive depth become an
 * `unreadable` node that keeps the source text.
 */
const parseClickhouseType: ColumnTypeParser = (engineType, toPrimitive) => {
  try {
    return readType(engineType, toPrimitive)
  } catch (error) {
    if (error instanceof UnreadableTypeError) {
      return { kind: "unreadable", sourceType: engineType }
    }
    throw error
  }
}

/** Shared {@link TypeMapper} for ClickHouse type names. */
export const clickhouseTypeMapper = createTypeMapper({
  toPrimitive: CLICKHOUSE_TO_PRIMITIVE,
  parse: parseClickhouseType,
})
