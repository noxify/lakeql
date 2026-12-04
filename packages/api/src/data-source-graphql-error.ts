// oxlint-disable unicorn/custom-error-definition -- DataSourceGraphQLError keeps
// `name` "GraphQLError", like AuthorizationError, so it reads as a plain
// GraphQL error everywhere.
/**
 * The client-facing GraphQL error for a failed data-source call.
 *
 * Engine messages can name catalogs, tables and columns, or contain generated
 * SQL. So the client gets a fixed message, code and HTTP status per category.
 * The {@link DataSourceError} with all details stays on the error for server
 * logs and the `onError` hook.
 *
 * @module
 */
import type {
  DataSourceError,
  DataSourceErrorCategory,
} from "@lakeql/datasource"
import { GraphQLError } from "graphql"

/** What the client sees for one {@link DataSourceErrorCategory}. */
interface ClientError {
  message: string
  code: string
  status: number
}

/** The client-facing message, code and HTTP status per category. */
const CLIENT_ERRORS: Record<DataSourceErrorCategory, ClientError> = {
  auth: {
    message: "Permission denied",
    code: "PERMISSION_DENIED",
    status: 403,
  },
  query: { message: "Query failed", code: "QUERY_ERROR", status: 400 },
  network: {
    message: "Data source unreachable",
    code: "NETWORK_ERROR",
    status: 502,
  },
  timeout: { message: "Data source timed out", code: "TIMEOUT", status: 504 },
  cancelled: { message: "Query cancelled", code: "CANCELLED", status: 499 },
  unsupported: {
    message: "Operation not supported",
    code: "UNSUPPORTED_OPERATION",
    status: 400,
  },
}

/** Used for a category without an entry, e.g. from a newer adapter. */
const UNKNOWN_CLIENT_ERROR: ClientError = {
  message: "Unexpected error",
  code: "UNKNOWN",
  status: 500,
}

/**
 * Thrown by `handleErrorResponse` for a {@link DataSourceError}.
 *
 * It is a `GraphQLError` without an `originalError`, so the masked-errors
 * setting passes it through with its fixed message and code. The engine
 * message, data source and adapter are only on {@link dataSourceError}.
 */
export class DataSourceGraphQLError extends GraphQLError {
  // `name` stays "GraphQLError" on purpose, as on AuthorizationError.
  // Use `instanceof DataSourceGraphQLError` to detect it.
  /** The data-source error with the engine message, for logging only. */
  readonly dataSourceError: DataSourceError

  /**
   * @param dataSourceError - The failed call. Its `category` selects the
   *   client message, the `extensions.code` and the HTTP status.
   */
  constructor(dataSourceError: DataSourceError) {
    const client = Object.hasOwn(CLIENT_ERRORS, dataSourceError.category)
      ? CLIENT_ERRORS[dataSourceError.category]
      : UNKNOWN_CLIENT_ERROR
    super(client.message, {
      extensions: { code: client.code, http: { status: client.status } },
    })
    this.dataSourceError = dataSourceError
  }
}
