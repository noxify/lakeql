import {
  TrinoClientError,
  TrinoCancellationError,
  TrinoQueryError,
} from "./errors"
import { POST_RETRYABLE_STATUS_CODES, withRetry } from "./retry"
import type { RetryConfig } from "./retry"
import type {
  ColumnInfo,
  CreateTableProps,
  DropTableProps,
  GetColumnsProps,
  GetSchemasProps,
  GetTablesProps,
  GetViewsProps,
  QueryProps,
  QueryResult,
  TrinoClientProps,
  TrinoHeaderName,
} from "./types"

export {
  TrinoClientError,
  TrinoCancellationError,
  TrinoQueryError,
  TrinoTimeoutError,
} from "./errors"
export type { RetryConfig } from "./retry"
export { State, TrinoHeader } from "./types"
export type {
  Auth,
  BasicAuth,
  BearerAuth,
  ClientNamedTypeSignature,
  ClientTypeSignature,
  ClientTypeSignatureParameter,
  Column,
  ColumnDefinition,
  ColumnInfo,
  CreateTableProps,
  DropTableProps,
  ErrorLocation,
  FailureInfo,
  GetColumnsProps,
  GetSchemasProps,
  GetTablesProps,
  GetViewsProps,
  QueryError,
  QueryProps,
  QueryResult,
  StageStats,
  Stats,
  TrinoClientProps,
  TrinoHeaderName,
  Warning,
} from "./types"

const PROPERTY_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u
const COLUMN_TYPE_PATTERN = /^[A-Za-z][A-Za-z0-9_ (),]*$/u
/** Quotes an identifier for Trino SQL, doubling embedded double quotes. */
function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}
/** Quotes a string literal for Trino SQL, doubling embedded single quotes. */
function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}
/** Joins identifiers into a quoted, dot-separated table path. */
function quotePath(...parts: string[]): string {
  return parts.map(quoteIdentifier).join(".")
}
/**
 * A client for interacting with a Trino cluster via its REST API.
 *
 * Uses native `fetch` — no external HTTP dependencies. Supports automatic
 * pagination, streaming via async generators, query cancellation, and
 * configurable retry with exponential backoff.
 *
 * @example
 * ```ts
 * const client = new TrinoClient({
 *   host: "http://localhost",
 *   port: 8080,
 *   auth: { type: "basic", username: "user", password: "secret" },
 *   catalog: "hive",
 * })
 * const rows = await client.query({ sql: "SELECT 1" })
 * ```
 */
export class TrinoClient {
  host: string
  port: number
  headers: Headers
  private readonly retryConfig: RetryConfig
  private readonly defaultTimeout: number | undefined
  private readonly activeQueries = new Set<string>()
  private readonly allowedNextUriOrigins: ReadonlySet<string>

  /**
   * Creates a new TrinoClient instance.
   */
  constructor({
    host,
    port,
    auth,
    catalog,
    schema,
    source,
    retry,
    timeout,
    allowNextUriOrigins,
  }: TrinoClientProps) {
    this.host = host
    this.port = port
    this.allowedNextUriOrigins = new Set(
      (allowNextUriOrigins ?? []).map(TrinoClient.parseAllowedOrigin)
    )
    this.retryConfig = retry ?? {}
    this.defaultTimeout = timeout
    this.headers = new Headers()

    if (auth.type === "bearer") {
      this.setRawHeader("Authorization", `Bearer ${auth.token}`)
    } else {
      this.setRawHeader(
        "Authorization",
        `Basic ${btoa(`${auth.username}:${auth.password}`)}`
      )
    }

    this.setHeader("X-Trino-Source", source ?? "nodejs")
    this.setHeader("X-Trino-Catalog", catalog)

    if (schema) {
      this.setHeader("X-Trino-Schema", schema)
    }
  }

  /** Sets a well-known Trino request header. */
  setHeader(key: TrinoHeaderName, value: string) {
    this.headers.set(key, value)
  }

  /** Sets an arbitrary request header without key validation. */
  setRawHeader(key: string, value: string) {
    this.headers.set(key, value)
  }

  /** Returns all currently configured request headers as a plain object. */
  getHeaders(): Record<string, string> {
    return Object.fromEntries(this.headers.entries())
  }

  /**
   * Executes a SQL statement and collects all result pages into a single array.
   * Automatically follows `nextUri` pagination until the result set is complete.
   */
  async query<TRow>({
    sql,
    impersonateAs,
    signal,
    transform,
  }: QueryProps<TRow>): Promise<TRow[]> {
    const result = await this.runStatement<TRow>(sql, impersonateAs, signal)
    this.activeQueries.add(result.id)

    try {
      const columns = result.columns ?? []
      const allData: TRow[] = transform
        ? (result.data ?? []).map((row) => transform(row as unknown[], columns))
        : (result.data ?? [])

      let { nextUri } = result
      while (nextUri) {
        TrinoClient.checkAborted(signal, result.id)
        // eslint-disable-next-line no-await-in-loop
        const next = await this.fetchNext<TRow>(nextUri, signal)
        if (next.data) {
          const pageColumns = next.columns ?? columns
          for (const row of next.data) {
            allData.push(
              transform
                ? transform(row as unknown[], pageColumns)
                : (row as TRow)
            )
          }
        }
        ;({ nextUri } = next)
      }

      return allData
    } finally {
      this.activeQueries.delete(result.id)
    }
  }

  /**
   * Executes a SQL statement and returns an async generator that yields rows
   * one at a time as pages are fetched.
   */
  async stream<TRow>({
    sql,
    impersonateAs,
    signal,
    transform,
  }: QueryProps<TRow>): Promise<AsyncGenerator<TRow>> {
    const result = await this.runStatement<TRow>(sql, impersonateAs, signal)
    const columns = result.columns ?? []
    const initialData: TRow[] = transform
      ? (result.data ?? []).map((row) => transform(row as unknown[], columns))
      : (result.data ?? [])
    let { nextUri } = result

    const fetchNext = this.fetchNext.bind(this)
    const queryId = result.id

    async function* streamRows() {
      for (const row of initialData) {
        TrinoClient.checkAborted(signal, queryId)
        yield row
      }

      while (nextUri) {
        TrinoClient.checkAborted(signal, queryId)
        // eslint-disable-next-line no-await-in-loop
        const next = await fetchNext<TRow>(nextUri, signal)
        const nextColumns = next.columns ?? columns
        if (next.data) {
          for (const row of next.data) {
            TrinoClient.checkAborted(signal, queryId)
            yield transform ? transform(row as unknown[], nextColumns) : row
          }
        }
        ;({ nextUri } = next)
      }
    }

    return streamRows()
  }

  /**
   * Cancels a running query via its query ID.
   */
  async cancelQuery(queryId: string): Promise<void> {
    const response = await fetch(
      `${this.host}:${this.port}/v1/query/${encodeURIComponent(queryId)}`,
      {
        method: "DELETE",
        headers: this.getHeaders(),
      }
    )

    if (!response.ok && response.status !== 404) {
      throw new TrinoClientError(
        `Failed to cancel query ${queryId}: ${response.status} ${response.statusText}`,
        response.status
      )
    }

    this.activeQueries.delete(queryId)
  }

  /**
   * Cancels all currently active queries tracked by this client.
   */
  async cancelAllQueries(): Promise<void> {
    const ids = [...this.activeQueries]
    await Promise.allSettled(ids.map((id) => this.cancelQuery(id)))
  }

  /**
   * Returns the IDs of all currently active (in-flight) queries.
   */
  getActiveQueries(): string[] {
    return [...this.activeQueries]
  }

  /** Lists all schemas in the given catalog. */
  async schemas({ catalog }: GetSchemasProps): Promise<string[]> {
    const rows = await this.query<string[]>({
      sql: `SHOW SCHEMAS from ${quoteIdentifier(catalog)}`,
    })
    return rows.flat()
  }

  /** Lists all base tables in the given catalog and schema. */
  async tables({ catalog, schema }: GetTablesProps): Promise<string[]> {
    const rows = await this.query<string[]>({
      sql: `SELECT table_name from ${quoteIdentifier(catalog)}.information_schema.tables WHERE table_type = 'BASE TABLE' and table_schema=${quoteLiteral(schema)}`,
    })
    return rows.flat()
  }

  /** Lists all views in the given catalog and schema. */
  async views({ catalog, schema }: GetViewsProps): Promise<string[]> {
    const rows = await this.query<string[]>({
      sql: `SELECT table_name from ${quoteIdentifier(catalog)}.information_schema.tables WHERE table_type = 'VIEW' and table_schema=${quoteLiteral(schema)}`,
    })
    return rows.flat()
  }

  /** Lists all columns for the given table as typed objects. */
  async columns(
    props: GetColumnsProps & { asObject: true }
  ): Promise<ColumnInfo[]>
  /** Lists all columns for the given table as raw tuples. */
  async columns(
    props: GetColumnsProps & { asObject?: false }
  ): Promise<[name: string, type: string, extra: string, description: string][]>
  async columns({
    catalog,
    schema,
    table,
    asObject,
  }: GetColumnsProps): Promise<
    | ColumnInfo[]
    | [name: string, type: string, extra: string, description: string][]
  > {
    if (asObject) {
      return this.query<ColumnInfo>({
        sql: `SHOW COLUMNS from ${quotePath(catalog, schema, table)}`,
        transform: (row) => ({
          name: row[0] as string,
          type: row[1] as string,
          extra: row[2] as string,
          description: row[3] as string,
        }),
      })
    }

    return this.query<
      [name: string, type: string, extra: string, description: string]
    >({
      sql: `SHOW COLUMNS from ${quotePath(catalog, schema, table)}`,
    })
  }

  /**
   * Drops a table if it exists.
   *
   * @param catalog - The catalog containing the table
   * @param schema - The schema containing the table
   * @param table - The table name to drop
   * @returns true if the statement executed successfully
   */
  async dropTable({ catalog, schema, table }: DropTableProps): Promise<void> {
    await this.query({
      sql: `DROP TABLE IF EXISTS ${quotePath(catalog, schema, table)}`,
    })
  }

  /**
   * Creates an external table with the given column definitions and storage properties.
   *
   * @param catalog - The catalog to create the table in
   * @param schema - The schema to create the table in
   * @param table - The table name
   * @param columns - Array of column definitions (name + type pairs)
   * @param properties - WITH clause properties (e.g., external_location, format)
   * @param ifNotExists - Whether to use IF NOT EXISTS (default: true)
   * @throws {TrinoClientError} If a property key is not a plain identifier or a
   * column type is not a type expression. Neither can be quoted.
   */
  async createTable({
    catalog,
    schema,
    table,
    columns,
    properties,
    ifNotExists = true,
  }: CreateTableProps): Promise<void> {
    const columnDefs = columns
      .map(({ name, type }) => {
        if (!COLUMN_TYPE_PATTERN.test(type)) {
          throw new TrinoClientError(`Invalid column type: ${type}`)
        }
        return `${quoteIdentifier(name)} ${type}`
      })
      .join(",\n  ")

    const withClause = properties
      ? `\nWITH (\n  ${Object.entries(properties)
          .map(([key, value]) => {
            if (!PROPERTY_KEY_PATTERN.test(key)) {
              throw new TrinoClientError(`Invalid table property: ${key}`)
            }
            return `${key} = ${quoteLiteral(value)}`
          })
          .join(",\n  ")}\n)`
      : ""

    const ifNotExistsClause = ifNotExists ? "IF NOT EXISTS " : ""

    await this.query({
      sql: `CREATE TABLE ${ifNotExistsClause}${quotePath(catalog, schema, table)} (\n  ${columnDefs}\n)${withClause}`,
    })
  }

  // ─── Private ─────────────────────────────────────────────────────────────

  private async runStatement<TRow>(
    sql: string,
    impersonateAs?: string,
    signal?: AbortSignal
  ): Promise<QueryResult<TRow>> {
    TrinoClient.checkAborted(signal)
    TrinoClient.assertValidImpersonateAs(impersonateAs)

    return withRetry(
      async () => {
        let response: Response
        try {
          response = await fetch(`${this.host}:${this.port}/v1/statement`, {
            method: "POST",
            body: sql,
            headers: {
              ...this.getHeaders(),
              ...(impersonateAs ? { "X-Trino-User": impersonateAs } : {}),
            },
            signal: this.createSignal(signal),
          })
        } catch (error) {
          // Convert abort errors to TrinoCancellationError
          if (signal?.aborted) {
            throw new TrinoCancellationError(
              signal.reason ?? "Query was aborted"
            )
          }
          throw error
        }

        if (!response.ok) {
          throw new TrinoClientError(
            `${response.status} - ${response.statusText}`,
            response.status
          )
        }

        const data = (await response.json()) as QueryResult<TRow>

        if (data.error) {
          throw new TrinoQueryError(
            data.error.message,
            data.id,
            data.error.errorCode,
            data.error.errorName,
            data.error.errorType
          )
        }

        return data
      },
      this.retryConfig,
      POST_RETRYABLE_STATUS_CODES
    )
  }

  private async fetchNext<TRow>(
    nextUri: string,
    signal?: AbortSignal
  ): Promise<QueryResult<TRow>> {
    this.assertAllowedNextUri(nextUri)
    return withRetry(async () => {
      let response: Response
      try {
        response = await fetch(nextUri, {
          method: "GET",
          headers: this.getHeaders(),
          signal: this.createSignal(signal),
        })
      } catch (error) {
        // Convert abort errors to TrinoCancellationError
        if (signal?.aborted) {
          throw new TrinoCancellationError(signal.reason ?? "Query was aborted")
        }
        throw error
      }

      if (!response.ok) {
        throw new TrinoClientError(
          `${response.status} - ${response.statusText}`,
          response.status
        )
      }

      const data = (await response.json()) as QueryResult<TRow>

      if (data.error) {
        throw new TrinoQueryError(
          data.error.message,
          data.id,
          data.error.errorCode,
          data.error.errorName,
          data.error.errorType
        )
      }

      return data
    }, this.retryConfig)
  }

  /**
   * Rejects a `nextUri` whose origin is neither the configured one nor listed
   * in `allowNextUriOrigins`. The request carries the credentials, so it must
   * not go to a host the server names on its own.
   */
  private assertAllowedNextUri(nextUri: string): void {
    let origin: string
    try {
      ;({ origin } = new URL(nextUri))
    } catch {
      throw new TrinoClientError("Trino returned a nextUri that is not a URL")
    }
    if (
      origin === new URL(`${this.host}:${this.port}`).origin ||
      this.allowedNextUriOrigins.has(origin)
    ) {
      return
    }
    throw new TrinoClientError(
      `Trino returned a nextUri on origin ${origin}, which differs from the configured origin. Add it to the allowNextUriOrigins option to follow it.`
    )
  }
  /** Normalizes one `allowNextUriOrigins` entry to its origin. */
  private static parseAllowedOrigin(value: string): string {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      throw new TrinoClientError(
        `Invalid allowNextUriOrigins entry: ${JSON.stringify(value)} is not an origin`
      )
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new TrinoClientError(
        `Invalid allowNextUriOrigins entry: ${JSON.stringify(value)} must use http or https`
      )
    }
    return url.origin
  }
  /**
   * Rejects an `impersonateAs` value that cannot be sent as an `X-Trino-User`
   * header: whitespace only, or any character outside printable Latin-1 (and
   * tab). Runs before the request so the failure is a non-retryable 400.
   */
  private static assertValidImpersonateAs(impersonateAs?: string): void {
    if (impersonateAs === undefined || impersonateAs === "") {
      return
    }
    if (
      impersonateAs.trim() === "" ||
      !/^[\t\u0020-\u007E\u0080-\u00FF]*$/u.test(impersonateAs)
    ) {
      throw new TrinoClientError(
        "impersonateAs must not be blank and must only contain characters valid in an HTTP header (Latin-1)",
        400
      )
    }
  }

  private static checkAborted(signal?: AbortSignal, queryId?: string): void {
    if (signal?.aborted) {
      throw new TrinoCancellationError(
        signal.reason ?? "Query was aborted",
        queryId
      )
    }
  }

  private createSignal(externalSignal?: AbortSignal): AbortSignal | undefined {
    if (!this.defaultTimeout && !externalSignal) {
      return undefined
    }

    if (this.defaultTimeout && externalSignal) {
      return AbortSignal.any([
        AbortSignal.timeout(this.defaultTimeout),
        externalSignal,
      ])
    }

    if (this.defaultTimeout) {
      return AbortSignal.timeout(this.defaultTimeout)
    }

    return externalSignal
  }
}
