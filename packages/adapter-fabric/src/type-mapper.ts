/**
 * Fabric type mapping from T-SQL / Fabric SQL types to LakeQL primitive
 * types.
 *
 * @module
 */

import { createTypeMapper, parseDecimalParameters } from "@lakeql/datasource"
import type { ColumnTypeParser, PrimitiveType } from "@lakeql/datasource"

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
  bigint: "BigInt",
  smallint: "Integer",
  tinyint: "Integer",
  float: "Float",
  real: "Float",
  decimal: "Decimal",
  numeric: "Decimal",
  money: "Decimal",
  smallmoney: "Decimal",
  bit: "Boolean",
  date: "Date",
  datetime: "DateTime",
  datetime2: "DateTime",
  datetimeoffset: "DateTime",
  smalldatetime: "DateTime",
  time: "DateTime",
}

/**
 * The fixed precision and scale of the money types: `money` is `(19, 4)` and
 * `smallmoney` is `(10, 4)`. They carry no parameters in the type name.
 */
const MONEY_PARAMETERS: Record<
  string,
  { precision: number; scale: number } | undefined
> = {
  money: { precision: 19, scale: 4 },
  smallmoney: { precision: 10, scale: 4 },
}
/**
 * Reads one flat Fabric type. A `Decimal` leaf gets its precision and scale:
 * from the text of `decimal(p,s)` / `numeric(p,s)` (which `columns()` composes
 * from `INFORMATION_SCHEMA`), or fixed for `money` and `smallmoney`. Not
 * checked against a real Fabric.
 */
const parseFabricType: ColumnTypeParser = (engineType, toPrimitive) => {
  const type = toPrimitive(engineType)
  if (type !== "Decimal") {
    return { kind: "primitive", type }
  }
  const name = engineType.split("(")[0]?.trim().toLowerCase() ?? ""
  const parameters = Object.hasOwn(MONEY_PARAMETERS, name)
    ? MONEY_PARAMETERS[name]
    : parseDecimalParameters(engineType)
  return { kind: "primitive", type, ...parameters }
}
/** Shared {@link TypeMapper} for Fabric / T-SQL types. */
export const fabricTypeMapper = createTypeMapper({
  toPrimitive: FABRIC_TO_PRIMITIVE,
  parse: parseFabricType,
})
