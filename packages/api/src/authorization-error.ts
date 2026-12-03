// oxlint-disable unicorn/custom-error-definition -- AuthorizationError keeps
// `name` "GraphQLError": Yoga detects GraphQL errors by name and masks others.
/**
 * The error a field throws when its auth scopes deny the request, and the
 * mapping from a Pothos scope-auth failure to it.
 *
 * A caller without a user gets 401 `UNAUTHENTICATED`; an authenticated caller
 * without a matching rule gets 403 `PERMISSION_DENIED`. The failed scope and
 * the target table stay on the error for server-side logging only: GraphQL
 * serializes just `message`, `locations`, `path` and `extensions`.
 *
 * @module
 */

import type { AuthFailure } from "@pothos/plugin-scope-auth"
import { AuthScopeFailureType } from "@pothos/plugin-scope-auth"
import { GraphQLError } from "graphql"

import type { PermissionFields } from "./types"

/**
 * Why a request was denied: no authenticated user, or an authenticated user
 * whose permission check did not pass.
 */
export type AuthorizationFailureReason = "unauthenticated" | "forbidden"

/** Options of {@link AuthorizationError}. */
export interface AuthorizationErrorOptions {
  /** The auth scope that failed, e.g. `authorized` or `readPermission`. */
  scope?: string
  /** The table a `readPermission`/`writePermission` scope checked. */
  target?: PermissionFields
  /**
   * The underlying failure, for example a rejected token exchange. It is
   * logged instead of the AuthorizationError itself and never sent to the
   * client. It is not set as `cause`, because Yoga masks a GraphQL error with
   * a non-GraphQL cause.
   */
  detail?: unknown
}

/**
 * Thrown when a field's auth scopes deny the request.
 *
 * It is a `GraphQLError`, so the masked-errors setting passes it through
 * unchanged. `reason`, `scope` and `target` are for logs and the `onError`
 * hook; clients see only the message and `extensions`.
 */
export class AuthorizationError extends GraphQLError {
  // `name` stays "GraphQLError" on purpose: Yoga recognizes GraphQL errors by
  // name, not by class, and masks any other error as "Unexpected error.".
  // Use `instanceof AuthorizationError` to detect it.

  /** Why the request was denied. */
  readonly reason: AuthorizationFailureReason

  /** The auth scope that failed, when known. */
  readonly scope: string | undefined

  /** The table a permission scope checked, when the failed scope had one. */
  readonly target: PermissionFields | undefined
  /** The underlying failure, for logging only, when one was given. */
  readonly detail: unknown

  /**
   * @param reason - Why the request was denied. `unauthenticated` maps to
   *   401 `UNAUTHENTICATED` with `WWW-Authenticate: Bearer`, `forbidden` to
   *   403 `PERMISSION_DENIED`.
   * @param options - The failed scope and its target, for logging.
   */
  constructor(
    reason: AuthorizationFailureReason,
    options: AuthorizationErrorOptions = {}
  ) {
    super(
      reason === "unauthenticated" ? "Not authenticated" : "Permission denied",
      {
        extensions:
          reason === "unauthenticated"
            ? {
                code: "UNAUTHENTICATED",
                http: {
                  status: 401,
                  headers: { "WWW-Authenticate": "Bearer" },
                },
              }
            : { code: "PERMISSION_DENIED", http: { status: 403 } },
      }
    )
    this.reason = reason
    this.scope = options.scope
    this.target = options.target
    this.detail = options.detail
  }
}

/** Scopes whose parameter is the checked table. */
const PERMISSION_SCOPES = new Set(["readPermission", "writePermission"])

interface ScopeFailure {
  scope: string
  parameter: unknown
}

/** Collects the single-scope failures of a failure tree, in order. */
function scopeFailures(failure: AuthFailure): ScopeFailure[] {
  switch (failure.kind) {
    case AuthScopeFailureType.AuthScope: {
      return [{ scope: failure.scope, parameter: failure.parameter }]
    }
    case AuthScopeFailureType.AllAuthScopes:
    case AuthScopeFailureType.AnyAuthScopes: {
      return failure.failures.flatMap(scopeFailures)
    }
    default: {
      return []
    }
  }
}

function isPermissionFields(value: unknown): value is PermissionFields {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PermissionFields).dataSource === "string" &&
    typeof (value as PermissionFields).tableName === "string"
  )
}

/**
 * Maps a Pothos scope-auth failure to an {@link AuthorizationError}.
 *
 * The request is `unauthenticated` when there is no current user, or, without
 * a context, when the `authorized` scope failed. Otherwise it is `forbidden`,
 * and the first failed permission scope supplies `scope` and `target`.
 *
 * @param failure - The failure Pothos reports for the denied field.
 * @param context - The request context, when available.
 * @returns The error to throw for the denied field.
 */
export function authorizationErrorFor(
  failure: AuthFailure,
  context?: { currentUser?: unknown }
): AuthorizationError {
  const failures = scopeFailures(failure)
  const unauthenticated =
    context === undefined
      ? failures.some((f) => f.scope === "authorized")
      : !context.currentUser

  if (unauthenticated) {
    return new AuthorizationError("unauthenticated", { scope: "authorized" })
  }

  const permission =
    failures.find((f) => PERMISSION_SCOPES.has(f.scope)) ?? failures[0]
  return new AuthorizationError("forbidden", {
    scope: permission?.scope,
    target:
      permission && isPermissionFields(permission.parameter)
        ? permission.parameter
        : undefined,
  })
}
