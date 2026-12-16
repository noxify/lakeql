/**
 * ClickHouse `INSERT` write strategy.
 *
 * Sends rows as `JSONEachRow` in the request body, never as SQL text, and
 * supports the three neutral load strategies (`append`, `full_load`,
 * `full_load_append`). `full_load` loads a pending table and swaps it in with
 * `EXCHANGE TABLES`; the first load into a missing table renames the loaded
 * pending table into place.
 *
 * This module imports only neutral `@lakeql/datasource` types and the
 * adapter's own helpers.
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
  ColumnInfo,
  DataSource,
  DataSourceWriteInput,
  DataSourceWriteStrategy,
  LoadStrategy,
} from "@lakeql/datasource"

import {
  isNullable,
  parseWriteType,
  renderWriteType,
  toWriteType,
} from "./column-type"
import type { WriteColumn } from "./column-type"
import type { ClickHouseWriteConfig } from "./config"
import { CATALOG } from "./constants"
import { toInsertRows } from "./row-values"
import { quoteIdentifier, quoteQualifiedIdentifier } from "./sql-helpers"
import { getWriteAccess } from "./write-access"
import type { ClickHouseWriteAccess } from "./write-access"

/** Default number of rows per insert request. */
export const DEFAULT_BATCH_SIZE = 10_000

/** Resolved configuration for {@link createClickHouseInsertWriteStrategy}. */
export interface ClickHouseInsertWriteStrategyConfig {
  /** The adapter's own data source, used for inserts, DDL and metadata. */
  dataSource: DataSource
  /** Configured runtime name of the data source (for error context). */
  dataSourceName: string
  /** Validated adapter write options. */
  config: ClickHouseWriteConfig
}

/** A table in the single ClickHouse catalog. */
interface Target {
  schema: string
  tableName: string
}

/** The columns a write sends for one table, and whether the table exists. */
interface Plan {
  target: Target
  exists: boolean
  /** Columns with the types their values are checked against. */
  columns: WriteColumn[]
}

/** Everything a load strategy needs that does not change during a write. */
interface Context {
  access: ClickHouseWriteAccess
  dataSource: DataSource
  dataSourceName: string
  batchSize: number
  asyncInsert: boolean
  autoCreateTable: boolean
  orderBy: readonly string[] | undefined
  keepShadowTables: boolean
  /** The columns derived from the write schema. */
  schemaColumns: WriteColumn[]
}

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
      `Endpoint expects writeMethod "storage", but data source "${dataSourceName}" uses the insert write strategy, the only one ClickHouse has. Use writeMethod "insert" in the endpoint.`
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
      `ClickHouse insert write for "${dataSourceName}" does not support ${unsupported.join(", ")}. Remove them from the write config.`
    )
  }
}

/**
 * Verifies the data source reports the DDL capabilities the load strategy
 * needs.
 */
function assertCapabilities(
  dataSource: DataSource,
  loadStrategy: LoadStrategy,
  autoCreateTable: boolean,
  dataSourceName: string
): void {
  const swaps = loadStrategy !== "append"
  if ((autoCreateTable || swaps) && !dataSource.capabilities.ddl.createTable) {
    throw new Error(
      `ClickHouse insert write for "${dataSourceName}" requires CREATE TABLE support, which this data source does not report`
    )
  }
  if (swaps && !dataSource.capabilities.ddl.dropTable) {
    throw new Error(
      `ClickHouse insert write for "${dataSourceName}" requires DROP TABLE support, which this data source does not report`
    )
  }
}

function qualified(target: Target): string {
  return quoteQualifiedIdentifier(target.schema, target.tableName)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Adds swap context to a failure that left the original table unchanged.
 *
 * A {@link DataSourceError} keeps its adapter, data source and category, so
 * the API reports it like the same failure in an `append`. Any other error
 * becomes a plain `Error`.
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

/** Builds the typed columns of the write schema; `orderBy` columns are not Nullable. */
function buildSchemaColumns(
  columns: readonly ColumnDefinition[],
  orderBy: readonly string[] | undefined
): WriteColumn[] {
  const names = new Set(columns.map((column) => column.name))
  const unknown = (orderBy ?? []).filter((name) => !names.has(name))
  if (unknown.length > 0) {
    throw new DataSourceValidationError(
      `writeConfig.orderBy names columns that are not in the write schema: ${unknown.join(", ")}`,
      { field: "orderBy" }
    )
  }
  const sorted = new Set(orderBy)
  return columns.map((column) => ({
    name: column.name,
    type: toWriteType(column.type, !sorted.has(column.name)),
  }))
}

function createTableSql(
  target: Target,
  columns: readonly WriteColumn[],
  orderBy: readonly string[] | undefined,
  ifNotExists: boolean
): string {
  const definitions = columns
    .map(
      (column) =>
        `${quoteIdentifier(column.name)} ${renderWriteType(column.type)}`
    )
    .join(", ")
  const sortingKey =
    orderBy === undefined
      ? "tuple()"
      : `(${orderBy.map((name) => quoteIdentifier(name)).join(", ")})`
  return `CREATE TABLE ${ifNotExists ? "IF NOT EXISTS " : ""}${qualified(target)} (${definitions}) ENGINE = MergeTree ORDER BY ${sortingKey}`
}

/** Whether a column can be left out of an insert without a silent default. */
function canBeOmitted(info: ColumnInfo): boolean {
  return info.extra === "DEFAULT" || isNullable(parseWriteType(info.type))
}

/**
 * Reads the columns of a table and decides which columns a write sends.
 *
 * A missing table plans the schema columns. For an existing table the types
 * come from the table, so a value is checked against what the server
 * stores. `exact` demands that the write covers every writable column of the
 * table (a swap replaces the table, so a deviation is a schema change);
 * otherwise a column of the table may be left out when it is `Nullable` or has
 * a `DEFAULT`.
 *
 * @throws {DataSourceValidationError} Naming the columns that differ.
 */
async function planTarget(
  context: Context,
  target: Target,
  exact: boolean
): Promise<Plan> {
  const infos = await context.dataSource.columns(
    CATALOG,
    target.schema,
    target.tableName
  )
  if (infos.length === 0) {
    return { target, exists: false, columns: context.schemaColumns }
  }
  const writable = infos.filter(
    (info) => info.extra !== "MATERIALIZED" && info.extra !== "ALIAS"
  )
  const writableNames = new Set(writable.map((info) => info.name))
  const inputNames = new Set(context.schemaColumns.map((column) => column.name))
  const notInTable = [...inputNames].filter((name) => !writableNames.has(name))
  const notInInput = writable
    .filter(
      (info) => !inputNames.has(info.name) && (exact || !canBeOmitted(info))
    )
    .map((info) => info.name)
  if (notInTable.length > 0 || notInInput.length > 0) {
    const parts = [
      notInTable.length > 0
        ? `columns not in the table: ${notInTable.join(", ")}`
        : undefined,
      notInInput.length > 0
        ? `table columns not in the write: ${notInInput.join(", ")}`
        : undefined,
    ].filter((part) => part !== undefined)
    throw new DataSourceValidationError(
      `The columns of the write do not match ${qualified(target)} (${parts.join("; ")}).${exact ? " A full load does not change the columns of a table; recreate the table or change the endpoint." : ""}`
    )
  }
  const typeOf = new Map(writable.map((info) => [info.name, info.type]))
  return {
    target,
    exists: true,
    columns: context.schemaColumns.map((column) => ({
      name: column.name,
      type: parseWriteType(typeOf.get(column.name) as string),
    })),
  }
}

/** Rejects a missing table unless it is created for this write. */
function assertTableAvailable(context: Context, plan: Plan): void {
  if (!plan.exists && !context.autoCreateTable) {
    throw new Error(
      `ClickHouse insert write for "${context.dataSourceName}": table ${qualified(plan.target)} does not exist. Create it, or set writeConfig.autoCreateTable.`
    )
  }
}

/** Sends the rows in batches of `batchSize`. */
async function insertAll(
  context: Context,
  target: Target,
  rows: readonly Record<string, unknown>[]
): Promise<void> {
  const table = qualified(target)
  for (let start = 0; start < rows.length; start += context.batchSize) {
    // Batches are sent one after the other so a failed one stops the write.
    // eslint-disable-next-line no-await-in-loop
    await context.access.insertRows(
      table,
      rows.slice(start, start + context.batchSize),
      { asyncInsert: context.asyncInsert }
    )
  }
}

/** Best-effort drop that never throws (used for recovery cleanup). */
async function dropQuietly(context: Context, target: Target): Promise<void> {
  try {
    await context.access.execute(
      `DROP TABLE IF EXISTS ${qualified(target)} SYNC`
    )
  } catch {
    // Cleanup is best-effort; the caller reports the primary failure.
  }
}

function warn(message: string): void {
  // The write has already succeeded; the message tells the operator which
  // table is left over.
  // eslint-disable-next-line no-console
  console.warn(message)
}

/**
 * `full_load` of one table.
 *
 * Existing table: `CREATE TABLE <pending> AS <target>` (same engine and
 * sorting key), load the pending table, `EXCHANGE TABLES`, then drop the
 * pending table, which holds the old data after the swap. Missing table:
 * create the pending table from the write schema, load it and `RENAME` it into
 * place. A failure before the swap drops the pending table and leaves the
 * target unchanged.
 */
async function fullLoad(
  context: Context,
  plan: Plan,
  rows: readonly Record<string, unknown>[]
): Promise<void> {
  const { target } = plan
  const label = `ClickHouse full_load for "${context.dataSourceName}"`
  const pending: Target = {
    ...target,
    tableName: `${target.tableName}__pending_${Date.now()}`,
  }
  const pendingName = qualified(pending)
  try {
    await context.access.execute(
      plan.exists
        ? `CREATE TABLE ${pendingName} AS ${qualified(target)}`
        : createTableSql(pending, plan.columns, context.orderBy, false)
    )
  } catch (error) {
    throw withContext(
      `${label}: failed to create pending table ${pendingName}: ${messageOf(error)}`,
      error
    )
  }
  try {
    await insertAll(context, pending, rows)
  } catch (error) {
    await dropQuietly(context, pending)
    throw withContext(
      `${label}: insert into pending table ${pendingName} failed; pending table dropped, ${qualified(target)} unchanged: ${messageOf(error)}`,
      error
    )
  }
  try {
    await context.access.execute(
      plan.exists
        ? `EXCHANGE TABLES ${qualified(target)} AND ${pendingName}`
        : `RENAME TABLE ${pendingName} TO ${qualified(target)}`
    )
  } catch (error) {
    await dropQuietly(context, pending)
    throw withContext(
      `${label}: ${plan.exists ? "exchange" : "rename"} of pending table ${pendingName} failed; pending table dropped, ${qualified(target)} unchanged: ${messageOf(error)}`,
      error
    )
  }
  if (plan.exists) {
    await retireOldData(context, pending, label)
  }
}

/**
 * After the swap the pending table holds the previous data. Drops it, or
 * keeps it under a `__previous_` name when `keepShadowTables` is set. The
 * write already succeeded, so a failure here only warns.
 */
async function retireOldData(
  context: Context,
  holder: Target,
  label: string
): Promise<void> {
  const holderName = qualified(holder)
  if (context.keepShadowTables) {
    const kept: Target = {
      ...holder,
      tableName: holder.tableName.replace("__pending_", "__previous_"),
    }
    try {
      await context.access.execute(
        `RENAME TABLE ${holderName} TO ${qualified(kept)}`
      )
    } catch (error) {
      warn(
        `${label}: the new data is in place; the previous data stays in ${holderName}: ${messageOf(error)}`
      )
    }
    return
  }
  try {
    await context.access.execute(`DROP TABLE ${holderName} SYNC`)
  } catch (error) {
    warn(
      `${label}: the new data is in place, but the previous table ${holderName} could not be dropped. Drop it by hand: ${messageOf(error)}`
    )
  }
}

/** `append` of already checked rows; creates the table when asked to. */
async function appendRows(
  context: Context,
  plan: Plan,
  rows: readonly Record<string, unknown>[]
): Promise<void> {
  if (!plan.exists) {
    await context.access.execute(
      createTableSql(plan.target, plan.columns, context.orderBy, true)
    )
  }
  await insertAll(context, plan.target, rows)
}

/**
 * Creates a ClickHouse {@link DataSourceWriteStrategy} that writes with
 * `INSERT ... FORMAT JSONEachRow`.
 *
 * - `append`: inserts in batches; with `autoCreateTable` a missing table is
 *   created first.
 * - `full_load`: loads a pending table and swaps it in; the target is
 *   unchanged when the load fails. A column set that differs from the
 *   existing table fails before anything is created.
 * - `full_load_append`: `<table>_latest` is replaced like `full_load`,
 *   `<table>_all` is appended to. This differs from the neutral definition
 *   and matches the Trino adapter.
 *
 * Every record is checked against the column types before the first
 * statement that changes anything is sent.
 *
 * @param args - The data source (it must be this package's data source), its
 *   name and the validated write options.
 * @returns A write strategy backed by insert requests.
 * @throws {Error} When the data source is not a ClickHouse data source of
 *   this package.
 */
export function createClickHouseInsertWriteStrategy(
  args: ClickHouseInsertWriteStrategyConfig
): DataSourceWriteStrategy {
  const { dataSource, dataSourceName, config } = args
  const access = getWriteAccess(dataSource)
  if (access === undefined) {
    throw new Error(
      `ClickHouse insert write for "${dataSourceName}" requires the data source created by the ClickHouse adapter`
    )
  }
  return {
    async write(input: DataSourceWriteInput): Promise<void> {
      // Checked before the empty-records return so a misconfiguration is
      // never masked by an empty write.
      assertInputMatchesInsert(input.config, dataSourceName)
      const loadStrategy: LoadStrategy = input.config.loadStrategy ?? "append"
      const { catalog, schema, tableName } = input.config.table
      if (catalog !== CATALOG) {
        throw new DataSourceValidationError(
          `ClickHouse has a single catalog "${CATALOG}"`,
          { field: "catalog" }
        )
      }
      if (input.records.length === 0) {
        return
      }
      const columns = isPlainObject(input.schema)
        ? jsonSchemaToColumns(input.schema as ColumnSchema)
        : []
      if (columns.length === 0) {
        throw new Error(
          `ClickHouse insert write for "${dataSourceName}" requires a schema with at least one property`
        )
      }
      const autoCreateTable = config.autoCreateTable ?? false
      assertCapabilities(
        dataSource,
        loadStrategy,
        autoCreateTable,
        dataSourceName
      )
      const context: Context = {
        access,
        dataSource,
        dataSourceName,
        batchSize: config.batchSize ?? DEFAULT_BATCH_SIZE,
        asyncInsert: config.asyncInsert ?? true,
        autoCreateTable,
        orderBy: config.orderBy,
        keepShadowTables: input.config.keepShadowTables === true,
        schemaColumns: buildSchemaColumns(columns, config.orderBy),
      }
      const base: Target = { schema, tableName }
      switch (loadStrategy) {
        case "append": {
          const plan = await planTarget(context, base, false)
          assertTableAvailable(context, plan)
          const rows = toInsertRows(input.records, plan.columns)
          await appendRows(context, plan, rows)
          break
        }
        case "full_load": {
          const plan = await planTarget(context, base, true)
          const rows = toInsertRows(input.records, plan.columns)
          await fullLoad(context, plan, rows)
          break
        }
        case "full_load_append": {
          const latest = await planTarget(
            context,
            { schema, tableName: `${tableName}_latest` },
            true
          )
          const all = await planTarget(
            context,
            { schema, tableName: `${tableName}_all` },
            false
          )
          assertTableAvailable(context, all)
          // Both table's rows are checked before either table changes.
          const latestRows = toInsertRows(input.records, latest.columns)
          const allRows = toInsertRows(input.records, all.columns)
          // Replace latest first; only extend all after latest succeeded.
          await fullLoad(context, latest, latestRows)
          await appendRows(context, all, allRows)
          break
        }
        default: {
          throw new Error(
            `Unsupported load strategy for ClickHouse insert write: ${String(loadStrategy)}`
          )
        }
      }
    },
  }
}
