import { AuthScopeFailureType } from "@pothos/plugin-scope-auth"
import type { AuthFailure } from "@pothos/plugin-scope-auth"
import { GraphQLError } from "graphql"
import { describe, expect, it } from "vitest"

import {
  AuthorizationError,
  authorizationErrorFor,
} from "../src/authorization-error"
import { throwFirstError } from "../src/helpers"

const table = {
  dataSource: "warehouse",
  catalog: "hive",
  schema: "sales",
  tableName: "orders",
}

/** The failure Pothos reports for a generated field's `$all` scopes. */
function allFailure(...failures: AuthFailure[]): AuthFailure {
  return { kind: AuthScopeFailureType.AllAuthScopes, failures }
}

function scopeFailure(scope: string, parameter: unknown = true): AuthFailure {
  return { kind: AuthScopeFailureType.AuthScope, scope, parameter, error: null }
}

describe(AuthorizationError, () => {
  it("is a GraphQLError without an originalError, which Yoga's masking passes through", () => {
    // Yoga masks a GraphQL error unless the whole `originalError` chain is
    // GraphQL errors, and it detects them by class and by name.
    const error = new AuthorizationError("forbidden", { target: table })

    expect(error).toBeInstanceOf(GraphQLError)
    expect(error.name).toBe("GraphQLError")
    expect(error.cause).toBeUndefined()
  })

  it("maps unauthenticated to 401 UNAUTHENTICATED with a Bearer challenge", () => {
    const error = new AuthorizationError("unauthenticated")

    expect(error.message).toBe("Not authenticated")
    expect(error.extensions).toStrictEqual({
      code: "UNAUTHENTICATED",
      http: { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    })
  })

  it("maps forbidden to 403 PERMISSION_DENIED and keeps the target off the extensions", () => {
    const error = new AuthorizationError("forbidden", {
      scope: "readPermission",
      target: table,
    })

    expect(error.message).toBe("Permission denied")
    expect(error.extensions).toStrictEqual({
      code: "PERMISSION_DENIED",
      http: { status: 403 },
    })
    expect(JSON.stringify(error.toJSON())).not.toContain("hive")
    expect(error.target).toStrictEqual(table)
  })
})

describe(authorizationErrorFor, () => {
  it("is unauthenticated without a current user", () => {
    const error = authorizationErrorFor(
      allFailure(
        scopeFailure("authorized"),
        scopeFailure("readPermission", table)
      ),
      { currentUser: null }
    )

    expect(error.reason).toBe("unauthenticated")
    expect(error.scope).toBe("authorized")
  })

  it("is forbidden for a user and names the failed permission scope and table", () => {
    const error = authorizationErrorFor(
      allFailure(scopeFailure("readPermission", table)),
      { currentUser: { sub: "u" } }
    )

    expect(error.reason).toBe("forbidden")
    expect(error.scope).toBe("readPermission")
    expect(error.target).toStrictEqual(table)
  })

  it("without a context, treats a failed authorized scope as unauthenticated", () => {
    expect(authorizationErrorFor(scopeFailure("authorized")).reason).toBe(
      "unauthenticated"
    )
    expect(
      authorizationErrorFor(allFailure(scopeFailure("writePermission", table)))
        .reason
    ).toBe("forbidden")
  })

  it("finds the permission scope in nested failures", () => {
    const error = authorizationErrorFor(
      {
        kind: AuthScopeFailureType.AnyAuthScopes,
        failures: [allFailure(scopeFailure("writePermission", table))],
      },
      { currentUser: { sub: "u" } }
    )

    expect(error.scope).toBe("writePermission")
    expect(error.target).toStrictEqual(table)
  })

  it("leaves the target empty for a parameter that is not a table", () => {
    const error = authorizationErrorFor(scopeFailure("custom", "x"), {
      currentUser: { sub: "u" },
    })

    expect(error.scope).toBe("custom")
    expect(error.target).toBeUndefined()
  })
})

describe(throwFirstError, () => {
  it("re-throws an error a scope function threw", () => {
    const thrown = new Error("resolver broke")

    expect(() =>
      throwFirstError({
        kind: AuthScopeFailureType.AuthScopeFunction,
        error: thrown,
      })
    ).toThrow(thrown)
  })

  it("throws an AuthorizationError otherwise", () => {
    expect(() =>
      throwFirstError(allFailure(scopeFailure("readPermission", table)), {
        currentUser: { sub: "u" },
      })
    ).toThrow(AuthorizationError)
  })
})

describe("AuthorizationError detail", () => {
  it("keeps the detail for logs without setting a cause", () => {
    // A cause would make Yoga mask the error as "Unexpected error.".
    const detail = new Error("token exchange rejected")
    const error = new AuthorizationError("unauthenticated", { detail })

    expect(error.detail).toBe(detail)
    expect(error.cause).toBeUndefined()
  })
})
