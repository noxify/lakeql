/**
 * Trino type mapping from Trino SQL types to LakeQL primitive types.
 *
 * @module
 */

import { createTypeMapper } from "@lakeql/datasource"
import type { PrimitiveType } from "@lakeql/datasource"

/** Maps normalized Trino types to LakeQL {@link PrimitiveType}s. */
const TRINO_TO_PRIMITIVE: Record<string, PrimitiveType> = {
  varchar: "String",
  char: "String",
  text: "String",
  json: "String",
  uuid: "String",
  varbinary: "String",
  bigint: "Integer",
  integer: "Integer",
  int: "Integer",
  smallint: "Integer",
  tinyint: "Integer",
  double: "Float",
  real: "Float",
  decimal: "Float",
  numeric: "Float",
  boolean: "Boolean",
  date: "Date",
  timestamp: "DateTime",
  "timestamp with time zone": "DateTime",
}

/** Shared {@link TypeMapper} for Trino SQL types. */
export const trinoTypeMapper = createTypeMapper({
  toPrimitive: TRINO_TO_PRIMITIVE,
})
