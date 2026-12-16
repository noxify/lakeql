/**
 * Shared factory for building a {@link TypeMapper} from a lookup record.
 *
 * @module
 */
import type {
  ParsedColumnType,
  PrimitiveType,
  TypeMapper,
} from "./types/type-mapper"

/**
 * Maps one engine leaf type (for example `varchar(255)`) to a LakeQL
 * {@link PrimitiveType}. Handed to a {@link ColumnTypeParser} so it needs no
 * lookup table of its own.
 */
export type LeafTypeMapper = (engineType: string) => PrimitiveType

/**
 * Parses an engine type string into a {@link ParsedColumnType}. It must not
 * throw: a type it cannot read is an `unreadable` node.
 */
export type ColumnTypeParser = (
  engineType: string,
  toPrimitive: LeafTypeMapper
) => ParsedColumnType

/**
 * Lookup table that defines an adapter's type mapping.
 */
export interface TypeMapperTables {
  /**
   * Maps a normalized engine type (lowercased, without parameters) to a LakeQL
   * {@link PrimitiveType}. Unknown engine types fall back to `"String"`.
   */
  toPrimitive: Record<string, PrimitiveType>
  /**
   * The adapter's parser for nested types. Without it the type is read as one
   * flat leaf (the default of an engine without nested types).
   */
  parse?: ColumnTypeParser
}

/**
 * Normalizes an engine type for lookup: lowercased, without parameters
 * (e.g. `varchar(255)` → `varchar`), trimmed.
 *
 * The parameters are cut from the first `(` to the last `)` with index
 * lookups, which removes the same span as the greedy `/\(.*\)/` but runs in
 * linear time on any input (no backtracking).
 */
function normalize(engineType: string): string {
  const lower = engineType.toLowerCase()
  const open = lower.indexOf("(")
  const close = lower.lastIndexOf(")")
  const withoutParameters =
    open !== -1 && close > open
      ? `${lower.slice(0, open)}${lower.slice(close + 1)}`
      : lower
  return withoutParameters.trim()
}

/**
 * Builds a {@link TypeMapper} from an adapter's engine-to-primitive lookup table.
 *
 * Leaves are normalized before the lookup and fall back to `"String"` for
 * unknown engine types. Only own keys of the table count, so a name such as
 * `constructor` is unknown. Without `tables.parse`, `parseColumnType` returns
 * the type as one `primitive` leaf (the flat default).
 *
 * @param tables - The adapter's type-mapping table and optional parser.
 * @returns A {@link TypeMapper} backed by the supplied tables.
 */
export function createTypeMapper(tables: TypeMapperTables): TypeMapper {
  const { toPrimitive, parse } = tables
  const toPrimitiveType: LeafTypeMapper = (engineType) => {
    const key = normalize(engineType)
    const mapped = Object.hasOwn(toPrimitive, key)
      ? toPrimitive[key]
      : undefined
    return mapped ?? "String"
  }
  return {
    parseColumnType(engineType: string): ParsedColumnType {
      if (parse === undefined) {
        return { kind: "primitive", type: toPrimitiveType(engineType) }
      }
      return parse(engineType, toPrimitiveType)
    },
  }
}
