// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/prefer-import-in-mock
// oxlint-disable import/first
import { describe, expect, it, vi } from "vitest"

vi.mock("../src/env", () => ({
  env: {},
}))

vi.mock("@lakeql/logger/console", () => ({
  error: vi.fn(),
}))

import { DataSourceError, DataSourceValidationError } from "@lakeql/datasource"
import { AuthScopeFailureType } from "@pothos/plugin-scope-auth"
import { GraphQLError } from "graphql"

import { BadUserInputError } from "../src/bad-user-input-error"
import { DataSourceGraphQLError } from "../src/data-source-graphql-error"
import {
  createPermission,
  handleErrorResponse,
  throwFirstError,
} from "../src/helpers"

function getGraphQLError(fn: () => void): GraphQLError {
  let caught: unknown
  try {
    fn()
  } catch (error) {
    caught = error
  }
  return caught as GraphQLError
}

describe(handleErrorResponse, () => {
  it("maps auth category to PERMISSION_DENIED with status 403", () => {
    const error = new DataSourceError("denied", "trino", "warehouse", "auth")

    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err).toBeInstanceOf(DataSourceGraphQLError)
    expect(err.message).toBe("Permission denied")
    expect(err.extensions.code).toBe("PERMISSION_DENIED")
    expect((err.extensions.http as { status: number }).status).toBe(403)
  })

  it("maps query category to QUERY_ERROR with status 400", () => {
    const error = new DataSourceError("bad sql", "trino", "warehouse", "query")

    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err.extensions.code).toBe("QUERY_ERROR")
    expect((err.extensions.http as { status: number }).status).toBe(400)
  })

  it("maps timeout category to TIMEOUT with status 504", () => {
    const error = new DataSourceError(
      "timed out",
      "trino",
      "warehouse",
      "timeout"
    )

    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err.extensions.code).toBe("TIMEOUT")
    expect((err.extensions.http as { status: number }).status).toBe(504)
  })

  it("maps network category to NETWORK_ERROR with status 502", () => {
    const error = new DataSourceError(
      "unreachable",
      "trino",
      "warehouse",
      "network"
    )

    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err.extensions.code).toBe("NETWORK_ERROR")
    expect((err.extensions.http as { status: number }).status).toBe(502)
  })

  it.each([
    ["auth", "Permission denied", "PERMISSION_DENIED", 403],
    ["query", "Query failed", "QUERY_ERROR", 400],
    ["network", "Data source unreachable", "NETWORK_ERROR", 502],
    ["timeout", "Data source timed out", "TIMEOUT", 504],
    ["cancelled", "Query cancelled", "CANCELLED", 499],
    ["unsupported", "Operation not supported", "UNSUPPORTED_OPERATION", 400],
  ] as const)(
    "sends a fixed message for the %s category",
    (category, message, code, status) => {
      const error = new DataSourceError(
        "line 1:8: Table 'hive.sales.orders' does not exist",
        "trino",
        "warehouse",
        category
      )

      const err = getGraphQLError(() => handleErrorResponse(error))
      expect(err.message).toBe(message)
      expect(err.extensions).toStrictEqual({ code, http: { status } })
    }
  )

  it("keeps the details off the extensions", () => {
    const error = new DataSourceError("denied", "trino", "warehouse", "auth")

    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err.extensions).not.toHaveProperty("adapter")
    expect(err.extensions).not.toHaveProperty("dataSource")
  })

  it("keeps the DataSourceError on the error, not as originalError", () => {
    // Yoga masks a GraphQLError whose originalError is not a GraphQLError.
    const error = new DataSourceError("denied", "trino", "warehouse", "auth")

    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err.cause).toBeUndefined()
    expect((err as DataSourceGraphQLError).dataSourceError).toBe(error)
  })

  it("sends a DataSourceValidationError as BAD_USER_INPUT with status 400", () => {
    const error = new DataSourceValidationError(
      "Invalid perPage value: 500. Must not exceed 100.",
      { field: "perPage", value: 500 }
    )

    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err).toBeInstanceOf(BadUserInputError)
    expect(err.message).toBe("Invalid perPage value: 500. Must not exceed 100.")
    expect(err.extensions).toStrictEqual({
      code: "BAD_USER_INPUT",
      field: "perPage",
      http: { status: 400 },
    })
    // Without an originalError, Yoga does not mask it.
    expect(err.cause).toBeUndefined()
    expect((err as BadUserInputError).validationError).toBe(error)
  })

  it("re-throws a GraphQLError unchanged", () => {
    const error = new GraphQLError("No fields to return defined.", {
      extensions: { code: "BAD_USER_INPUT", http: { status: 400 } },
    })

    expect(getGraphQLError(() => handleErrorResponse(error))).toBe(error)
  })

  it("leaves out field when the validation error has none", () => {
    const err = getGraphQLError(() =>
      handleErrorResponse(new DataSourceValidationError("bad sorting"))
    )
    expect(err.extensions).toStrictEqual({
      code: "BAD_USER_INPUT",
      http: { status: 400 },
    })
  })

  it("tells the client a committed write only failed its cleanup, with status 500", () => {
    // The api does not depend on @lakeql/storage, so the error is matched by shape.
    const error = Object.assign(new Error("delete boom"), {
      name: "WritePipelineError",
      phase: "cleanup",
      committed: true,
    })
    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err.message).toBe(
      "Data written, old files could not be removed. Do not resend."
    )
    expect(err.extensions).toStrictEqual({
      code: "WRITE_CLEANUP_FAILED",
      http: { status: 500 },
    })
    // Without an originalError, Yoga does not mask it.
    expect(err.originalError).toBeUndefined()
  })

  it("keeps a failed write phase of a WritePipelineError as UNKNOWN", () => {
    const error = Object.assign(new Error("upload boom"), {
      name: "WritePipelineError",
      phase: "upload",
      committed: false,
    })
    const err = getGraphQLError(() => handleErrorResponse(error))
    expect(err.extensions.code).toBe("UNKNOWN")
  })

  it("wraps non-DataSourceError as UNKNOWN with status 500", () => {
    const err = getGraphQLError(() => handleErrorResponse(new Error("boom")))
    expect(err.message).toBe("boom")
    expect(err.extensions.code).toBe("UNKNOWN")
    expect((err.extensions.http as { status: number }).status).toBe(500)
  })

  it("uses a generic message for non-Error throwables", () => {
    const err = getGraphQLError(() => handleErrorResponse("some string"))
    expect(err.message).toBe("Unknown exception")
    expect(err.extensions.code).toBe("UNKNOWN")
    expect((err.extensions.http as { status: number }).status).toBe(500)
  })
})

describe(throwFirstError, () => {
  it("re-throws the error when failure has an error property", () => {
    const originalError = new Error("original error")
    const failure = {
      kind: AuthScopeFailureType.AuthScope as const,
      scope: "test",
      parameter: "test",
      error: originalError,
    }

    expect(() => throwFirstError(failure)).toThrow(originalError)
  })

  it("throws Permission denied with 403 for AnyAuthScopes kind", () => {
    const failure = {
      kind: AuthScopeFailureType.AnyAuthScopes as const,
      failures: [] as never[],
    }

    expect(() => throwFirstError(failure)).toThrow(GraphQLError)

    const err = getGraphQLError(() => throwFirstError(failure))
    expect(err.message).toBe("Permission denied")
    expect(err.extensions.code).toBe("PERMISSION_DENIED")
    expect((err.extensions.http as { status: number }).status).toBe(403)
  })

  it("throws Permission denied with 403 for AllAuthScopes kind", () => {
    const failure = {
      kind: AuthScopeFailureType.AllAuthScopes as const,
      failures: [] as never[],
    }

    expect(() => throwFirstError(failure)).toThrow(GraphQLError)

    const err = getGraphQLError(() => throwFirstError(failure))
    expect(err.message).toBe("Permission denied")
    expect(err.extensions.code).toBe("PERMISSION_DENIED")
    expect((err.extensions.http as { status: number }).status).toBe(403)
  })
})

describe(createPermission, () => {
  it("builds a permission entry with dataSource and rules", () => {
    const result = createPermission("warehouse", (rule) => [
      rule({ schema: "sales", tables: ["orders", "customers"] }),
    ])

    expect(result).toStrictEqual({
      dataSource: "warehouse",
      rules: [{ schema: "sales", tables: ["orders", "customers"] }],
    })
  })

  it("passes the rule identity helper through unchanged", () => {
    const result = createPermission("warehouse", (rule) => [
      rule({ catalog: "hive", schema: "finance", tables: ["*"] }),
    ])

    expect(result.rules).toStrictEqual([
      { catalog: "hive", schema: "finance", tables: ["*"] },
    ])
  })

  it("supports multiple rules", () => {
    const result = createPermission("lake", (rule) => [
      rule({ schema: "a", tables: ["t1"] }),
      rule({ schema: "b", tables: ["*"] }),
    ])

    expect(result.rules).toHaveLength(2)
    expect(result.dataSource).toBe("lake")
  })

  it("supports an empty rules list", () => {
    const result = createPermission("empty", () => [])

    expect(result).toStrictEqual({ dataSource: "empty", rules: [] })
  })

  describe("typed form", () => {
    const allConfigs = [
      {
        dataSource: "warehouse",
        catalog: "hive",
        schema: "sales",
        tableName: "orders",
      },
    ] as const

    it("returns a builder that produces the same entry as the string form", () => {
      const permission = createPermission<typeof allConfigs>()

      expect(
        permission("warehouse", (rule) => [
          rule({ catalog: "hive", schema: "sales", tables: ["orders"] }),
        ])
      ).toStrictEqual(
        createPermission("warehouse", (rule) => [
          rule({ catalog: "hive", schema: "sales", tables: ["orders"] }),
        ])
      )
    })

    it("needs no registry value at runtime", () => {
      // Only the type is passed, so a type-only import of the registry works.
      const permission = createPermission<readonly []>()

      expect(permission("any", () => [])).toStrictEqual({
        dataSource: "any",
        rules: [],
      })
    })
  })
})
