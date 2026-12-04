/**
 * Shared factory for building a {@link TypeMapper} from two lookup records.
 *
 * @module
 */

import type { PrimitiveType, TypeMapper } from "./types/type-mapper"

/**
 * Lookup tables that define an adapter's type mapping in both directions.
 */
export interface TypeMapperTables {
  /**
   * Maps a normalized engine type (lowercased, without parameters) to a LakeQL
   * {@link PrimitiveType}. Unknown engine types fall back to `"String"`.
   */
  toPrimitive: Record<string, PrimitiveType>
  /** Maps each LakeQL {@link PrimitiveType} to the engine's native type string. */
  toEngine: Record<PrimitiveType, string>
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
 * Builds a {@link TypeMapper} from an adapter's engine↔primitive lookup tables.
 *
 * The returned `toPrimitiveType` normalizes its input before the lookup and
 * falls back to `"String"` for unknown engine types. Only own keys of the
 * table count, so a name such as `constructor` is unknown. `toEngineType`
 * reads the mapping for the closed {@link PrimitiveType} union.
 *
 * @param tables - The adapter's bidirectional type-mapping tables.
 * @returns A {@link TypeMapper} backed by the supplied tables.
 */
export function createTypeMapper(tables: TypeMapperTables): TypeMapper {
  const { toPrimitive, toEngine } = tables
  return {
    toPrimitiveType(engineType: string): PrimitiveType {
      const key = normalize(engineType)
      const mapped = Object.hasOwn(toPrimitive, key)
        ? toPrimitive[key]
        : undefined
      return mapped ?? "String"
    },
    toEngineType(primitiveType: PrimitiveType): string {
      return toEngine[primitiveType]
    },
  }
}
