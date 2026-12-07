/**
 * Yoga plugin that logs GraphQL execution errors through the configured
 * logger, so failures remain observable in server logs even after
 * `handleErrorResponse` turns them into client-facing `GraphQLError`s (which
 * Yoga would otherwise treat as expected and not log).
 *
 * The log level is derived from the underlying {@link DataSourceError}
 * category: infrastructure failures (network, timeout) are logged at `error`,
 * expected client-facing failures (auth, query, unsupported, cancelled) at
 * `warn`, and anything that is not a `DataSourceError` at `error` (it is
 * unexpected). A denied auth scope ({@link AuthorizationError}) is an expected
 * client-facing failure too: it is logged at `warn` with category `auth`, the
 * reason, the failed scope and the checked table. An optional {@link ApiErrorHook} lets the application forward
 * each error to its own telemetry (OpenTelemetry, Sentry, …) without this
 * package depending on any of them.
 *
 * @module
 */

import type { DataSourceErrorCategory } from "@lakeql/datasource"
import { DataSourceError } from "@lakeql/datasource"
import type { createLogger } from "@lakeql/logger"
import type { GraphQLError } from "graphql"
import type { Plugin } from "graphql-yoga"

import { AuthorizationError } from "./authorization-error"
import { BadUserInputError } from "./bad-user-input-error"
import { DataSourceGraphQLError } from "./data-source-graphql-error"

/**
 * Context passed to an {@link ApiErrorHook} for each logged GraphQL error.
 */
export interface ApiErrorContext {
  /** The GraphQL error as surfaced to the client. */
  error: GraphQLError
  /** The underlying `DataSourceError`, when the failure originated from one. */
  dataSourceError?: DataSourceError
  /**
   * The `AuthorizationError`, when an auth scope denied the field. Carries the
   * reason, the failed scope and the checked table.
   */
  authorizationError?: AuthorizationError
  /** The GraphQL operation name, when available. */
  operationName?: string
  /** The id LakeQL generated for the request, also in `extensions.requestId`. */
  requestId?: string
  /** The caller's sanitized `x-request-id`, when it sent one. */
  clientRequestId?: string
}

/**
 * Application hook invoked for every logged GraphQL error. Use it to forward
 * errors to external telemetry (OpenTelemetry, Sentry, metrics). Thrown errors
 * from the hook are swallowed so telemetry never breaks a response.
 */
export type ApiErrorHook = (context: ApiErrorContext) => void | Promise<void>

type Logger = ReturnType<typeof createLogger>

/** Log level for a given data-source error category. */
function levelForCategory(
  category: DataSourceErrorCategory | undefined
): "error" | "warn" {
  // Infrastructure failures are actionable operational problems.
  if (category === "network" || category === "timeout") {
    return "error"
  }
  // Expected, client-facing failures (auth/query/unsupported/cancelled) — and,
  // as a fallback, anything uncategorized — are warnings, not alerts.
  return "warn"
}

/**
 * Extract the DataSourceError behind a GraphQL error, if any. It sits on a
 * {@link DataSourceGraphQLError} (the error or, after GraphQL wrapped it, its
 * original), or is the original itself when a resolver threw it unhandled.
 */
function dataSourceErrorOf(error: GraphQLError): DataSourceError | undefined {
  if (error instanceof DataSourceGraphQLError) {
    return error.dataSourceError
  }
  const original = error.cause
  if (original instanceof DataSourceGraphQLError) {
    return original.dataSourceError
  }
  return original instanceof DataSourceError ? original : undefined
}

/**
 * Extract the AuthorizationError behind a GraphQL error, if any. GraphQL wraps
 * an error thrown during execution, so it can be the error or its original.
 */
function authorizationErrorOf(
  error: GraphQLError
): AuthorizationError | undefined {
  if (error instanceof AuthorizationError) {
    return error
  }
  const original = error.cause
  return original instanceof AuthorizationError ? original : undefined
}

/**
 * Extract the BadUserInputError behind a GraphQL error, if any. GraphQL wraps
 * an error thrown during execution, so it can be the error or its original.
 */
function badUserInputErrorOf(
  error: GraphQLError
): BadUserInputError | undefined {
  if (error instanceof BadUserInputError) {
    return error
  }
  const original = error.cause
  return original instanceof BadUserInputError ? original : undefined
}

/** The request ids the request-id plugin put into the GraphQL context. */
interface RequestIdsInContext {
  requestId?: string
  clientRequestId?: string
}

/** Reads the request ids from the execution's context, if any. */
function requestIdsFrom(payload: unknown): RequestIdsInContext {
  const context = (payload as { args?: { contextValue?: unknown } } | undefined)
    ?.args?.contextValue as RequestIdsInContext | undefined
  return {
    requestId:
      typeof context?.requestId === "string" ? context.requestId : undefined,
    clientRequestId:
      typeof context?.clientRequestId === "string"
        ? context.clientRequestId
        : undefined,
  }
}

/** Log metadata for one error. Keys without a value are left out. */
function metadataFor(
  error: GraphQLError,
  dsError: DataSourceError | undefined,
  authError: AuthorizationError | undefined,
  inputError: BadUserInputError | undefined,
  ids: RequestIdsInContext
): Record<string, string | undefined> {
  const base = {
    code: (error.extensions?.code as string) ?? "UNKNOWN",
    path: error.path?.join("."),
    requestId: ids.requestId,
    clientRequestId: ids.clientRequestId,
  }
  const metadata = inputError
    ? { ...base, category: "validation", field: inputError.field }
    : authError
      ? {
          ...base,
          category: "auth",
          reason: authError.reason,
          scope: authError.scope,
          dataSource: authError.target?.dataSource,
          catalog: authError.target?.catalog,
          schema: authError.target?.schema,
          tableName: authError.target?.tableName,
        }
      : {
          ...base,
          category: dsError?.category,
          dataSource: dsError?.dataSource,
          adapter: dsError?.adapter,
        }
  return Object.fromEntries(
    Object.entries(metadata).filter(([, value]) => value !== undefined)
  )
}

/**
 * Create the error-logging plugin.
 *
 * @param logger - The configured logger.
 * @param onError - Optional application hook for external telemetry.
 * @returns A Yoga plugin that logs execution errors.
 */
export function createErrorLoggingPlugin(
  logger: Logger,
  onError?: ApiErrorHook
): Plugin {
  return {
    onExecute(payload) {
      const ids = requestIdsFrom(payload)
      return {
        onExecuteDone({ result }) {
          // Streaming/incremental results are async iterables without a static
          // `errors` array; skip them here (they are rare for this API).
          if (!("errors" in result) || !result.errors?.length) {
            return
          }

          for (const error of result.errors) {
            const dsError = dataSourceErrorOf(error)
            const authError = authorizationErrorOf(error)
            // Invalid input is the caller's to fix: a warning, not an alert.
            const inputError = badUserInputErrorOf(error)
            const level =
              authError || inputError
                ? "warn"
                : dsError
                  ? levelForCategory(dsError.category)
                  : "error"

            const entry = logger
              .withMetadata(
                metadataFor(error, dsError, authError, inputError, ids)
              )
              .withError(
                // A denial with a detail (e.g. a rejected token exchange) logs
                // the detail; it is the actionable part.
                (authError?.detail as Error | undefined) ??
                  authError ??
                  dsError ??
                  inputError?.validationError ??
                  error
              )

            // Log the engine message: the client only got a fixed one.
            const message = dsError?.message ?? error.message
            if (level === "error") {
              entry.error(message)
            } else {
              entry.warn(message)
            }

            if (onError) {
              // Telemetry must never break the response: swallow both
              // synchronous throws and rejected promises.
              try {
                void Promise.resolve(
                  onError({
                    error,
                    dataSourceError: dsError,
                    authorizationError: authError,
                    operationName: payload.args.operationName ?? undefined,
                    ...ids,
                  })
                ).catch(() => {
                  // Rejection ignored.
                })
              } catch {
                // Synchronous throw from the hook is ignored as well.
              }
            }
          }
        },
      }
    },
  }
}
