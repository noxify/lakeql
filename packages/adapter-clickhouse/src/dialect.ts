/**
 * ClickHouse {@link QueryDialect} implementation using Kysely components.
 *
 * @module
 */
import { DataSourceValidationError } from "@lakeql/datasource"
import type { QueryDialect } from "@lakeql/query-builder"
import { PostgresAdapter, PostgresIntrospector, sql } from "kysely"

import { ADAPTER_NAME, CATALOG } from "./constants"
import { ClickHouseQueryCompiler } from "./query-compiler"
import { quoteQualifiedIdentifier } from "./sql-helpers"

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
 * ClickHouse query dialect implementing the neutral {@link QueryDialect}
 * contract.
 *
 * Uses Kysely's Postgres adapter with a compiler that emits typed named
 * placeholders. Timestamps convert through a type-neutral expression, paging
 * uses `FETCH ... ROWS ONLY`, and the LIKE escape clause is omitted because
 * ClickHouse escapes with a backslash by default.
 */
export const clickhouseDialect: QueryDialect = {
  adapterName: ADAPTER_NAME,
  createAdapter: () => new PostgresAdapter(),
  createQueryCompiler: () => new ClickHouseQueryCompiler(),
  createIntrospector: (db) => new PostgresIntrospector(db),
  toUnixTimestamp: (column) =>
    sql`toFloat64(toDateTime64(${sql.id(column)}, 3, 'UTC'))`,
  pagination: (limit, offset) => {
    assertRowCount("limit", limit)
    if (offset !== undefined) {
      assertRowCount("offset", offset)
    }
    // Kysely emits `offset <param>` without ROWS, so the fragment supplies it.
    return offset && offset > 0
      ? sql.raw(`ROWS FETCH NEXT ${limit} ROWS ONLY`)
      : sql.raw(`FETCH FIRST ${limit} ROWS ONLY`)
  },
  trueLiteral: () => sql.raw("true"),
  qualifiedTable: (config) => {
    if (config.catalog !== CATALOG) {
      throw new DataSourceValidationError(
        `ClickHouse data sources only support the "${CATALOG}" catalog`,
        { field: "catalog" }
      )
    }
    return quoteQualifiedIdentifier(config.schema, config.tableName)
  },
  bindsStringValues: true,
  likeEscapeClause: "",
}
