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
