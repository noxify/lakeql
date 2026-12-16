/**
 * Interim ClickHouse type mapping from leaf type names to LakeQL primitive
 * types. Wrapper types (`Nullable`, `LowCardinality`, `Array`, `Tuple`,
 * `Map`) are not parsed yet and fall back to `String`.
 *
 * @module
 */
import { createTypeMapper } from "@lakeql/datasource"
import type { PrimitiveType } from "@lakeql/datasource"

/** Maps normalized ClickHouse type names to LakeQL {@link PrimitiveType}s. */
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
  int64: "Integer",
  int128: "Integer",
  int256: "Integer",
  uint8: "Integer",
  uint16: "Integer",
  uint32: "Integer",
  uint64: "Integer",
  uint128: "Integer",
  uint256: "Integer",
  float32: "Float",
  float64: "Float",
  decimal: "Float",
  decimal32: "Float",
  decimal64: "Float",
  decimal128: "Float",
  decimal256: "Float",
  bool: "Boolean",
  date: "Date",
  date32: "Date",
  datetime: "DateTime",
  datetime64: "DateTime",
}

/** Shared {@link TypeMapper} for ClickHouse type names. */
export const clickhouseTypeMapper = createTypeMapper({
  toPrimitive: CLICKHOUSE_TO_PRIMITIVE,
})
