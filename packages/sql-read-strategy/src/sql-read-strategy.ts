import type {
  DataSource,
  DataSourceReadInput,
  DataSourceReadResult,
  DataSourceReadStrategy,
  ReadValidationConfig,
  ResolveAuth,
} from "@lakeql/datasource"
import { DataSourceValidationError, validatePaging } from "@lakeql/datasource"
import { calculatePageInfo } from "@lakeql/helpers/calculate-page-info"
import type { QueryDialect } from "@lakeql/query-builder"
import { generateQuery } from "@lakeql/query-builder"
import type {
  ResponseNormalizationInput,
  ResponseNormalizer,
  TransformSchema,
} from "@lakeql/response-transformer"
import { transformRecords } from "@lakeql/response-transformer"

import { SqlReadStrategyConfigurationError } from "./configuration-error"

/**
 * Fallback page size used when neither the read input nor the injected
 * {@link SqlReadStrategyConfig.defaultPerPage} supplies a `perPage`.
 *
 * This deliberately duplicates `@lakeql/config`'s `SYSTEM_DEFAULT_PER_PAGE`
 * value for the unwired-strategy case (a strategy constructed without a
 * resolved paging config) and lives here to avoid an inverted cross-package
 * import from the read strategy into the config package.
 */
const SQL_READ_DEFAULT_PER_PAGE = 100

/**
 * Configuration accepted by {@link createSqlReadStrategy}.
 *
 * Carries the adapter-neutral data source, auth resolution function,
 * backend-specific query dialect, and backend-specific response
 * normalizer. All three adapter-name–carrying fields must agree.
 */
export interface SqlReadStrategyConfig {
  /** Data source used for query execution. */
  dataSource: DataSource
  /** Auth resolution function for request-scoped credentials. */
  resolveAuth: ResolveAuth
  /** Adapter-specific Kysely-based query dialect. */
  dialect: QueryDialect
  /** Adapter-specific response normalizer. */
  normalizer: ResponseNormalizer
  /** Optional read-input validation limits (e.g. `maxPerPage`). */
  readValidation?: ReadValidationConfig
  /**
   * Page size applied when a read input omits `perPage`. Falls back to
   * {@link SQL_READ_DEFAULT_PER_PAGE} when this is also absent.
   */
  defaultPerPage?: number
}

/**
 * Creates a shared SQL read strategy from adapter-injected dependencies.
 *
 * Validates that the adapter names on the data source, dialect, and
 * normalizer are strictly equal. Throws
 * {@link SqlReadStrategyConfigurationError} on mismatch.
 *
 * The strategy uses the Kysely-based query builder to generate SQL from
 * the injected dialect and then passes raw response rows through the
 * injected normalizer.
 *
 * @param config - Data source, auth resolver, dialect, and normalizer.
 * @returns A fully initialized {@link DataSourceReadStrategy}.
 * @throws {SqlReadStrategyConfigurationError} When adapter names do not all match.
 * @throws {RangeError} When `defaultPerPage` or `readValidation.maxPerPage` is
 *   set and is not a positive safe integer, or when `defaultPerPage` exceeds
 *   `readValidation.maxPerPage`.
 */
export function createSqlReadStrategy(
  config: SqlReadStrategyConfig
): DataSourceReadStrategy {
  const {
    dataSource,
    resolveAuth,
    dialect,
    normalizer,
    readValidation,
    defaultPerPage,
  } = config

  if (
    dataSource.adapter !== dialect.adapterName ||
    dataSource.adapter !== normalizer.adapterName
  ) {
    throw new SqlReadStrategyConfigurationError(
      dataSource.adapter,
      dialect.adapterName,
      normalizer.adapterName
    )
  }

  assertPositiveSafeInteger("defaultPerPage", defaultPerPage)
  assertPositiveSafeInteger(
    "readValidation.maxPerPage",
    readValidation?.maxPerPage
  )
  if (
    defaultPerPage !== undefined &&
    readValidation?.maxPerPage !== undefined &&
    defaultPerPage > readValidation.maxPerPage
  ) {
    throw new RangeError(
      `Invalid defaultPerPage value: ${String(defaultPerPage)}. Must not exceed readValidation.maxPerPage (${String(readValidation.maxPerPage)}).`
    )
  }
  return {
    async read<T>(
      input: DataSourceReadInput
    ): Promise<DataSourceReadResult<T>> {
      const { page } = input.paging
      const perPage =
        input.paging.perPage ?? defaultPerPage ?? SQL_READ_DEFAULT_PER_PAGE

      // 1. Validate paging (and sorting shape) before any query construction
      validatePaging({ page, perPage, sorting: input.sorting }, readValidation)
      // 1a. Require a sort order. T-SQL rejects OFFSET ... FETCH without
      //     ORDER BY, and unsorted pages are not stable on any backend, so a
      //     missing or empty `sorting` is a client error for every SQL read.
      if (!Array.isArray(input.sorting) || input.sorting.length === 0) {
        throw new DataSourceValidationError(
          "Invalid sorting value: at least one sort entry is required.",
          { field: "sorting", value: input.sorting }
        )
      }

      // 1b. Warn (do not fail) on unexpected filter shapes; filter structures
      //     are adapter- and API-specific and may legitimately vary.
      warnOnUnexpectedFilter(input.filter)

      // 2. Reject adapter mismatch at read time
      if (input.sourceConfig.adapter !== dataSource.adapter) {
        // A wiring error on the server, not invalid caller input: a plain
        // Error, so the API masks it instead of showing it to the caller.
        throw new Error(
          `Source config adapter "${input.sourceConfig.adapter}" does not match ` +
            `bound data source adapter "${dataSource.adapter}"`
        )
      }

      // 3. Derive limit and offset from paging; normalize null offset to 0
      const { limit, offset: rawOffset } = calculatePageInfo({
        totalCount: 0,
        page,
        perPage,
      })
      const offset = rawOffset ?? 0

      // 4. Build the SQL query via the Kysely-based query builder with injected dialect
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const compiled = generateQuery<any>({
        dialect,
        catalog: input.sourceConfig.catalog,
        schema: input.sourceConfig.schema,
        table: input.sourceConfig.tableName,
        selectFields: [...input.selectFields],
        userQuery: (input.filter ?? {}) as Record<string, unknown>,
        sorting: input.sorting as {
          field: string
          direction: "asc" | "desc"
        }[],
        paging: { limit, offset },
        fields: input.fields,
      })

      const { sql, parameters } = compiled

      // 5. Resolve request auth
      const { requestAuth, options } = await resolveAuth(
        input.sourceConfig.dataSource,
        input.context
      )

      // 6. Execute the query; filter values travel as bind parameters
      const rows = await dataSource.query({
        sql,
        ...(parameters.length > 0 ? { parameters } : {}),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        requestAuth,
        options,
      })

      // 7. Normalize the response
      const normalizationInput: ResponseNormalizationInput = {
        response: rows,
        selectFields: input.selectFields,
        fields: input.fields,
        schema: input.schema,
      }
      const normalized =
        normalizer.normalize<Record<string, unknown>>(normalizationInput)

      // 7b. Apply schema-aware transformation to the keyed records.
      // The field map renames columns to API names at every schema level
      // (nested fields that SQL aliases cannot reach).
      const transformed = transformRecords({
        records: normalized.data,
        schema: input.schema as TransformSchema,
        fields: input.fields,
      })

      // 7c. A count that is not a non-negative safe integer is a faulty
      //     normalizer, a server fault rather than caller input.
      if (
        !Number.isSafeInteger(normalized.totalCount) ||
        normalized.totalCount < 0
      ) {
        throw new RangeError(
          `Normalizer returned an invalid totalCount: ${String(normalized.totalCount)}. Must be a non-negative safe integer.`
        )
      }
      // 8. Construct final pageInfo from actual totalCount
      const finalPageInfo = calculatePageInfo({
        totalCount: normalized.totalCount,
        page,
        perPage,
      })

      // 9. Map to DataSourceReadResult
      return {
        totalCount: normalized.totalCount,
        pageInfo: {
          maxPages: finalPageInfo.maxPages,
          hasNext: finalPageInfo.hasNext,
          hasPrevious: finalPageInfo.hasPrevious,
          currentPage: finalPageInfo.currentPage,
          nextPage: finalPageInfo.nextPage,
          previousPage: finalPageInfo.previousPage,
        },
        nodes: transformed as T[],
      }
    },
  }
}

/**
 * Throws when an optional limit is set but is not a positive safe integer.
 *
 * @param name - Option name used in the error message.
 * @param value - Configured value, or `undefined` when not set.
 * @throws {RangeError} When `value` is defined and not a positive safe integer.
 */
function assertPositiveSafeInteger(
  name: string,
  value: number | undefined
): void {
  if (value === undefined) {
    return
  }
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(
      `Invalid ${name} value: ${String(value)}. Must be a positive safe integer.`
    )
  }
}
/**
 * Emits a one-off warning when a read filter is neither absent nor a plain
 * object. Filter shapes are adapter- and API-specific, so an unexpected shape
 * is reported but not treated as a hard failure.
 *
 * @param filter - The read input filter to inspect.
 */
function warnOnUnexpectedFilter(filter: unknown): void {
  if (filter === undefined || filter === null) {
    return
  }
  if (typeof filter === "object" && !Array.isArray(filter)) {
    return
  }
  // eslint-disable-next-line no-console
  console.warn(
    `[sql-read-strategy] Unexpected filter shape: expected an object, received ${
      Array.isArray(filter) ? "array" : typeof filter
    }. The filter will be forwarded to the query builder as-is.`
  )
}
