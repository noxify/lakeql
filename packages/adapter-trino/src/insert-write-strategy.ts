/**
 * Trino `INSERT INTO` write strategy.
 *
 * Writes records via batched `INSERT ... VALUES` statements executed through
 * the data source, with no object-storage or Parquet dependency. Supports the
 * three neutral load strategies (`append`, `full_load`, `full_load_append`).
 *
 * This module intentionally imports only neutral `@lakeql/datasource` types and
 * the adapter's own SQL helpers / value renderer — never `@lakeql/storage` or
 * `files-sdk`.
 *
 * @module
 */

import {
  DataSourceError,
  DataSourceValidationError,
  isPlainObject,
  jsonSchemaToColumns,
} from "@lakeql/datasource"
import type {
  ColumnDefinition,
  ColumnSchema,
  DataSource,
  DataSourceWriteInput,
  DataSourceWriteStrategy,
  LoadStrategy,
} from "@lakeql/datasource"
import { TrinoQueryError } from "@lakeql/trino-client"

import { assertHiveColumnNames, renderColumnType } from "./column-type"
import { quoteIdentifier, quoteQualifiedIdentifier } from "./sql-helpers"
import { renderRow } from "./value-render"

/**
 * Rejects a write whose endpoint expects the storage method, or whose config
 * carries values the insert strategy would otherwise silently ignore.
 */
function assertInputMatchesInsert(
  config: DataSourceWriteInput["config"],
  dataSourceName: string
): void {
  if (config.writeMethod === "storage") {
    throw new Error(
      `Endpoint expects writeMethod "storage", but data source "${dataSourceName}" uses the insert write strategy. Set writeConfig.strategy to "storage" for this data source, or use writeMethod "insert" in the endpoint.`
    )
  }

  const unsupported: string[] = []
  if (config.basePath !== undefined) {
    unsupported.push("basePath")
  }
  if (
    config.partitioning !== undefined &&
    config.partitioning !== false &&
    !(Array.isArray(config.partitioning) && config.partitioning.length === 0)
  ) {
    unsupported.push("partitioning")
  }
  if (config.autoFillFields && config.autoFillFields.length > 0) {
    unsupported.push("autoFillFields")
  }
  if (unsupported.length > 0) {
    throw new Error(
      `Trino insert write for "${dataSourceName}" does not support ${unsupported.join(", ")}; these apply only to the storage write strategy. Remove them from the write config, or use the storage strategy.`
    )
  }
}

/** Default number of rows per `INSERT ... VALUES` batch. */
export const DEFAULT_BATCH_SIZE = 1000

/**
 * Default maximum length of one `INSERT` statement, in characters. Matches
 * Trino's default `query.max-length`.
 */
export const DEFAULT_MAX_STATEMENT_LENGTH = 1_000_000

/**
 * Resolved configuration for {@link createTrinoInsertWriteStrategy}.
 */
export interface TrinoInsertWriteStrategyConfig {
  /** Data source used to execute INSERT/DDL statements. */
  dataSource: DataSource
  /** Configured runtime name of the data source (for error context). */
  dataSourceName: string
  /** Adapter-owned INSERT write options. */
  config: {
    batchSize?: number
    maxStatementLength?: number
    autoCreateTable?: boolean
    tableProperties?: Record<string, string>
  }
}

/** Batching limits applied to every `INSERT` of a write. */
interface BatchLimits {
  batchSize: number
  maxStatementLength: number
}

interface Target {
  catalog: string
  schema: string
  tableName: string
}

/**
 * Creates a Trino {@link DataSourceWriteStrategy} that writes via `INSERT INTO`.
 *
 * Capability requirements are checked eagerly: `autoCreateTable` and the
 * `full_load`/`full_load_append` swap require the data source to report DDL
 * support.
 *
 * @param args - Data source, its name, and INSERT options.
 * @returns A write strategy backed by batched INSERT statements.
 */
export function createTrinoInsertWriteStrategy(
  args: TrinoInsertWriteStrategyConfig
): DataSourceWriteStrategy {
  const { dataSource, dataSourceName, config } = args
  const limits: BatchLimits = {
    batchSize: config.batchSize ?? DEFAULT_BATCH_SIZE,
    maxStatementLength:
      config.maxStatementLength ?? DEFAULT_MAX_STATEMENT_LENGTH,
  }

  return {
    async write(input: DataSourceWriteInput): Promise<void> {
      // Checked before the empty-records return so a misconfiguration is
      // never masked by an empty write.
      assertInputMatchesInsert(input.config, dataSourceName)

      const loadStrategy: LoadStrategy = input.config.loadStrategy ?? "append"
      const target = input.config.table

      // Empty input: nothing to write, regardless of load strategy.
      if (input.records.length === 0) {
        return
      }

      const columns = isPlainObject(input.schema)
        ? jsonSchemaToColumns(input.schema as ColumnSchema)
        : []
      if (columns.length === 0) {
        throw new Error(
          `Trino insert write for "${dataSourceName}" requires a schema with at least one property`
        )
      }

      assertCapabilities(dataSource, loadStrategy, config, dataSourceName)

      // Render every row before any statement is sent, so a value that does
      // not fit its type or the statement limit fails the write up front.
      const rows = input.records.map((record) => renderRow(record, columns))
      const prepared: PreparedRows = { columns, rows }
      const longestPrefix = Math.max(
        ...insertTargets(loadStrategy, target).map(
          (t) => statementPrefix(t, columns).length
        )
      )
      assertRowsFit(prepared, longestPrefix, limits.maxStatementLength)

      switch (loadStrategy) {
        case "append": {
          if (config.autoCreateTable) {
            await createIfNotExists(dataSource, target, columns)
          }
          await insertAll(dataSource, target, prepared, limits)
          break
        }
        case "full_load": {
          await fullLoadSwap(
            dataSource,
            target,
            prepared,
            limits,
            dataSourceName
          )
          break
        }
        case "full_load_append": {
          const latest: Target = {
            ...target,
            tableName: `${target.tableName}_latest`,
          }
          const all: Target = {
            ...target,
            tableName: `${target.tableName}_all`,
          }
          // Replace latest first; only extend all after latest succeeds.
          await fullLoadSwap(
            dataSource,
            latest,
            prepared,
            limits,
            dataSourceName
          )
          if (config.autoCreateTable) {
            await createIfNotExists(dataSource, all, columns)
          }
          await insertAll(dataSource, all, prepared, limits)
          break
        }
        default: {
          throw new Error(
            `Unsupported load strategy for Trino insert write: ${String(loadStrategy)}`
          )
        }
      }
    },
  }
}

/** The typed columns of a write and every record rendered as a `VALUES` tuple. */
interface PreparedRows {
  columns: readonly ColumnDefinition[]
  rows: readonly string[]
}

/** Name of the pending table of a full-load swap. */
function pendingTarget(target: Target): Target {
  return { ...target, tableName: `${target.tableName}__pending_${Date.now()}` }
}

/**
 * The tables a load strategy inserts into. Pending tables carry a placeholder
 * suffix of the same length as the real one, so prefix lengths are exact.
 */
function insertTargets(loadStrategy: LoadStrategy, target: Target): Target[] {
  const placeholder = (t: Target): Target => ({
    ...t,
    tableName: `${t.tableName}__pending_${"0".repeat(String(Date.now()).length)}`,
  })
  switch (loadStrategy) {
    case "append": {
      return [target]
    }
    case "full_load": {
      return [placeholder(target)]
    }
    case "full_load_append": {
      return [
        placeholder({ ...target, tableName: `${target.tableName}_latest` }),
        { ...target, tableName: `${target.tableName}_all` },
      ]
    }
    default: {
      return [target]
    }
  }
}

/** The `INSERT INTO <table> (<columns>) VALUES ` prefix of a statement. */
function statementPrefix(
  target: Target,
  columns: readonly ColumnDefinition[]
): string {
  const cols = quotedColumns(columns.map((c) => c.name))
  return `INSERT INTO ${qualified(target)} (${cols}) VALUES `
}

/**
 * Rejects the write when a single rendered row does not fit into one
 * statement for the longest target prefix.
 *
 * @throws {DataSourceValidationError} Naming the row (1-based), its length
 *   and the limit. The caller can shorten the row, so the API sends a 400.
 */
function assertRowsFit(
  prepared: PreparedRows,
  prefixLength: number,
  maxStatementLength: number
): void {
  for (const [index, row] of prepared.rows.entries()) {
    if (prefixLength + row.length > maxStatementLength) {
      throw new DataSourceValidationError(
        `Row ${index + 1} renders to ${row.length} characters; with the INSERT prefix it exceeds maxStatementLength (${maxStatementLength})`
      )
    }
  }
}

/**
 * Verifies the data source reports the DDL capabilities required by the
 * requested load strategy / options.
 */
function assertCapabilities(
  dataSource: DataSource,
  loadStrategy: LoadStrategy,
  config: { autoCreateTable?: boolean },
  dataSourceName: string
): void {
  const needsCreate =
    config.autoCreateTable === true ||
    loadStrategy === "full_load" ||
    loadStrategy === "full_load_append"
  const needsDrop =
    loadStrategy === "full_load" || loadStrategy === "full_load_append"

  if (needsCreate && !dataSource.capabilities.ddl.createTable) {
    throw new Error(
      `Trino insert write for "${dataSourceName}" requires CREATE TABLE support, which this data source does not report`
    )
  }
  if (needsDrop && !dataSource.capabilities.ddl.dropTable) {
    throw new Error(
      `Trino insert write for "${dataSourceName}" requires DROP TABLE support, which this data source does not report`
    )
  }
}

/** Fully-qualified quoted identifier for a target table. */
function qualified(target: Target): string {
  return quoteQualifiedIdentifier(
    target.catalog,
    target.schema,
    target.tableName
  )
}

/** Comma-separated quoted column list, e.g. `"a", "b"`. */
function quotedColumns(columnNames: readonly string[]): string {
  return columnNames.map(quoteIdentifier).join(", ")
}

/**
 * Creates the target table with typed columns if it does not already exist.
 *
 * Column types are derived from the write input JSON schema. Uses
 * `CREATE TABLE IF NOT EXISTS` so an existing table is left untouched.
 */
async function createIfNotExists(
  dataSource: DataSource,
  target: Target,
  columns: readonly ColumnDefinition[]
): Promise<void> {
  // The Hive metastore refuses `-` and other punctuation in struct field names
  // (D14a), and `,` in column names. The check also refuses them for catalogs
  // that would accept them: the generic trade-off.
  assertHiveColumnNames(columns)
  const columnList = columns
    .map((c) => `${quoteIdentifier(c.name)} ${renderColumnType(c.type)}`)
    .join(", ")
  const sql = `CREATE TABLE IF NOT EXISTS ${qualified(target)} (${columnList})`
  await dataSource.query({ sql })
}

/**
 * Inserts all rendered rows into the target. A batch closes when it reaches
 * `batchSize` rows or the next row would make the statement longer than
 * `maxStatementLength`.
 */
async function insertAll(
  dataSource: DataSource,
  target: Target,
  prepared: PreparedRows,
  limits: BatchLimits
): Promise<void> {
  const prefix = statementPrefix(target, prepared.columns)
  const { length: prefixLength } = prefix
  const batches: string[][] = []
  let batch: string[] = []
  let length = prefixLength

  for (const row of prepared.rows) {
    const added = (batch.length > 0 ? 2 : 0) + row.length
    if (
      batch.length > 0 &&
      (batch.length >= limits.batchSize ||
        length + added > limits.maxStatementLength)
    ) {
      batches.push(batch)
      batch = []
      length = prefixLength
    }
    length += (batch.length > 0 ? 2 : 0) + row.length
    batch.push(row)
  }
  if (batch.length > 0) {
    batches.push(batch)
  }

  for (const rows of batches) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await dataSource.query({ sql: `${prefix}${rows.join(", ")}` })
    } catch (error) {
      // eslint-disable-next-line no-await-in-loop
      throw await explainTypeMismatch(error, dataSource, target, prepared)
    }
  }
}

/**
 * Turns Trino's `TYPE_MISMATCH` for a write with nested columns into a message
 * that names the column, by reading the target's columns once. Any other
 * error, a failed metadata read, or no mismatch found returns the original
 * error unchanged.
 *
 * The check uses the Trino error name, never its message, which can echo the
 * statement.
 */
async function explainTypeMismatch(
  error: unknown,
  dataSource: DataSource,
  target: Target,
  prepared: PreparedRows
): Promise<unknown> {
  // A decimal column is a leaf, like a scalar: only row and array can be the
  // wrong nesting.
  const nested = prepared.columns.filter(
    (c) => c.type.kind === "row" || c.type.kind === "array"
  )
  const trinoError =
    error instanceof TrinoQueryError
      ? error
      : (error as { cause?: unknown } | null)?.cause
  if (
    nested.length === 0 ||
    !(trinoError instanceof TrinoQueryError) ||
    trinoError.errorName !== "TYPE_MISMATCH"
  ) {
    return error
  }

  let actual: { name: string; type: string }[]
  try {
    actual = await dataSource.columns(
      target.catalog,
      target.schema,
      target.tableName
    )
  } catch {
    return error
  }

  // Hive lower-cases column names, so match case-insensitively.
  const byName = new Map(actual.map((c) => [c.name.toLowerCase(), c.type]))
  for (const column of nested) {
    const actualType = byName.get(column.name.toLowerCase())
    if (actualType === undefined) {
      continue
    }
    const actualKind = /^\s*row\s*\(/iu.test(actualType)
      ? "row"
      : /^\s*array\s*\(/iu.test(actualType)
        ? "array"
        : "scalar"
    if (actualKind !== column.type.kind) {
      return new Error(
        `Column "${column.name}" of ${qualified(target)} is ${actualType}; the endpoint writes ${renderColumnType(column.type)}. Recreate the table or change the column.`,
        { cause: error }
      )
    }
  }
  return error
}

/**
 * `full_load` via a pending-table swap: insert into a unique pending table,
 * rename the original aside, rename the pending table into place, then drop the
 * original. Not atomic: the table name is absent between the two renames. If
 * the second rename fails, the original is restored and the pending table is
 * retained, with its fully-qualified name reported.
 */
async function fullLoadSwap(
  dataSource: DataSource,
  target: Target,
  prepared: PreparedRows,
  limits: BatchLimits,
  dataSourceName: string
): Promise<void> {
  const pending = pendingTarget(target)
  const pendingFqn = qualified(pending)

  // Checked before the pending table exists, so a refused name leaves
  // nothing behind.
  assertHiveColumnNames(prepared.columns)

  // Create the pending table with typed columns derived from the schema, so
  // full_load does not require the original table to already exist.
  try {
    await createTable(dataSource, pending, prepared.columns)
  } catch (error) {
    throw withContext(
      `Trino full_load for "${dataSourceName}": failed to create pending table ${pendingFqn}: ${messageOf(error)}`,
      error
    )
  }

  try {
    await insertAll(dataSource, pending, prepared, limits)
  } catch (error) {
    await dropQuietly(dataSource, pending)
    throw withContext(
      `Trino full_load for "${dataSourceName}": insert into pending table failed; pending table dropped, original unchanged: ${messageOf(error)}`,
      error
    )
  }

  // Swap: move the original aside, rename pending into place, then drop the
  // moved-aside original. Trino has no atomic table replacement, so the table
  // name is briefly absent between the two renames. Keeping the original as a
  // backup means a failed second rename restores it instead of losing it.
  const backup: Target = {
    ...target,
    tableName: `${target.tableName}__previous_${Date.now()}`,
  }
  let hadOriginal = true
  try {
    await dataSource.query({
      sql: `ALTER TABLE ${qualified(target)} RENAME TO ${qualified(backup)}`,
    })
  } catch {
    // No original table (first load), or it cannot be moved. Either way the
    // pending rename below decides: it fails if the name is still taken.
    hadOriginal = false
  }
  try {
    await dataSource.query({
      sql: `ALTER TABLE ${pendingFqn} RENAME TO ${qualified(target)}`,
    })
  } catch (error) {
    if (hadOriginal) {
      try {
        await dataSource.query({
          sql: `ALTER TABLE ${qualified(backup)} RENAME TO ${qualified(target)}`,
        })
      } catch (restoreError) {
        throw new Error(
          `Trino full_load for "${dataSourceName}": rename of pending table failed and the original could not be restored. ` +
            `Original is kept as ${qualified(backup)}; new data is in ${pendingFqn}: ${messageOf(error)}; restore: ${messageOf(restoreError)}`,
          { cause: restoreError }
        )
      }
    }
    throw new Error(
      `Trino full_load for "${dataSourceName}": rename of pending table failed; ${hadOriginal ? "original restored" : "original unchanged"}. ` +
        `Recover from pending table ${pendingFqn}: ${messageOf(error)}`,
      { cause: error }
    )
  }
  if (hadOriginal) {
    // The write already succeeded, so a failed drop must not fail it. Warn,
    // because the backup keeps the old data and its storage until removed.
    try {
      await dataSource.dropTable(
        backup.catalog,
        backup.schema,
        backup.tableName
      )
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn(
        `Trino full_load for "${dataSourceName}": the new data is in place, but the previous table ` +
          `${qualified(backup)} could not be dropped. Drop it by hand: ${messageOf(error)}`
      )
    }
  }
}
/**
 * Renders a typed `CREATE TABLE` (without `IF NOT EXISTS`) for the pending
 * table used in the full-load swap.
 */
async function createTable(
  dataSource: DataSource,
  target: Target,
  columns: readonly ColumnDefinition[]
): Promise<void> {
  const columnList = columns
    .map((c) => `${quoteIdentifier(c.name)} ${renderColumnType(c.type)}`)
    .join(", ")
  await dataSource.query({
    sql: `CREATE TABLE ${qualified(target)} (${columnList})`,
  })
}

/** Best-effort drop that never throws (used for recovery cleanup). */
async function dropQuietly(
  dataSource: DataSource,
  target: Target
): Promise<void> {
  try {
    await dataSource.dropTable(target.catalog, target.schema, target.tableName)
  } catch {
    // Cleanup is best-effort; the caller reports the primary failure.
  }
}

/**
 * Adds swap context to a failure that left the original table unchanged.
 *
 * A {@link DataSourceError} keeps its adapter, data source and category, so
 * the API reports it like the same failure in an `append` (for example a
 * query error as `QUERY_ERROR`, a timeout as `TIMEOUT`) instead of a 500.
 * Any other error becomes a plain `Error`.
 */
function withContext(message: string, error: unknown): Error {
  if (error instanceof DataSourceError) {
    return new DataSourceError(
      message,
      error.adapter,
      error.dataSource,
      error.category,
      { cause: error }
    )
  }
  return new Error(message, { cause: error })
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
