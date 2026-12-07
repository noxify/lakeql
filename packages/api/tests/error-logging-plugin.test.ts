import {
  DataSourceValidationError,
  QueryExecutionError,
  TimeoutError,
} from "@lakeql/datasource"
import { GraphQLError } from "graphql"
import { describe, expect, it, vi } from "vitest"

import { AuthorizationError } from "../src/authorization-error"
import { BadUserInputError } from "../src/bad-user-input-error"
import { DataSourceGraphQLError } from "../src/data-source-graphql-error"
import { createErrorLoggingPlugin } from "../src/error-logging-plugin"

/** A logger stub capturing the level used and the final message. */
function fakeLogger() {
  const calls: { level: string; message: string }[] = []
  const chain = {
    withMetadata: () => chain,
    withError: () => chain,
    error: (message: string) => calls.push({ level: "error", message }),
    warn: (message: string) => calls.push({ level: "warn", message }),
  }
  // The plugin only uses withMetadata/withError/error/warn.
  return { logger: chain as never, calls }
}

/** Invoke the plugin's onExecuteDone with a result carrying the given errors. */
function runWithErrors(
  plugin: ReturnType<typeof createErrorLoggingPlugin>,
  errors: GraphQLError[],
  contextValue: Record<string, unknown> = {},
  operationName?: string
): void {
  // onExecute returns the { onExecuteDone } hook object.
  const hooks = (plugin.onExecute as (args: unknown) => unknown)({
    args: { contextValue, operationName },
  }) as {
    onExecuteDone: (payload: { result: { errors: GraphQLError[] } }) => void
  }
  hooks.onExecuteDone({ result: { errors } })
}

describe(createErrorLoggingPlugin, () => {
  it("logs infrastructure failures (timeout) at error level", () => {
    const { logger, calls } = fakeLogger()
    const plugin = createErrorLoggingPlugin(logger)
    const err = new GraphQLError("Trino request timed out", {
      cause: new TimeoutError("Trino request timed out", "trino", "ds"),
    })

    runWithErrors(plugin, [err])

    expect(calls).toStrictEqual([
      { level: "error", message: "Trino request timed out" },
    ])
  })

  it("logs expected client failures (query) at warn level", () => {
    const { logger, calls } = fakeLogger()
    const plugin = createErrorLoggingPlugin(logger)
    const err = new GraphQLError("Access denied", {
      cause: new QueryExecutionError("Access denied", "trino", "ds"),
    })

    runWithErrors(plugin, [err])

    expect(calls).toStrictEqual([{ level: "warn", message: "Access denied" }])
  })

  it("logs a non-DataSourceError at error level (unexpected)", () => {
    const { logger, calls } = fakeLogger()
    const plugin = createErrorLoggingPlugin(logger)

    runWithErrors(plugin, [new GraphQLError("boom")])

    expect(calls).toStrictEqual([{ level: "error", message: "boom" }])
  })

  it("invokes the onError hook with the error and its data-source error", () => {
    const { logger } = fakeLogger()
    const onError = vi.fn<(context: unknown) => void>()
    const plugin = createErrorLoggingPlugin(logger, onError)
    const dsError = new TimeoutError("timed out", "trino", "ds")
    const err = new GraphQLError("timed out", { cause: dsError })

    runWithErrors(plugin, [err])

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ error: err, dataSourceError: dsError })
    )
  })

  it("passes the request's operationName to the onError hook", () => {
    const { logger } = fakeLogger()
    const onError = vi.fn<(context: unknown) => void>()
    const plugin = createErrorLoggingPlugin(logger, onError)
    runWithErrors(plugin, [new GraphQLError("boom")], {}, "MyOp")
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ operationName: "MyOp" })
    )
  })

  it("swallows a synchronous throw from the onError hook", () => {
    const { logger } = fakeLogger()
    const onError = vi.fn<(context: unknown) => void>(() => {
      throw new Error("telemetry down")
    })
    const plugin = createErrorLoggingPlugin(logger, onError)
    expect(() =>
      runWithErrors(plugin, [new GraphQLError("boom")])
    ).not.toThrow()
    expect(onError).toHaveBeenCalledOnce()
  })

  it("swallows a rejected promise from the onError hook", () => {
    const { logger } = fakeLogger()
    const onError = vi.fn<(context: unknown) => Promise<void>>(() =>
      Promise.reject(new Error("telemetry down"))
    )
    const plugin = createErrorLoggingPlugin(logger, onError)
    expect(() =>
      runWithErrors(plugin, [new GraphQLError("boom")])
    ).not.toThrow()
  })

  it("does nothing when there are no errors", () => {
    const { logger, calls } = fakeLogger()
    const plugin = createErrorLoggingPlugin(logger)

    runWithErrors(plugin, [])

    expect(calls).toStrictEqual([])
  })
})

/** A logger stub that also records the metadata of each entry. */
function recordingLogger() {
  const calls: {
    level: string
    message: string
    metadata: Record<string, unknown>
  }[] = []
  let metadata: Record<string, unknown> = {}
  const chain = {
    withMetadata: (m: Record<string, unknown>) => {
      metadata = m
      return chain
    },
    withError: () => chain,
    error: (message: string) =>
      calls.push({ level: "error", message, metadata }),
    warn: (message: string) => calls.push({ level: "warn", message, metadata }),
  }
  return { logger: chain as never, calls }
}

describe("createErrorLoggingPlugin with an AuthorizationError", () => {
  const target = {
    dataSource: "warehouse",
    catalog: "hive",
    schema: "sales",
    tableName: "orders",
  }

  it("logs a denied permission at warn level with the scope and the table", () => {
    const { logger, calls } = recordingLogger()
    const plugin = createErrorLoggingPlugin(logger)
    // GraphQL wraps the thrown error and adds the path.
    const authError = new AuthorizationError("forbidden", {
      scope: "readPermission",
      target,
    })
    const err = new GraphQLError(authError.message, {
      cause: authError,
      path: ["salesOrders"],
    })

    runWithErrors(plugin, [err])

    expect(calls).toStrictEqual([
      {
        level: "warn",
        message: "Permission denied",
        metadata: {
          code: "PERMISSION_DENIED",
          path: "salesOrders",
          category: "auth",
          reason: "forbidden",
          scope: "readPermission",
          ...target,
        },
      },
    ])
  })

  it("logs a missing user at warn level without empty keys", () => {
    const { logger, calls } = recordingLogger()
    const plugin = createErrorLoggingPlugin(logger)

    runWithErrors(plugin, [
      new AuthorizationError("unauthenticated", { scope: "authorized" }),
    ])

    expect(calls).toStrictEqual([
      {
        level: "warn",
        message: "Not authenticated",
        metadata: {
          code: "UNAUTHENTICATED",
          category: "auth",
          reason: "unauthenticated",
          scope: "authorized",
        },
      },
    ])
  })

  it("passes the AuthorizationError to the onError hook", () => {
    const { logger } = recordingLogger()
    const onError = vi.fn<(context: unknown) => void>()
    const plugin = createErrorLoggingPlugin(logger, onError)
    const authError = new AuthorizationError("forbidden", { target })
    const err = new GraphQLError(authError.message, {
      cause: authError,
    })

    runWithErrors(plugin, [err])

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ error: err, authorizationError: authError })
    )
  })

  it("leaves out empty keys for a data-source error", () => {
    const { logger, calls } = recordingLogger()
    const plugin = createErrorLoggingPlugin(logger)

    runWithErrors(plugin, [new GraphQLError("boom")])

    expect(calls[0]?.metadata).toStrictEqual({ code: "UNKNOWN" })
  })
})

describe("createErrorLoggingPlugin with request ids", () => {
  const ids = { requestId: "req-1", clientRequestId: "client-1" }

  it("adds both request ids to the log metadata", () => {
    const { logger, calls } = recordingLogger()
    const plugin = createErrorLoggingPlugin(logger)

    runWithErrors(plugin, [new GraphQLError("boom")], ids)

    expect(calls[0]?.metadata).toStrictEqual({ code: "UNKNOWN", ...ids })
  })

  it("passes both request ids to the onError hook", () => {
    const { logger } = recordingLogger()
    const onError = vi.fn<(context: unknown) => void>()
    const plugin = createErrorLoggingPlugin(logger, onError)

    runWithErrors(plugin, [new GraphQLError("boom")], ids)

    expect(onError).toHaveBeenCalledWith(expect.objectContaining(ids))
  })

  it("leaves out a missing client request id", () => {
    const { logger, calls } = recordingLogger()
    const plugin = createErrorLoggingPlugin(logger)

    runWithErrors(plugin, [new GraphQLError("boom")], { requestId: "req-1" })

    expect(calls[0]?.metadata).toStrictEqual({
      code: "UNKNOWN",
      requestId: "req-1",
    })
  })
})

describe("createErrorLoggingPlugin with a DataSourceGraphQLError", () => {
  it("logs the engine message, the category and the data source", () => {
    const { logger, calls } = recordingLogger()
    const plugin = createErrorLoggingPlugin(logger)
    const dsError = new QueryExecutionError(
      "Table 'hive.sales.orders' does not exist",
      "trino",
      "warehouse"
    )
    const clientError = new DataSourceGraphQLError(dsError)
    // GraphQL wraps the thrown error and adds the path.
    const err = new GraphQLError(clientError.message, {
      cause: clientError,
      path: ["salesOrders"],
      extensions: clientError.extensions,
    })

    runWithErrors(plugin, [err])

    expect(calls).toStrictEqual([
      {
        level: "warn",
        message: "Table 'hive.sales.orders' does not exist",
        metadata: {
          code: "QUERY_ERROR",
          path: "salesOrders",
          category: "query",
          dataSource: "warehouse",
          adapter: "trino",
        },
      },
    ])
  })

  it("passes the DataSourceError to the onError hook", () => {
    const { logger } = recordingLogger()
    const onError = vi.fn<(context: unknown) => void>()
    const plugin = createErrorLoggingPlugin(logger, onError)
    const dsError = new TimeoutError("timed out", "trino", "warehouse")

    runWithErrors(plugin, [new DataSourceGraphQLError(dsError)])

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ dataSourceError: dsError })
    )
  })
})

describe("createErrorLoggingPlugin with a BadUserInputError", () => {
  it("logs invalid input at warn level with the field", () => {
    const { logger, calls } = recordingLogger()
    const plugin = createErrorLoggingPlugin(logger)
    const inputError = new BadUserInputError("Invalid page value: 0.", {
      field: "page",
      validationError: new DataSourceValidationError("Invalid page value: 0.", {
        field: "page",
      }),
    })
    const err = new GraphQLError(inputError.message, {
      cause: inputError,
      path: ["salesOrders"],
      extensions: inputError.extensions,
    })

    runWithErrors(plugin, [err])

    expect(calls).toStrictEqual([
      {
        level: "warn",
        message: "Invalid page value: 0.",
        metadata: {
          code: "BAD_USER_INPUT",
          path: "salesOrders",
          category: "validation",
          field: "page",
        },
      },
    ])
  })
})

describe("createErrorLoggingPlugin with an AuthorizationError detail", () => {
  it("logs the detail instead of the AuthorizationError", () => {
    let logged: unknown
    const chain = {
      withMetadata: () => chain,
      withError: (error: unknown) => {
        logged = error
        return chain
      },
      error: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    }
    const plugin = createErrorLoggingPlugin(chain as never)
    const detail = new Error(
      "AADSTS500133: Assertion is not within its valid time range."
    )

    runWithErrors(plugin, [
      new AuthorizationError("unauthenticated", {
        scope: "impersonation",
        detail,
      }),
    ])

    expect(logged).toBe(detail)
  })
})
