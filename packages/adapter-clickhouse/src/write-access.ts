/**
 * Adapter-internal door of a `ClickHouseDataSource` for the write strategy.
 *
 * The neutral `DataSource` contract has no way to send rows in a request
 * body, so the write strategy reaches two extra operations through a private
 * symbol. The symbol is not exported from the package.
 *
 * @module
 */

/** Key of the write access on a `ClickHouseDataSource`. */
export const WRITE_ACCESS = Symbol("lakeql.clickhouse.writeAccess")

/** Options of one insert request. */
export interface InsertRowsOptions {
  /** Send with `async_insert=1` and `wait_for_async_insert=1`. */
  asyncInsert: boolean
}

/** The write operations a data source offers to its own write strategy. */
export interface ClickHouseWriteAccess {
  /**
   * Inserts rows with `INSERT ... FORMAT JSONEachRow`.
   *
   * @param table - Quoted, qualified table name.
   * @param rows - Rows keyed by column name; values already checked.
   * @param options - Insert options.
   */
  insertRows: (
    table: string,
    rows: readonly Record<string, unknown>[],
    options: InsertRowsOptions
  ) => Promise<void>

  /**
   * Runs one DDL statement that is built from quoted identifiers only.
   *
   * @param sql - The statement.
   */
  execute: (sql: string) => Promise<void>
}

/**
 * Returns the write access of a data source, or `undefined` when the value is
 * not a ClickHouse data source of this package.
 *
 * @param dataSource - Any data source.
 */
export function getWriteAccess(
  dataSource: unknown
): ClickHouseWriteAccess | undefined {
  if (typeof dataSource !== "object" || dataSource === null) {
    return undefined
  }
  const access = (
    dataSource as { [WRITE_ACCESS]?: () => ClickHouseWriteAccess }
  )[WRITE_ACCESS]
  return typeof access === "function" ? access.call(dataSource) : undefined
}
