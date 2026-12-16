import type { AdapterName, SourceConfig } from "@lakeql/datasource"
import type {
  DatabaseIntrospector,
  DialectAdapter,
  Kysely,
  QueryCompiler,
  RawBuilder,
} from "kysely"

/**
 * Engine-specific SQL generation strategy for Kysely.
 *
 * Each adapter provides a dialect that handles identifier quoting,
 * pagination syntax, date functions, and sql-formatter language selection.
 * The dialect is injected into the query builder — the query builder
 * itself contains no adapter-specific SQL logic.
 */
export interface QueryDialect {
  /** Open adapter name identifying the backend this dialect targets. */
  readonly adapterName: AdapterName
  /** Creates the Kysely dialect adapter (e.g. PostgresAdapter, MssqlAdapter). */
  createAdapter: () => DialectAdapter
  /** Creates the Kysely query compiler for the target backend. */
  createQueryCompiler: () => QueryCompiler
  /** Creates the Kysely database introspector for the target backend. */
  createIntrospector: (db: Kysely<unknown>) => DatabaseIntrospector
  /**
   * Wraps a column in the backend-specific timestamp-to-unix conversion
   * function. The column name is quoted by the dialect as one identifier.
   *
   * The expression must reach the response as a JavaScript number of seconds
   * since 1970-01-01 (fractions allowed): the response transformer rejects
   * any other type. A driver may return a 64-bit integer as a string, so the
   * expression should yield a floating-point or decimal value.
   */
  toUnixTimestamp: (column: string) => RawBuilder<unknown>
  /**
   * Optional. Returns an expression that yields the exact text of a decimal
   * column, for a backend whose driver would hand the value over as a JS
   * number (T-SQL). `generateQuery` selects each `Decimal` field through it
   * under the alias `DECIMAL_TEXT_ALIAS_PREFIX + column`, and the response
   * normalizer renames it back. Trino and ClickHouse send decimals as text and
   * do not need it; without it a decimal column is selected as it is.
   *
   * The column name is quoted by the dialect as one identifier.
   *
   * @param column - The real column name.
   * @param precision - The number of digits of the field, when known.
   * @param scale - The number of fraction digits of the field, when known.
   * @returns An expression that selects the column as text.
   */
  decimalToText?: (
    column: string,
    precision?: number,
    scale?: number
  ) => RawBuilder<unknown>
  /**
   * Returns the raw SQL fragment that limits the rows, written after the
   * `ORDER BY`.
   *
   * `generateQuery` adds a bound `OFFSET` itself when `offset` is above zero,
   * so the fragment must not repeat it. It only receives `offset` to choose
   * its wording.
   */
  pagination: (limit: number, offset?: number) => RawBuilder<unknown>
  /**
   * Backend-specific boolean "true" literal used for the record-present
   * sentinel column in the `records` CTE. Trino uses `TRUE`; T-SQL backends
   * (e.g. Fabric) have no boolean literal and use `1`.
   */
  trueLiteral: () => RawBuilder<unknown>
  /** Returns the fully-qualified table name with backend-specific quoting. */
  qualifiedTable: (config: SourceConfig) => string
  /**
   * The characters that `LIKE` reads as pattern syntax on this backend, which
   * the query builder escapes in a filter value together with the escape
   * character `\`. Defaults to `%` and `_`. T-SQL also reads `[` as the start
   * of a character class and accepts `\[` after `ESCAPE '\'`, whereas Trino
   * rejects an escape character before anything but `%`, `_` or itself.
   */
  readonly likePatternCharacters?: readonly string[]
  /**
   * The raw, trusted SQL fragment that the query builder appends after the
   * `LIKE` pattern. `undefined` keeps the default `escape '\'`. An empty
   * string emits no clause, for backends whose `LIKE` already escapes with a
   * backslash and that reject `escape '\'` (ClickHouse reads it as an
   * unterminated literal). Never build it from user input.
   */
  readonly likeEscapeClause?: string
  /**
   * Whether the backend binds string filter values as parameters all the way
   * to the engine. When `true`, a filter value may contain control characters
   * (newline, tab, NUL), because they never become SQL text. Defaults to
   * `false`: the query builder then rejects such a value with a
   * `DataSourceValidationError` that names the field, because a backend that
   * renders values as SQL literals (Trino) cannot carry them safely.
   */
  readonly bindsStringValues?: boolean
}
