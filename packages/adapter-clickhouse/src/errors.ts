import {
  AuthenticationError,
  CancellationError,
  DataSourceError,
  NetworkError,
  QueryExecutionError,
  TimeoutError,
} from "@lakeql/datasource"

import { ADAPTER_NAME } from "./constants"
import { ClickHouseValueError } from "./row-values"

/** Server codes meaning the credentials were not accepted. */
const AUTHENTICATION_CODES: ReadonlySet<string> = new Set(["516", "192", "193"])

/** Node error codes of a failed connection or TLS handshake. */
const NETWORK_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "SELF_SIGNED_CERT_IN_CHAIN",
])

/** Message of the plain `Error` the client raises when `request_timeout` expires. */
const CLIENT_TIMEOUT_MESSAGE = "Timeout error."

/** Message of the error the client raises when the caller aborts a request. */
const CLIENT_ABORT_MESSAGE = "The user aborted a request."

interface CodedError extends Error {
  code: string
  type?: string
}

/** Structural guard for a ClickHouse server error: numeric `code` string. */
function isServerError(error: unknown): error is CodedError {
  const code = nodeErrorCode(error)
  return code !== undefined && /^\d+$/u.test(code)
}

function nodeErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined
  }
  const { code } = error as { code?: unknown }
  return typeof code === "string" ? code : undefined
}

function isNetworkCode(code: string): boolean {
  return (
    NETWORK_CODES.has(code) ||
    code.startsWith("CERT_") ||
    code.startsWith("ERR_TLS_CERT")
  )
}

/**
 * Classify an error raised by the ClickHouse client into the shared
 * {@link DataSourceError} hierarchy.
 *
 * Messages carry the error type and code only, never query text or values,
 * because the client's own messages echo data. An access-denied message from
 * the server is appended, since it names only the user, the grant and the
 * object. The original error is kept as `cause`. An already classified
 * {@link DataSourceError} is returned by reference.
 *
 * @param error - The caught error value.
 * @param dataSource - Runtime name of the data source for error context.
 * @returns A concrete {@link DataSourceError} subclass instance.
 */
export function classifyClickHouseError(
  error: unknown,
  dataSource: string
): DataSourceError {
  if (error instanceof DataSourceError) {
    return error
  }
  const cause = { cause: error }

  if (error instanceof ClickHouseValueError) {
    return new QueryExecutionError(
      error.message,
      ADAPTER_NAME,
      dataSource,
      cause
    )
  }

  if (isServerError(error)) {
    const { code } = error
    if (AUTHENTICATION_CODES.has(code)) {
      return new AuthenticationError(
        "ClickHouse authentication failed",
        ADAPTER_NAME,
        dataSource,
        cause
      )
    }
    if (code === "497") {
      return new AuthenticationError(
        error.message === ""
          ? "ClickHouse access denied"
          : `ClickHouse access denied: ${error.message}`,
        ADAPTER_NAME,
        dataSource,
        cause
      )
    }
    if (code === "159") {
      return new TimeoutError(
        "ClickHouse query timed out",
        ADAPTER_NAME,
        dataSource,
        cause
      )
    }
    if (code === "394") {
      return new CancellationError(
        "ClickHouse query was cancelled",
        ADAPTER_NAME,
        dataSource,
        cause
      )
    }
    return new QueryExecutionError(
      `ClickHouse query failed: ${error.type ?? "UNKNOWN"} (code ${code})`,
      ADAPTER_NAME,
      dataSource,
      cause
    )
  }

  const code = nodeErrorCode(error)
  if (code !== undefined && isNetworkCode(code)) {
    return new NetworkError(
      `ClickHouse network error: ${code}`,
      ADAPTER_NAME,
      dataSource,
      cause
    )
  }

  if (error instanceof Error) {
    if (code === undefined && error.message === CLIENT_TIMEOUT_MESSAGE) {
      return new TimeoutError(
        "ClickHouse request timed out",
        ADAPTER_NAME,
        dataSource,
        cause
      )
    }
    if (error.name === "AbortError" || error.message === CLIENT_ABORT_MESSAGE) {
      return new CancellationError(
        "ClickHouse query was cancelled",
        ADAPTER_NAME,
        dataSource,
        cause
      )
    }
    if (error.name === "TimeoutError") {
      return new TimeoutError(
        "ClickHouse request timed out",
        ADAPTER_NAME,
        dataSource,
        cause
      )
    }
  }

  return new QueryExecutionError(
    "ClickHouse query failed",
    ADAPTER_NAME,
    dataSource,
    cause
  )
}
