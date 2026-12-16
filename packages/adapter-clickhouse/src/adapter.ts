/**
 * ClickHouse adapter core: the `ClickHouseDataSource` implementation, the
 * adapter factory and the adapter definition.
 *
 * @module
 */

import type { ClickHouseClient, ResultSet } from "@clickhouse/client"
import type {
  AdapterFactory,
  ColumnInfo,
  DataSource,
  DataSourceCapabilities,
  QueryProps,
  ReadStrategyPaging,
  ResolveAuth,
  SourceConfig,
  TableDefinition,
} from "@lakeql/datasource"
import {
  CancellationError,
  DataSourceValidationError,
  QueryExecutionError,
  UnsupportedOperationError,
} from "@lakeql/datasource"
import { createSqlReadStrategy } from "@lakeql/sql-read-strategy"

import { createClickHouseClient } from "./client"
import {
  validateClickHouseConfig,
  validateClickHouseWriteConfig,
} from "./config"
import { ADAPTER_NAME, CATALOG } from "./constants"
import { clickhouseDialect } from "./dialect"
import { classifyClickHouseError } from "./errors"
import { createClickHouseInsertWriteStrategy } from "./insert-write-strategy"
import { COLUMNS_QUERY, SCHEMAS_QUERY, listObjectsQuery } from "./metadata"
import { clickhouseResponseNormalizer } from "./normalizer"
import { toNamedParams } from "./query-params"
import { quoteIdentifier, quoteQualifiedIdentifier } from "./sql-helpers"
import { clickhouseTypeMapper } from "./type-mapper"
import { WRITE_ACCESS } from "./write-access"
import type { ClickHouseWriteAccess, InsertRowsOptions } from "./write-access"

/** Result set of a `JSONEachRow` query. */
type RowResultSet = ResultSet<"JSONEachRow">

/**
 * Capabilities declared by every `ClickHouseDataSource`.
 *
 * Supports query, stream, all metadata discovery, DDL and the three insert
 * load strategies.
 */
const CLICKHOUSE_CAPABILITIES: DataSourceCapabilities = {
  query: true,
  stream: true,
  metadata: {
    catalogs: true,
    schemas: true,
    tables: true,
    views: true,
    columns: true,
  },
  write: {
    supported: true,
    modes: ["append", "full_load", "full_load_append"],
  },
  ddl: { createTable: true, dropTable: true },
  decimal: { maxPrecision: 76 },
}

/** @internal */
export { CLICKHOUSE_CAPABILITIES }

/**
 * Settings of every insert request. The server accepts several wrong values
 * silently under its defaults: an unknown field is dropped, a `null` becomes
 * the column default and a missing column is filled with its default.
 */
const STRICT_INSERT_SETTINGS = {
  input_format_skip_unknown_fields: 0,
  input_format_null_as_default: 0,
  date_time_input_format: "best_effort",
} as const

/** Column types accepted by `createTable()` and the ClickHouse type they map to. */
const COLUMN_TYPES: ReadonlyMap<string, string> = new Map([
  ["VARCHAR", "String"],
  ["TEXT", "String"],
  ["STRING", "String"],
  ["BIGINT", "Int64"],
  ["INTEGER", "Int32"],
  ["INT", "Int32"],
  ["SMALLINT", "Int16"],
  ["TINYINT", "Int8"],
  ["DOUBLE", "Float64"],
  ["REAL", "Float32"],
  ["BOOLEAN", "Bool"],
  ["DATE", "Date"],
  ["TIMESTAMP", "DateTime64(3, 'UTC')"],
])

const TIMESTAMP_PRECISION = /^TIMESTAMP\s*\(\s*(?<precision>\d+)\s*\)$/u

/**
 * Maps a neutral column type to a ClickHouse type from a closed vocabulary.
 *
 * @param type - Type name from a table definition.
 * @returns The ClickHouse type text.
 * @throws {Error} When the type is not in the vocabulary.
 */
function toClickHouseType(type: string): string {
  const normalized = type.trim().toUpperCase()
  const mapped = COLUMN_TYPES.get(normalized)
  if (mapped !== undefined) {
    return mapped
  }
  const precision = TIMESTAMP_PRECISION.exec(normalized)?.groups?.precision
  if (precision !== undefined && Number(precision) <= 9) {
    return `DateTime64(${Number(precision)}, 'UTC')`
  }
  throw new Error(`Unsupported column type: ${type}`)
}

/* oxlint-disable promise/avoid-new, promise/catch-or-return, promise/prefer-await-to-callbacks, promise/prefer-catch, promise/always-return -- the abort race needs a manual promise */
/**
 * Rejects after the signal aborts, without waiting for `promise`.
 *
 * The client ignores an abort once the response headers arrived, so every
 * wait on the client is raced against the signal. A value that arrives after
 * the abort is handed to `onLateValue` so the caller can release it.
 */
function raceAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  dataSourceName: string,
  hooks: { onAbort?: () => void; onLateValue?: (value: T) => void } = {}
): Promise<T> {
  if (signal === undefined) {
    return promise
  }
  return new Promise<T>((resolve, reject) => {
    let aborted = false
    const onAbort = () => {
      aborted = true
      hooks.onAbort?.()
      reject(cancellationError(dataSourceName))
    }
    if (signal.aborted) {
      onAbort()
    } else {
      signal.addEventListener("abort", onAbort, { once: true })
    }
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        if (aborted) {
          hooks.onLateValue?.(value)
        } else {
          resolve(value)
        }
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort)
        if (!aborted) {
          reject(error)
        }
      }
    )
  })
}

/* oxlint-enable promise/avoid-new, promise/catch-or-return, promise/prefer-await-to-callbacks, promise/prefer-catch, promise/always-return */

function cancellationError(dataSourceName: string): CancellationError {
  return new CancellationError(
    "ClickHouse query was cancelled",
    ADAPTER_NAME,
    dataSourceName
  )
}

/** Rejects a catalog other than the single ClickHouse catalog. */
function assertCatalog(catalog: string): void {
  if (catalog !== CATALOG) {
    throw new DataSourceValidationError(
      `ClickHouse has a single catalog "${CATALOG}"`,
      { field: "catalog" }
    )
  }
}

/** Closes a result set and ignores a failure of the close itself. */
function closeQuietly(resultSet: RowResultSet): void {
  try {
    resultSet.close()
  } catch {
    // Best effort: the response is being discarded anyway.
  }
}

/**
 * ClickHouse implementation of the adapter-neutral {@link DataSource}
 * contract.
 *
 * Constructed through `clickhouseAdapterFactory.createDataSource()`. The
 * class holds one `@clickhouse/client` client (one connection pool) and the
 * runtime data-source name for error context.
 *
 * @internal
 */
export class ClickHouseDataSource implements DataSource {
  readonly adapter = ADAPTER_NAME
  readonly capabilities = CLICKHOUSE_CAPABILITIES
  readonly typeMapper = clickhouseTypeMapper

  private readonly client: ClickHouseClient
  private readonly dataSourceName: string
  private readonly openResultSets = new Set<RowResultSet>()
  private closed = false

  /**
   * @param client - The client this data source owns and closes.
   * @param dataSourceName - Runtime name of the data source for errors.
   */
  constructor(client: ClickHouseClient, dataSourceName: string) {
    this.client = client
    this.dataSourceName = dataSourceName
  }

  /** Runs `fn` and classifies every failure into the shared error hierarchy. */
  private async executeWithErrorHandling<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (error) {
      throw classifyClickHouseError(error, this.dataSourceName)
    }
  }

  private closedError(): QueryExecutionError {
    return new QueryExecutionError(
      "DataSource is closed",
      ADAPTER_NAME,
      this.dataSourceName
    )
  }

  /** Throw if the data source has been closed. */
  private assertNotClosed(): void {
    if (this.closed) {
      throw this.closedError()
    }
  }

  /** Checks shared by query() and stream(): state, request auth and signal. */
  private assertCanRun(props: QueryProps): void {
    this.assertNotClosed()
    if (props.requestAuth !== undefined) {
      throw new UnsupportedOperationError(
        "ClickHouse request-scoped authentication is not supported",
        ADAPTER_NAME,
        this.dataSourceName,
        "requestAuth"
      )
    }
  }

  /** Sends a `JSONEachRow` query and returns the open result set. */
  private async sendQuery(
    sql: string,
    queryParams: Record<string, string | number | boolean | bigint>,
    signal: AbortSignal | undefined
  ): Promise<RowResultSet> {
    if (signal?.aborted) {
      throw cancellationError(this.dataSourceName)
    }
    return this.executeWithErrorHandling(async () =>
      raceAbort(
        this.client.query({
          query: sql,
          query_params: queryParams,
          format: "JSONEachRow",
          abort_signal: signal,
        }),
        signal,
        this.dataSourceName,
        { onLateValue: closeQuietly }
      )
    )
  }

  /** Runs a statement and reads every row. */
  private async fetchRows<TRow>(
    sql: string,
    queryParams: Record<string, string | number | boolean | bigint>,
    signal?: AbortSignal
  ): Promise<TRow[]> {
    const resultSet = await this.sendQuery(sql, queryParams, signal)
    this.openResultSets.add(resultSet)
    try {
      return await this.executeWithErrorHandling(async () =>
        raceAbort(
          resultSet.json<TRow>() as Promise<TRow[]>,
          signal,
          this.dataSourceName,
          { onAbort: () => closeQuietly(resultSet) }
        )
      )
    } finally {
      this.openResultSets.delete(resultSet)
      closeQuietly(resultSet)
    }
  }

  /**
   * Executes a SQL query and returns all rows as keyed records.
   *
   * Rejects `requestAuth` before the client is used. Positional parameters
   * are bound as named query parameters; a value without a safe binding
   * rejects with that error unclassified. An abort stops the wait and closes
   * the response, even after the response headers arrived.
   *
   * @throws {UnsupportedOperationError} When `requestAuth` is set.
   * @throws {CancellationError} When the signal aborts.
   */
  async query<TRow>(props: QueryProps): Promise<TRow[]> {
    this.assertCanRun(props)
    // Bound outside the error classifier: a value without a safe binding is a
    // caller error, not a ClickHouse or network failure.
    const queryParams = toNamedParams(props.parameters)
    return this.fetchRows<TRow>(props.sql, queryParams, props.signal)
  }

  /**
   * Executes a SQL query and returns rows as an asynchronous generator.
   *
   * The generator closes the response when it ends, fails or the consumer
   * stops early. Closing the data source ends an open generator with a
   * `QueryExecutionError`.
   */
  async stream<TRow>(props: QueryProps): Promise<AsyncGenerator<TRow>> {
    this.assertCanRun(props)
    const queryParams = toNamedParams(props.parameters)
    const resultSet = await this.sendQuery(props.sql, queryParams, props.signal)
    this.openResultSets.add(resultSet)
    const { signal } = props
    // Registered here, not in the generator body, so that an abort between
    // stream() and the first next() is observed too.
    const onAbort = () => closeQuietly(resultSet)
    signal?.addEventListener("abort", onAbort, { once: true })
    const release = () => {
      signal?.removeEventListener("abort", onAbort)
      this.openResultSets.delete(resultSet)
      closeQuietly(resultSet)
    }
    const generator = this.iterate<TRow>(resultSet, signal, release)
    let started = false
    // A generator that was never started does not run its finally block, so
    // return() and throw() release the response themselves in that case.
    const wrapped = Object.assign(Object.create(generator) as object, {
      next: (...args: [] | [unknown]) => {
        started = true
        return generator.next(...args)
      },
      return: (value: unknown) => {
        if (!started) {
          release()
        }
        return generator.return(value)
      },
      throw: (error: unknown) => {
        if (!started) {
          release()
        }
        return generator.throw(error)
      },
      [Symbol.asyncIterator]: () => wrapped,
    }) as AsyncGenerator<TRow>
    return wrapped
  }

  /** @yields {TRow} Rows of the result set, chunk by chunk. */
  private async *iterate<TRow>(
    resultSet: RowResultSet,
    signal: AbortSignal | undefined,
    release: () => void
  ): AsyncGenerator<TRow> {
    try {
      if (signal?.aborted) {
        throw cancellationError(this.dataSourceName)
      }
      for await (const rows of resultSet.stream<TRow>()) {
        if (this.closed) {
          throw this.closedError()
        }
        for (const row of rows) {
          yield row.json()
        }
      }
      // A close() that cut the response short can end the loop quietly.
      if (!this.openResultSets.has(resultSet)) {
        throw this.closedError()
      }
      if (signal?.aborted) {
        throw cancellationError(this.dataSourceName)
      }
    } catch (error) {
      if (error instanceof QueryExecutionError && this.closed) {
        throw error
      }
      if (this.closed) {
        throw this.closedError()
      }
      if (signal?.aborted) {
        throw cancellationError(this.dataSourceName)
      }
      throw classifyClickHouseError(error, this.dataSourceName)
    } finally {
      release()
    }
  }

  /**
   * The write operations of this data source for its own write strategy.
   *
   * @internal
   */
  [WRITE_ACCESS](): ClickHouseWriteAccess {
    return {
      insertRows: (table, rows, options) =>
        this.insertRows(table, rows, options),
      execute: (sql) => this.executeStatement(sql),
    }
  }

  /** Sends rows with `INSERT ... FORMAT JSONEachRow` under the strict settings. */
  private async insertRows(
    table: string,
    rows: readonly Record<string, unknown>[],
    options: InsertRowsOptions
  ): Promise<void> {
    this.assertNotClosed()
    await this.executeWithErrorHandling(async () => {
      await this.client.insert({
        table,
        values: rows as Record<string, unknown>[],
        format: "JSONEachRow",
        clickhouse_settings: {
          ...STRICT_INSERT_SETTINGS,
          ...(options.asyncInsert
            ? { async_insert: 1, wait_for_async_insert: 1 }
            : { async_insert: 0 }),
        },
      })
    })
  }

  /** Runs one statement that was built from quoted identifiers. */
  private async executeStatement(sql: string): Promise<void> {
    this.assertNotClosed()
    await this.executeWithErrorHandling(async () => {
      await this.client.command({ query: sql })
    })
  }

  /** Lists the catalogs: a ClickHouse server has exactly one. */
  async catalogs(): Promise<string[]> {
    this.assertNotClosed()
    return [CATALOG]
  }

  /**
   * Lists the user databases of the server. Returns an empty list for a
   * catalog other than `clickhouse`.
   */
  async schemas(catalog: string): Promise<string[]> {
    this.assertNotClosed()
    if (catalog !== CATALOG) {
      return []
    }
    const rows = await this.fetchRows<{ name: string }>(SCHEMAS_QUERY, {})
    return rows.map((row) => String(row.name))
  }

  /**
   * Lists the tables of a database. Returns an empty list for a catalog
   * other than `clickhouse`.
   */
  async tables(catalog: string, schema: string): Promise<string[]> {
    return this.listObjects("tables", catalog, schema)
  }

  /**
   * Lists the views and materialized views of a database. Returns an empty
   * list for a catalog other than `clickhouse`.
   */
  async views(catalog: string, schema: string): Promise<string[]> {
    return this.listObjects("views", catalog, schema)
  }

  private async listObjects(
    kind: "tables" | "views",
    catalog: string,
    schema: string
  ): Promise<string[]> {
    this.assertNotClosed()
    if (catalog !== CATALOG) {
      return []
    }
    const rows = await this.fetchRows<{ name: string }>(
      listObjectsQuery(kind),
      { db: schema }
    )
    return rows.map((row) => String(row.name))
  }

  /**
   * Lists the selectable columns of a table; `EPHEMERAL` columns are left
   * out. `default_kind` becomes `extra` and the column comment becomes
   * `description`.
   *
   * @throws {DataSourceValidationError} When the catalog is not `clickhouse`.
   */
  async columns(
    catalog: string,
    schema: string,
    table: string
  ): Promise<ColumnInfo[]> {
    this.assertNotClosed()
    assertCatalog(catalog)
    const rows = await this.fetchRows<{
      name: string
      type: string
      default_kind?: string | null
      comment?: string | null
    }>(COLUMNS_QUERY, { db: schema, t: table })
    return rows.map((row): ColumnInfo => ({
      name: String(row.name),
      type: String(row.type),
      extra: row.default_kind ? String(row.default_kind) : undefined,
      description: row.comment ? String(row.comment) : undefined,
    }))
  }

  /**
   * Creates a MergeTree table with `ORDER BY tuple()`.
   *
   * @throws {Error} For zero columns, duplicate column names, invalid
   *   identifiers or a column type outside the supported vocabulary.
   * @throws {DataSourceValidationError} When the catalog is not `clickhouse`.
   */
  async createTable(definition: TableDefinition): Promise<void> {
    this.assertNotClosed()
    if (definition.columns.length === 0) {
      throw new Error("CREATE TABLE requires at least one column")
    }
    assertCatalog(definition.catalog)

    const seenNames = new Set<string>()
    const columnDefs: string[] = []
    for (const col of definition.columns) {
      if (seenNames.has(col.name)) {
        throw new Error(`CREATE TABLE: duplicate column name "${col.name}"`)
      }
      seenNames.add(col.name)
      columnDefs.push(
        `${quoteIdentifier(col.name)} ${toClickHouseType(col.type)}`
      )
    }

    const qualified = quoteQualifiedIdentifier(
      definition.schema,
      definition.table
    )
    const query = `CREATE TABLE ${qualified} (${columnDefs.join(", ")}) ENGINE = MergeTree ORDER BY tuple()`
    await this.executeWithErrorHandling(async () => {
      await this.client.command({ query })
    })
  }

  /**
   * Drops a table if it exists.
   *
   * @throws {DataSourceValidationError} When the catalog is not `clickhouse`.
   */
  async dropTable(
    catalog: string,
    schema: string,
    table: string
  ): Promise<void> {
    this.assertNotClosed()
    assertCatalog(catalog)
    const query = `DROP TABLE IF EXISTS ${quoteQualifiedIdentifier(schema, table)}`
    await this.executeWithErrorHandling(async () => {
      await this.client.command({ query })
    })
  }

  /**
   * Returns the quoted `"schema"."table"` name; the catalog is not part of a
   * ClickHouse table name.
   *
   * @param config - Source configuration with catalog, schema and tableName.
   * @throws {DataSourceValidationError} When the catalog is not `clickhouse`.
   * @throws {Error} If a segment is empty or contains control characters.
   */
  // oxlint-disable-next-line class-methods-use-this -- contract method; stateless
  qualifiedTableName(config: SourceConfig): string {
    assertCatalog(config.catalog)
    return quoteQualifiedIdentifier(config.schema, config.tableName)
  }

  /**
   * Closes every open result set and the client. Idempotent: the client is
   * closed at most once and failures are swallowed.
   */
  async close(): Promise<void> {
    if (this.closed) {
      return
    }
    this.closed = true
    const open = [...this.openResultSets]
    this.openResultSets.clear()
    for (const resultSet of open) {
      closeQuietly(resultSet)
    }
    try {
      await this.client.close()
    } catch {
      // Best effort: resolve even if the client fails to close.
    }
  }
}

/**
 * ClickHouse adapter factory implementing the neutral {@link AdapterFactory}
 * contract.
 *
 * All construction methods are synchronous and do not perform network
 * requests.
 */
export const clickhouseAdapterFactory: AdapterFactory = {
  adapterName: ADAPTER_NAME,

  createDataSource(config: unknown, name: string): DataSource {
    validateClickHouseConfig(config)
    return new ClickHouseDataSource(createClickHouseClient(config), name)
  },

  createReadStrategy({
    dataSource,
    resolveAuth,
    paging,
  }: {
    dataSource: DataSource
    resolveAuth: ResolveAuth
    paging?: ReadStrategyPaging
  }) {
    return createSqlReadStrategy({
      dataSource,
      resolveAuth,
      dialect: clickhouseDialect,
      normalizer: clickhouseResponseNormalizer,
      readValidation: paging
        ? { maxPerPage: paging.maxRecordsPerPage }
        : undefined,
      defaultPerPage: paging?.defaultPerPage,
    })
  },

  createWriteStrategy({
    dataSource,
    dataSourceName,
    writeConfig,
  }: {
    dataSource: DataSource
    dataSourceName: string
    writeConfig: unknown
  }) {
    const config = writeConfig ?? {}
    validateClickHouseWriteConfig(config)
    return createClickHouseInsertWriteStrategy({
      dataSource,
      dataSourceName,
      config,
    })
  },
}

/**
 * Typed-config registration value compatible with
 * `AdapterDefinition<"clickhouse", ClickHouseConnectionConfig, unknown, ClickHouseWriteConfig>`
 * from `@lakeql/config` through structural typing.
 *
 * The adapter package does not import `@lakeql/config`.
 */
export const clickhouseAdapterDefinition = {
  /** Literal adapter name for typed narrowing. */
  adapterName: ADAPTER_NAME,
  /** The exact adapter factory instance. */
  factory: clickhouseAdapterFactory,
  /** The shared assertion-style config validator. */
  validateDataSourceConfig: validateClickHouseConfig,
  /** Pins the adapter's `writeConfig` type at the `defineConfig()` call site. */
  validateWriteConfig: validateClickHouseWriteConfig,
  /**
   * `pull` writes map columns as one JSON object unless the config says
   * otherwise: ClickHouse delivers a `Map` as an object.
   */
  codegenDefaults: { mapFormat: "object" },
} as const
