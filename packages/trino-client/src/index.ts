import {
  TrinoClientError,
  TrinoCancellationError,
  TrinoQueryError,
  TrinoTimeoutError,
} from "./errors"
import { POST_RETRYABLE_STATUS_CODES, withRetry } from "./retry"
import type { RetryConfig } from "./retry"
import { parseTrinoJson } from "./reviver"
import type {
  ColumnInfo,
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
  ColumnInfo,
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
  /** In-flight queries of `query()`, mapped to their current `nextUri`. */
  private readonly activeQueries = new Map<string, string | undefined>()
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
    const deadline = this.startDeadline()
    const result = await this.runStatement<TRow>(
      sql,
      impersonateAs,
      signal,
      deadline
    )
    let { nextUri } = result
    this.activeQueries.set(result.id, nextUri)

    try {
      const columns = result.columns ?? []
      const allData: TRow[] = transform
        ? (result.data ?? []).map((row) => transform(row as unknown[], columns))
        : (result.data ?? [])

      while (nextUri) {
        this.assertNotStopped(signal, deadline, result.id)
        // eslint-disable-next-line no-await-in-loop
        const next = await this.fetchNext<TRow>(
          nextUri,
          signal,
          deadline,
          result.id
        )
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
        if (this.activeQueries.has(result.id)) {
          this.activeQueries.set(result.id, nextUri)
        }
      }

      return allData
    } catch (error) {
      if (TrinoClient.isStop(error)) {
        await this.cancelQuietly(result.id, nextUri)
      }
      throw error
    } finally {
      this.activeQueries.delete(result.id)
    }
  }

  /**
   * Executes a SQL statement and returns an async generator that yields rows
   * one at a time as pages are fetched.
   *
   * The `timeout` option covers the whole stream, from this call until the
   * last row, including the time the caller spends between rows.
   */
  async stream<TRow>({
    sql,
    impersonateAs,
    signal,
    transform,
  }: QueryProps<TRow>): Promise<AsyncGenerator<TRow>> {
    const deadline = this.startDeadline()
    const result = await this.runStatement<TRow>(
      sql,
      impersonateAs,
      signal,
      deadline
    )
    const columns = result.columns ?? []
    const initialData: TRow[] = transform
      ? (result.data ?? []).map((row) => transform(row as unknown[], columns))
      : (result.data ?? [])
    let { nextUri } = result

    const fetchNext = this.fetchNext.bind(this)
    const assertNotStopped = this.assertNotStopped.bind(this)
    const cancelQuietly = this.cancelQuietly.bind(this)
    const queryId = result.id

    async function* streamRows() {
      // Set when an error ends the stream, so `finally` only handles a
      // caller that stops iterating early.
      let failed = false
      try {
        for (const row of initialData) {
          assertNotStopped(signal, deadline, queryId)
          yield row
        }

        while (nextUri) {
          assertNotStopped(signal, deadline, queryId)
          // eslint-disable-next-line no-await-in-loop
          const next = await fetchNext<TRow>(nextUri, signal, deadline, queryId)
          // Advance before yielding, so a stop while the caller holds a row
          // cancels via the current nextUri.
          ;({ nextUri } = next)
          const nextColumns = next.columns ?? columns
          if (next.data) {
            for (const row of next.data) {
              assertNotStopped(signal, deadline, queryId)
              yield transform ? transform(row as unknown[], nextColumns) : row
            }
          }
        }
      } catch (error) {
        failed = true
        if (TrinoClient.isStop(error)) {
          await cancelQuietly(queryId, nextUri)
        }
        throw error
      } finally {
        // A caller that breaks out of the loop leaves the query unfinished.
        if (!failed && nextUri !== undefined) {
          await cancelQuietly(queryId, nextUri)
        }
      }
    }

    return streamRows()
  }

  /**
   * Cancels a running query via its query ID.
   *
   * For a query this client is running with `query()`, the request is a
   * `DELETE` on the query's current `nextUri`, the cancel path of the Trino
   * client protocol. Trino allows it for whoever holds the `nextUri`, so it
   * also works when the query runs as an impersonated user (`impersonateAs`).
   * For any other query ID it falls back to `DELETE /v1/query/{queryId}`,
   * which Trino only allows when the authenticated user may kill queries of
   * the query's owner.
   *
   * @param queryId - The Trino query ID.
   * @throws {@link TrinoClientError} when Trino rejects the request with a
   *   status other than 404 (query already gone).
   */
  async cancelQuery(queryId: string): Promise<void> {
    await this.sendCancel(queryId, this.activeQueries.get(queryId))
  }

  /** Sends the cancel request for one query; see {@link cancelQuery}. */
  private async sendCancel(queryId: string, nextUri?: string): Promise<void> {
    if (nextUri !== undefined) {
      this.assertAllowedNextUri(nextUri)
    }
    const response = await fetch(
      nextUri ??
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
    const ids = [...this.activeQueries.keys()]
    await Promise.allSettled(ids.map((id) => this.cancelQuery(id)))
  }

  /**
   * Returns the IDs of all currently active (in-flight) queries.
   */
  getActiveQueries(): string[] {
    return [...this.activeQueries.keys()]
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

  // ─── Private ─────────────────────────────────────────────────────────────

  private async runStatement<TRow>(
    sql: string,
    impersonateAs?: string,
    signal?: AbortSignal,
    deadline?: AbortSignal
  ): Promise<QueryResult<TRow>> {
    this.assertNotStopped(signal, deadline)
    TrinoClient.assertValidImpersonateAs(impersonateAs)

    return withRetry(
      async () => {
        try {
          const response = await fetch(
            `${this.host}:${this.port}/v1/statement`,
            {
              method: "POST",
              body: sql,
              headers: {
                ...this.getHeaders(),
                ...(impersonateAs ? { "X-Trino-User": impersonateAs } : {}),
              },
              signal: TrinoClient.combineSignals(signal, deadline),
            }
          )
          return await TrinoClient.readResult<TRow>(response)
        } catch (error) {
          // An abort, also one that hits while the body is read, becomes a
          // TrinoCancellationError or TrinoTimeoutError.
          this.assertNotStopped(signal, deadline)
          throw error
        }
      },
      this.retryConfig,
      POST_RETRYABLE_STATUS_CODES
    )
  }

  private async fetchNext<TRow>(
    nextUri: string,
    signal?: AbortSignal,
    deadline?: AbortSignal,
    queryId?: string
  ): Promise<QueryResult<TRow>> {
    this.assertAllowedNextUri(nextUri)
    return withRetry(async () => {
      try {
        const response = await fetch(nextUri, {
          method: "GET",
          headers: this.getHeaders(),
          signal: TrinoClient.combineSignals(signal, deadline),
        })
        return await TrinoClient.readResult<TRow>(response)
      } catch (error) {
        // An abort, also one that hits while the body is read, becomes a
        // TrinoCancellationError or TrinoTimeoutError.
        this.assertNotStopped(signal, deadline, queryId)
        throw error
      }
    }, this.retryConfig)
  }

  /**
   * Reads one statement response: rejects a non-2xx status, parses the body
   * and throws the query error Trino reports in it.
   */
  private static async readResult<TRow>(
    response: Response
  ): Promise<QueryResult<TRow>> {
    if (!response.ok) {
      throw new TrinoClientError(
        `${response.status} - ${response.statusText}`,
        response.status
      )
    }

    const data = parseTrinoJson(await response.text()) as QueryResult<TRow>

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

  /**
   * Throws when the caller aborted the query or its deadline passed. A
   * caller abort wins, because it is the explicit request.
   */
  private assertNotStopped(
    signal?: AbortSignal,
    deadline?: AbortSignal,
    queryId?: string
  ): void {
    if (signal?.aborted) {
      throw new TrinoCancellationError(
        signal.reason ?? "Query was aborted",
        queryId
      )
    }
    if (deadline?.aborted) {
      throw new TrinoTimeoutError(
        `Query exceeded the timeout of ${String(this.defaultTimeout)} ms`,
        queryId
      )
    }
  }

  /**
   * Starts the deadline of one query. All requests of the query share it, so
   * `timeout` bounds the whole query rather than each request.
   */
  private startDeadline(): AbortSignal | undefined {
    return this.defaultTimeout
      ? AbortSignal.timeout(this.defaultTimeout)
      : undefined
  }

  /**
   * Whether `error` means the client stopped the query (caller abort or
   * deadline). Trino keeps running such a query until it is cancelled.
   */
  private static isStop(error: unknown): boolean {
    return (
      error instanceof TrinoCancellationError ||
      error instanceof TrinoTimeoutError
    )
  }

  /**
   * Cancels a query on Trino via `nextUri` (or its ID when there is none) and
   * ignores a failure, for cleanup paths.
   */
  private async cancelQuietly(
    queryId: string,
    nextUri?: string
  ): Promise<void> {
    try {
      await this.sendCancel(queryId, nextUri)
    } catch {
      // Cleanup is best-effort; the caller reports the original error.
    }
  }

  /** Combines the caller signal and the query deadline for one request. */
  private static combineSignals(
    signal?: AbortSignal,
    deadline?: AbortSignal
  ): AbortSignal | undefined {
    if (signal && deadline) {
      return AbortSignal.any([signal, deadline])
    }
    return signal ?? deadline
  }
}
