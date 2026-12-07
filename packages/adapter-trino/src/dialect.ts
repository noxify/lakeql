/**
 * Trino-specific {@link QueryDialect} implementation using Kysely components.
 *
 * Provides Trino-specific SQL generation hooks: Postgres-compatible Kysely
 * components for query compilation, `to_unixtime()` for date conversion,
 * `FETCH FIRST/NEXT N ROWS ONLY` for pagination, and double-quoted
 * identifier quoting.
 *
 * @module
 */

import type { QueryDialect } from "@lakeql/query-builder"
import {
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  sql,
} from "kysely"

import { ADAPTER_NAME } from "./constants"
import { quoteQualifiedIdentifier } from "./sql-helpers"

/**
 * Postgres query compiler that emits Trino's positional `?` placeholders
 * instead of Postgres `$n`, so a compiled statement can run as
 * `EXECUTE IMMEDIATE '<sql>' USING ...`.
 */
class TrinoQueryCompiler extends PostgresQueryCompiler {
  // Overrides an instance hook of Kysely's compiler, so it cannot be static.
  // eslint-disable-next-line class-methods-use-this
  protected override getCurrentParameterPlaceholder(): string {
    return "?"
  }
}

/**
 * Guards a value interpolated into raw pagination SQL.
 *
 * @param name - Argument name used in the error message.
 * @param value - Value to check.
 * @throws {RangeError} When `value` is not a non-negative safe integer.
 */
function assertRowCount(name: string, value: unknown): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(
      `Invalid pagination ${name}: ${String(value)}. Must be a non-negative safe integer.`
    )
  }
}
/**
 * Trino query dialect implementing the neutral {@link QueryDialect} contract.
 *
 * Uses Kysely's Postgres adapter and compiler since Trino's SQL dialect is
 * Postgres-compatible for query compilation purposes; only the parameter
 * placeholder is Trino's positional `?`. The dialect provides
 * Trino-specific SQL fragments for timestamp conversion, pagination, and
 * identifier quoting.
 */
export const trinoDialect: QueryDialect = {
  adapterName: ADAPTER_NAME,
  createAdapter: () => new PostgresAdapter(),
  createQueryCompiler: () => new TrinoQueryCompiler(),
  createIntrospector: (db) => new PostgresIntrospector(db),
  toUnixTimestamp: (column) => sql`to_unixtime(${sql.id(column)})`,
  pagination: (limit, offset) => {
    assertRowCount("limit", limit)
    if (offset !== undefined) {
      assertRowCount("offset", offset)
    }
    return offset && offset > 0
      ? sql.raw(`FETCH NEXT ${limit} ROWS ONLY`)
      : sql.raw(`FETCH FIRST ${limit} ROWS ONLY`)
  },
  trueLiteral: () => sql.raw("TRUE"),
  qualifiedTable: (config) =>
    quoteQualifiedIdentifier(config.catalog, config.schema, config.tableName),
}
