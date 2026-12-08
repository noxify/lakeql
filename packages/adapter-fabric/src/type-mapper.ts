/**
 * Fabric type mapping from T-SQL / Fabric SQL types to LakeQL primitive
 * types.
 *
 * @module
 */

import { createTypeMapper } from "@lakeql/datasource"
import type { PrimitiveType } from "@lakeql/datasource"

/** Maps normalized Fabric / T-SQL types to LakeQL {@link PrimitiveType}s. */
const FABRIC_TO_PRIMITIVE: Record<string, PrimitiveType> = {
  nvarchar: "String",
  varchar: "String",
  char: "String",
  nchar: "String",
  text: "String",
  ntext: "String",
  xml: "String",
  uniqueidentifier: "String",
  varbinary: "String",
  binary: "String",
  int: "Integer",
  bigint: "Integer",
  smallint: "Integer",
  tinyint: "Integer",
  float: "Float",
  real: "Float",
  decimal: "Float",
  numeric: "Float",
  money: "Float",
  smallmoney: "Float",
  bit: "Boolean",
  date: "Date",
  datetime: "DateTime",
  datetime2: "DateTime",
  datetimeoffset: "DateTime",
  smalldatetime: "DateTime",
  time: "DateTime",
}

/** Shared {@link TypeMapper} for Fabric / T-SQL types. */
export const fabricTypeMapper = createTypeMapper({
  toPrimitive: FABRIC_TO_PRIMITIVE,
})
