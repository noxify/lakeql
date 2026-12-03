// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/prefer-import-in-mock
// oxlint-disable import/first
// oxlint-disable import/newline-after-import
// Regression tests against the REAL Pothos builder (not a recording stub).
// The `authScopes` objects below mirror exactly what the generators emit for
// query fields (`@lakeql/file-generator` query-schema) and mutation fields
// (`@lakeql/cli` mutation-schema); the generator tests pin the emitted text.
import { describe, expect, it, vi } from "vitest"
vi.mock("../src/env", () => ({
  env: {},
}))
vi.mock("@lakeql/logger/console", () => ({
  error: vi.fn(),
}))
import { DataSourceError } from "@lakeql/datasource"
import { createYoga } from "graphql-yoga"

import { builder } from "../src/builder"
import { handleErrorResponse } from "../src/helpers"
import type { Context } from "../src/types"

const sourceConfig = {
  dataSource: "default",
  tableName: "orders",
  catalog: "hive",
  schema: "sales",
}
const write = vi.fn()
builder.queryType({})
builder.queryFields((t) => ({
  orders: t.boolean({
    authScopes: {
      $all: {
        authorized: true,
        readPermission: {
          dataSource: sourceConfig.dataSource,
          tableName: sourceConfig.tableName,
          catalog: sourceConfig.catalog,
          schema: sourceConfig.schema,
        },
      },
    },
    resolve: () => true,
  }),
}))
// A custom resolver with a single scope, as the custom-resolver guide shows.
builder.queryFields((t) => ({
  me: t.boolean({
    authScopes: { authorized: true },
    resolve: () => true,
  }),
}))

builder.mutationType({})
builder.mutationFields((t) => ({
  writeOrders: t.boolean({
    authScopes: {
      $all: {
        authorized: true,
        writePermission: {
          dataSource: sourceConfig.dataSource,
          tableName: sourceConfig.tableName,
          catalog: sourceConfig.catalog,
          schema: sourceConfig.schema,
        },
      },
    },
    resolve: async () => {
      try {
        await write()
      } catch (error) {
        handleErrorResponse(error)
      }
      return true
    },
  }),
}))
const schema = builder.toSchema()
const user = { sub: "user" } as NonNullable<Context["currentUser"]>

async function run(source: string, context: Partial<Context>) {
  const yoga = createYoga({ schema, context, maskedErrors: false })
  const response = await yoga.fetch("http://localhost/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: source }),
  })
  return (await response.json()) as {
    data?: Record<string, unknown> | null
    errors?: { extensions?: Record<string, unknown> }[]
  }
}

describe("generated query authScopes ($all) with the real builder", () => {
  it("denies an authenticated user when the read rule yields false", async () => {
    const result = await run("{ orders }", {
      currentUser: user,
      hasReadPermission: () => false,
    })
    expect(result.data?.orders ?? null).toBeNull()
    expect(result.errors).toBeDefined()
  })

  it("denies an anonymous user even when the read rule passes", async () => {
    const result = await run("{ orders }", {
      currentUser: null,
      hasReadPermission: () => true,
    })
    expect(result.errors).toBeDefined()
  })

  it("allows an authenticated user whose read rule passes", async () => {
    const result = await run("{ orders }", {
      currentUser: user,
      hasReadPermission: () => true,
    })
    expect(result.errors).toBeUndefined()
    expect(result.data).toStrictEqual({ orders: true })
  })
})

describe("generated mutation authScopes ($all) with the real builder", () => {
  it("denies an anonymous mutation and never calls the write strategy", async () => {
    write.mockClear()
    const result = await run("mutation { writeOrders }", {
      currentUser: null,
      hasWritePermission: () => true,
    })
    expect(result.errors).toBeDefined()
    expect(write).not.toHaveBeenCalled()
  })

  it("denies an authenticated user without a matching Mutation rule", async () => {
    write.mockClear()
    const result = await run("mutation { writeOrders }", {
      currentUser: user,
      hasWritePermission: () => false,
    })
    expect(result.errors).toBeDefined()
    expect(write).not.toHaveBeenCalled()
  })

  it("allows an authenticated user with a matching Mutation rule", async () => {
    write.mockClear()
    write.mockResolvedValue(undefined)
    const result = await run("mutation { writeOrders }", {
      currentUser: user,
      hasWritePermission: () => true,
    })
    expect(result.errors).toBeUndefined()
    expect(result.data).toStrictEqual({ writeOrders: true })
    expect(write).toHaveBeenCalledOnce()
  })

  it("maps a DataSourceError from the write like a query error", async () => {
    write.mockRejectedValue(
      new DataSourceError("denied", "trino", "default", "auth")
    )
    const result = await run("mutation { writeOrders }", {
      currentUser: user,
      hasWritePermission: () => true,
    })
    expect(result.errors?.[0]?.extensions).toMatchObject({
      code: "PERMISSION_DENIED",
    })
  })
})

/**
 * Runs a request through Yoga and returns the HTTP status, the
 * `WWW-Authenticate` header and the errors.
 *
 * Masking stays off like in `run`: under Vitest, Yoga and Pothos load the
 * CommonJS build of `graphql` and this package the ES module build, so
 * `instanceof GraphQLError` fails across them and Yoga would mask every error.
 * At runtime they share one build; `AuthorizationError` passes Yoga's
 * masking because it is a `GraphQLError` without an `originalError`, which the
 * `authorization-error` tests pin.
 */
async function runHttp(source: string, context: Partial<Context>) {
  const yoga = createYoga({ schema, context, maskedErrors: false })
  const response = await yoga.fetch("http://localhost/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: source }),
  })
  const body = (await response.json()) as {
    errors?: { message: string; extensions?: Record<string, unknown> }[]
  }
  return {
    status: response.status,
    wwwAuthenticate: response.headers.get("www-authenticate"),
    errors: body.errors,
    raw: JSON.stringify(body),
  }
}

describe("HTTP responses for denied fields", () => {
  it("answers 401 UNAUTHENTICATED with WWW-Authenticate for an anonymous query", async () => {
    const result = await runHttp("{ orders }", {
      currentUser: null,
      hasReadPermission: () => true,
    })

    expect(result.status).toBe(401)
    expect(result.wwwAuthenticate).toBe("Bearer")
    expect(result.errors?.[0]).toMatchObject({
      message: "Not authenticated",
      extensions: { code: "UNAUTHENTICATED" },
    })
  })

  it("answers 401 for an anonymous mutation", async () => {
    const result = await runHttp("mutation { writeOrders }", {
      currentUser: null,
      hasWritePermission: () => true,
    })

    expect(result.status).toBe(401)
    expect(result.errors?.[0]?.extensions).toMatchObject({
      code: "UNAUTHENTICATED",
    })
  })

  it("answers 401 for a custom field with a single authorized scope", async () => {
    // Before, this fell back to a plain Error, which Yoga's masking turns into
    // "Unexpected error.".
    const result = await runHttp("{ me }", { currentUser: null })

    expect(result.status).toBe(401)
    expect(result.errors?.[0]?.message).toBe("Not authenticated")
  })

  it("answers 403 PERMISSION_DENIED for an authenticated user without a matching rule", async () => {
    const result = await runHttp("{ orders }", {
      currentUser: user,
      hasReadPermission: () => false,
    })

    expect(result.status).toBe(403)
    expect(result.wwwAuthenticate).toBeNull()
    expect(result.errors?.[0]).toMatchObject({
      message: "Permission denied",
      extensions: { code: "PERMISSION_DENIED" },
    })
  })

  it("does not reveal the scope or the checked table to the client", async () => {
    const result = await runHttp("{ orders }", {
      currentUser: user,
      hasReadPermission: () => false,
    })

    for (const internal of ["readPermission", "hive", "sales", "default"]) {
      expect(result.raw).not.toContain(internal)
    }
  })
})
