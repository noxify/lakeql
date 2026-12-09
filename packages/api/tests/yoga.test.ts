// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable import/first
import { describe, expect, it, vi } from "vitest"

// Capture the `context` factory passed to createYoga so we can invoke it.
const { mockCreateYoga, capturedOptions } = vi.hoisted(() => {
  const captured: { context?: (args: unknown) => Promise<unknown> } = {}
  return {
    capturedOptions: captured,
    mockCreateYoga: vi.fn(
      (options: { context: (args: unknown) => unknown }) => {
        captured.context = options.context as (
          args: unknown
        ) => Promise<unknown>
        return { fetch: vi.fn() }
      }
    ),
  }
})

vi.mock(import("graphql-yoga"), () => ({
  createYoga: mockCreateYoga,
}))

const { mockLoadEndpointSources } = vi.hoisted(() => ({
  mockLoadEndpointSources: vi.fn(
    async (): Promise<
      { configPath: string; dataSource: string; adapter: string }[]
    > => []
  ),
}))

vi.mock(import("../src/schema"), () => ({
  loadSchema: vi.fn(async () => ({})),
  loadEndpointSources: mockLoadEndpointSources,
}))

vi.mock(import("../src/auth"), () => ({
  tokenResolver: vi.fn(async () => null),
  hasReadPermission: vi.fn(() => true),
  hasWritePermission: vi.fn(() => true),
}))

import type { createLogger } from "@lakeql/logger"

import { createYogaServer } from "../src/yoga"

const logger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
} as unknown as ReturnType<typeof createLogger>

async function buildContext(runtime?: {
  getReadStrategy: (name: string) => unknown
  getWriteStrategy: (name: string) => unknown
}): Promise<{
  getReadStrategy?: (name: string) => unknown
  getWriteStrategy?: (name: string) => unknown
}> {
  await createYogaServer(
    logger,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { runtime } as any
  )
  const { context } = capturedOptions
  if (!context) {
    throw new Error("context factory was not captured")
  }
  return (await context({ request: new Request("http://localhost") })) as {
    getReadStrategy?: (name: string) => unknown
    getWriteStrategy?: (name: string) => unknown
  }
}

describe(createYogaServer, () => {
  it("bridges getReadStrategy and getWriteStrategy from the runtime", async () => {
    const readStrategy = { read: vi.fn() }
    const writeStrategy = { write: vi.fn() }
    const runtime = {
      getReadStrategy: vi.fn(() => readStrategy),
      getWriteStrategy: vi.fn(() => writeStrategy),
    }

    const context = await buildContext(runtime)

    expect(context.getReadStrategy?.("warehouse")).toBe(readStrategy)
    expect(runtime.getReadStrategy).toHaveBeenCalledWith("warehouse")
    expect(context.getWriteStrategy?.("warehouse")).toBe(writeStrategy)
    expect(runtime.getWriteStrategy).toHaveBeenCalledWith("warehouse")
  })

  it("provides a getReadStrategy that throws when there is no runtime", async () => {
    const context = await buildContext()

    expect(context.getReadStrategy).toBeTypeOf("function")
    expect(() => context.getReadStrategy?.("warehouse")).toThrow(
      /without a runtime/u
    )
  })

  it("provides a getWriteStrategy that throws when there is no runtime", async () => {
    const context = await buildContext()

    expect(context.getWriteStrategy).toBeTypeOf("function")
    expect(() => context.getWriteStrategy?.("warehouse")).toThrow(
      /Cannot resolve write strategy for "warehouse": the API was configured without a runtime/u
    )
  })

  it("fails at startup when an endpoint does not match its data source", async () => {
    mockLoadEndpointSources.mockResolvedValueOnce([
      {
        configPath: "/app/a/config.ts",
        dataSource: "warehouse",
        adapter: "trino",
      },
    ])
    const runtime = {
      getDataSource: vi.fn(() => ({ adapter: "fabric" })),
      getReadStrategy: vi.fn(),
      getWriteStrategy: vi.fn(),
    }

    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      createYogaServer(logger, { runtime } as any)
    ).rejects.toThrow(/adapter "trino".*uses adapter "fabric"/u)
  })

  it("skips the startup check without a runtime", async () => {
    mockLoadEndpointSources.mockClear()

    await buildContext()

    expect(mockLoadEndpointSources).not.toHaveBeenCalled()
  })

  it("passes graphqlPath to Yoga as graphqlEndpoint", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await createYogaServer(logger, { graphqlPath: "/custom-graphql" } as any)
    const [options] = mockCreateYoga.mock.calls.at(-1) as unknown as [
      { graphqlEndpoint?: string },
    ]
    expect(options.graphqlEndpoint).toBe("/custom-graphql")
  })

  it("defaults graphqlEndpoint to /graphql", async () => {
    await createYogaServer(logger, {})
    const [options] = mockCreateYoga.mock.calls.at(-1) as unknown as [
      { graphqlEndpoint?: string },
    ]
    expect(options.graphqlEndpoint).toBe("/graphql")
  })
})

describe("createYogaServer with a failing token resolver", () => {
  it("leaves the request without a user and logs the exact error", async () => {
    const warn = vi.fn()
    let metadata: Record<string, unknown> = {}
    let loggedError: unknown
    const chain = {
      withMetadata: (m: Record<string, unknown>) => {
        metadata = m
        return chain
      },
      withError: (error: unknown) => {
        loggedError = error
        return chain
      },
      warn,
    }
    const failure = new Error("JWTExpired: token expired")
    await createYogaServer(
      chain as unknown as ReturnType<typeof createLogger>,
      {
        tokenResolver: async () => {
          throw failure
        },
      } as never
    )

    const context = (await capturedOptions.context?.({
      request: new Request("http://localhost"),
    })) as { currentUser: unknown; identity: unknown }

    expect(context.currentUser).toBeNull()
    expect(context.identity).toBeNull()
    expect(warn).toHaveBeenCalledWith("Token or identity resolution failed")
    expect(loggedError).toBe(failure)
    expect(metadata).toStrictEqual({
      code: "UNAUTHENTICATED",
      category: "auth",
      reason: "token_resolution_failed",
    })
  })
})

async function run(token: Record<string, unknown>, requestIdHeader?: string) {
  const warn = vi.fn()
  let metadata: Record<string, unknown> = {}
  const chain = {
    withMetadata: (m: Record<string, unknown>) => {
      metadata = m
      return chain
    },
    warn,
  }
  mockCreateYoga.mockClear()
  await createYogaServer(
    chain as unknown as ReturnType<typeof createLogger>,
    { tokenResolver: async () => token } as never
  )
  const [options] = mockCreateYoga.mock.calls.at(-1) as unknown as [
    { plugins: { onRequest?: (args: unknown) => void }[] },
  ]
  const request = new Request("http://localhost", {
    headers: requestIdHeader ? { "x-request-id": requestIdHeader } : {},
  })
  options.plugins[0]?.onRequest?.({ request })
  const context = (await capturedOptions.context?.({ request })) as {
    identity: { isServicePrincipal: boolean }
    requestId: string
  }
  return { context, warn, metadata }
}

describe("createYogaServer with the default identity resolver", () => {
  it("warns with the idtyp value and the request id for an unknown value", async () => {
    const { context, warn, metadata } = await run({
      idtyp: "device",
      onpremsamaccountname: "u",
      secret: "do-not-log",
    })
    expect(context.identity.isServicePrincipal).toBeTruthy()
    expect(warn).toHaveBeenCalledOnce()
    expect(metadata).toStrictEqual({
      category: "auth",
      reason: "unknown_idtyp",
      idtyp: '"device"',
      requestId: context.requestId,
    })
    expect(JSON.stringify([metadata, warn.mock.calls])).not.toContain(
      "do-not-log"
    )
  })

  it("does not warn for the documented values or an absent idtyp", async () => {
    const runs = await Promise.all(
      [{ idtyp: "user" }, { idtyp: "app" }, {}].map((token) => run(token))
    )
    for (const { warn } of runs) {
      expect(warn).not.toHaveBeenCalled()
    }
  })
})
