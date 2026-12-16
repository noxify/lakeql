/**
 * Fabric-specific {@link QueryDialect} implementation using Kysely components.
 *
 * Provides T-SQL–specific SQL generation hooks: MSSQL-compatible Kysely
 * components for query compilation, `DATEDIFF_BIG(MILLISECOND, ...) / 1000.0`
 * for date conversion, `OFFSET/FETCH` for pagination, and bracket-quoted
 * identifier quoting.
 *
 * @module
 */

import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import type { QueryDialect } from "@lakeql/query-builder"
import {
  MssqlAdapter,
  MssqlIntrospector,
  MssqlQueryCompiler,
  sql,
} from "kysely"

import { ADAPTER_NAME } from "./constants"
import { quoteQualifiedIdentifier } from "./sql-helpers"

const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n
/**
 * Checks that a `bigint` filter value fits the T-SQL `bigint` type.
 *
 * @param value - The filter value.
 * @throws {DataSourceValidationError} When the value is outside -2^63 to
 *   2^63-1. The message never contains the value.
 */
export function assertInt64(value: bigint): void {
  if (value < INT64_MIN || value > INT64_MAX) {
    throw new DataSourceValidationError(
      "A filter value is outside the Fabric bigint range (-9223372036854775808 to 9223372036854775807)"
    )
  }
}
/** The largest precision of a T-SQL `decimal`. */
const MAX_DECIMAL_PRECISION = 38
/**
 * Kysely's MSSQL compiler, except that a `bigint` value is bound as its
 * decimal string and compared as `cast(@n as bigint)`, and a `DecimalValue` is
 * bound as its text and compared as `cast(@n as decimal(P,S))` with `P` and `S`
 * from the value. How the TDS driver binds a JavaScript `bigint` or a text
 * against `decimal` is not verified, and a string cannot be rounded on the
 * way. A `number` value is a safe integer or a double and stays a plain
 * parameter without a check or a cast.
 */
class FabricQueryCompiler extends MssqlQueryCompiler {
  protected override appendValue(parameter: unknown): void {
    if (DecimalValue.is(parameter)) {
      if (parameter.precision > MAX_DECIMAL_PRECISION) {
        throw new DataSourceValidationError(
          `A filter value is outside the Fabric decimal range (at most ${MAX_DECIMAL_PRECISION} digits)`
        )
      }
      this.addParameter(parameter.text)
      this.append(
        `cast(${this.getCurrentParameterPlaceholder()} as decimal(${parameter.precision},${parameter.scale}))`
      )
      return
    }
    if (typeof parameter !== "bigint") {
      super.appendValue(parameter)
      return
    }
    assertInt64(parameter)
    this.addParameter(parameter.toString())
    this.append(`cast(${this.getCurrentParameterPlaceholder()} as bigint)`)
  }
}
/**
 * Fabric query dialect implementing the neutral {@link QueryDialect} contract.
 *
 * Uses Kysely's MSSQL adapter/compiler since Fabric's SQL dialect is
 * T-SQL. The dialect provides Fabric-specific SQL fragments for
 * timestamp conversion, pagination, and identifier quoting.
 */
export const fabricDialect: QueryDialect = {
  adapterName: ADAPTER_NAME,
  createAdapter: () => new MssqlAdapter(),
  createQueryCompiler: () => new FabricQueryCompiler(),
  createIntrospector: (db) => new MssqlIntrospector(db),
  // Milliseconds, divided by 1000.0: the result is a decimal, which the TDS
  // driver returns as a JS number (a bare DATEDIFF_BIG is bigint and arrives
  // as a string). DATEDIFF_BIG does not overflow for 0001 to 9999, and the
  // value keeps milliseconds, the same shape as Trino's `to_unixtime`.
  toUnixTimestamp: (column) =>
    sql`DATEDIFF_BIG(MILLISECOND, '1970-01-01', ${sql.id(column)}) / 1000.0`,
  // T-SQL allows one OFFSET clause and FETCH needs it. From the second page
  // on, `generateQuery` already adds the bound `offset @n rows`, so only the
  // first page writes `OFFSET 0 ROWS` here.
  pagination: (limit, offset) =>
    offset && offset > 0
      ? sql.raw(`FETCH NEXT ${limit} ROWS ONLY`)
      : sql.raw(`OFFSET 0 ROWS FETCH NEXT ${limit} ROWS ONLY`),
  // The TDS driver hands a decimal over as a JS number, which rounds. A
  // decimal column is selected as text under an own alias and the normalizer
  // renames it back. `money` and `smallmoney` need the CONVERT style 2 to keep
  // four fraction digits; `CAST` keeps all digits of a `decimal(p,s)`. Neither
  // is verified against a real Fabric.
  decimalToText: (column, precision, scale) =>
    precision === undefined ||
    scale === undefined ||
    (scale === 4 && (precision === 10 || precision === 19))
      ? sql`CONVERT(varchar(42), ${sql.id(column)}, 2)`
      : sql`CAST(${sql.id(column)} AS varchar(42))`,
  // T-SQL has no boolean literal; use 1 for the record-present sentinel.
  trueLiteral: () => sql.raw("1"),
  // The TDS driver binds every filter value as a parameter, so control
  // characters in a string value are data and Fabric stores and matches them.
  bindsStringValues: true,
  qualifiedTable: (config) =>
    quoteQualifiedIdentifier(config.catalog, config.schema, config.tableName),
  // T-SQL reads `[` as the start of a character class in a LIKE pattern, so a
  // filter value escapes it (`\[`, with `ESCAPE '\'`) next to `%` and `_`.
  likePatternCharacters: ["%", "_", "["],
}
