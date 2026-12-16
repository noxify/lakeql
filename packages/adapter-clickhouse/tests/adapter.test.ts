// oxlint-disable vitest/prefer-called-with, promise/avoid-new, unicorn/consistent-function-scoping, eslint/no-unreachable-loop
import {
  AuthenticationError,
  CancellationError,
  DataSourceValidationError,
  NetworkError,
  QueryExecutionError,
  TimeoutError,
  UnsupportedOperationError,
} from "@lakeql/datasource"
import { describe, expect, it, vi } from "vitest"

import {
  CLICKHOUSE_CAPABILITIES,
  ClickHouseDataSource,
  clickhouseAdapterDefinition,
  clickhouseAdapterFactory,
} from "../src/adapter"
import { validateClickHouseConfig } from "../src/config"
import { ADAPTER_NAME } from "../src/constants"
import { MAX_QUERY_PARAMETERS } from "../src/query-params"
import { asClient, createFakeClient, fakeResultSet } from "./fake-client"
import type { FakeClient } from "./fake-client"

const DS = "analytics-ds"
const MARKER = "marker-value-5521"

function build(client: FakeClient = createFakeClient()) {
  return { client, ds: new ClickHouseDataSource(asClient(client), DS) }
}

function serverError(code: string, type: string): Error {
  return Object.assign(new Error(`${MARKER} server text`), { code, type })
}

describe("ClickHouseDataSource identity", () => {
  it("declares the supported capabilities", () => {
    const { ds } = build()
    expect(ds.adapter).toBe(ADAPTER_NAME)
    expect(ds.capabilities).toBe(CLICKHOUSE_CAPABILITIES)
    expect(ds.capabilities.write).toStrictEqual({
      supported: true,
      modes: ["append", "full_load", "full_load_append"],
    })
    expect(ds.capabilities.ddl).toStrictEqual({
      createTable: true,
      dropTable: true,
    })
  })
})

describe("ClickHouseDataSource query", () => {
  it("sends sql, named parameters, format and abort signal", async () => {
    const { client, ds } = build(createFakeClient([{ order_id: 1 }]))
    const controller = new AbortController()
    const rows = await ds.query({
      sql: "SELECT {p1:Int64}",
      parameters: [5, "open"],
      signal: controller.signal,
    })
    expect(rows).toStrictEqual([{ order_id: 1 }])
    expect(client.query).toHaveBeenCalledExactlyOnceWith({
      query: "SELECT {p1:Int64}",
      query_params: { p1: 5, p2: "open" },
      format: "JSONEachRow",
      abort_signal: controller.signal,
    })
  })

  it("closes the result set after reading", async () => {
    const resultSet = fakeResultSet([{ a: 1 }])
    const client = createFakeClient()
    client.query.mockResolvedValue(resultSet)
    const { ds } = build(client)
    await ds.query({ sql: "SELECT 1" })
    expect(resultSet.close).toHaveBeenCalledOnce()
  })

  it("rejects requestAuth without calling the client", async () => {
    const { client, ds } = build()
    await expect(
      ds.query({
        sql: "SELECT 1",
        requestAuth: { type: "bearer", token: "t" } as never,
      })
    ).rejects.toThrow(UnsupportedOperationError)
    await expect(
      ds.stream({
        sql: "SELECT 1",
        requestAuth: { type: "bearer", token: "t" } as never,
      })
    ).rejects.toThrow(UnsupportedOperationError)
    expect(client.query).not.toHaveBeenCalled()
  })

  it("handles parallel first calls", async () => {
    const { client, ds } = build(createFakeClient([{ a: 1 }]))
    const results = await Promise.all([
      ds.query({ sql: "SELECT 1" }),
      ds.query({ sql: "SELECT 2" }),
      ds.query({ sql: "SELECT 3" }),
    ])
    expect(results).toHaveLength(3)
    expect(client.query).toHaveBeenCalledTimes(3)
  })

  it("does not wrap a TypeError for a null parameter", async () => {
    const { client, ds } = build()
    const error = await ds
      .query({ sql: "SELECT 1", parameters: [null] })
      .catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(TypeError)
    expect(client.query).not.toHaveBeenCalled()
  })

  it("does not wrap the parameter-count validation error", async () => {
    const { client, ds } = build()
    const parameters = Array.from(
      { length: MAX_QUERY_PARAMETERS + 1 },
      (_, index) => index
    )
    await expect(ds.query({ sql: "SELECT 1", parameters })).rejects.toThrow(
      DataSourceValidationError
    )
    expect(client.query).not.toHaveBeenCalled()
  })
})

describe("ClickHouseDataSource cancellation", () => {
  it("rejects a pre-aborted signal without a client call", async () => {
    const { client, ds } = build()
    const controller = new AbortController()
    controller.abort()
    await expect(
      ds.query({ sql: "SELECT 1", signal: controller.signal })
    ).rejects.toThrow(CancellationError)
    await expect(
      ds.stream({ sql: "SELECT 1", signal: controller.signal })
    ).rejects.toThrow(CancellationError)
    expect(client.query).not.toHaveBeenCalled()
  })

  it("cancels while the query is pending and closes the late result set", async () => {
    const resultSet = fakeResultSet()
    let resolveQuery: (value: unknown) => void = () => {}
    const client = createFakeClient()
    client.query.mockReturnValue(
      new Promise((resolve) => {
        resolveQuery = resolve
      })
    )
    const { ds } = build(client)
    const controller = new AbortController()
    const pending = ds.query({ sql: "SELECT 1", signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toThrow(CancellationError)
    expect(resultSet.close).not.toHaveBeenCalled()
    resolveQuery(resultSet)
    await vi.waitFor(() => {
      expect(resultSet.close).toHaveBeenCalledOnce()
    })
  })

  it("cancels while the body is being read and closes the response", async () => {
    const resultSet = fakeResultSet()
    resultSet.json.mockReturnValue(new Promise(() => {}))
    const client = createFakeClient()
    client.query.mockResolvedValue(resultSet)
    const { ds } = build(client)
    const controller = new AbortController()
    const pending = ds.query({ sql: "SELECT 1", signal: controller.signal })
    await vi.waitFor(() => {
      expect(resultSet.json).toHaveBeenCalledOnce()
    })
    controller.abort()
    await expect(pending).rejects.toThrow(CancellationError)
    expect(resultSet.close).toHaveBeenCalled()
  })
})

describe("ClickHouseDataSource error classification", () => {
  it.each([
    ["client timeout", new Error("Timeout error."), TimeoutError],
    [
      "server timeout code",
      serverError("159", "TIMEOUT_EXCEEDED"),
      TimeoutError,
    ],
    [
      "authentication code",
      serverError("516", "AUTHENTICATION_FAILED"),
      AuthenticationError,
    ],
    [
      "connection refused",
      Object.assign(new Error("connect"), { code: "ECONNREFUSED" }),
      NetworkError,
    ],
    [
      "other server code",
      serverError("60", "UNKNOWN_TABLE"),
      QueryExecutionError,
    ],
  ])("classifies %s", async (_name, failure, expected) => {
    const client = createFakeClient()
    client.query.mockRejectedValue(failure)
    const { ds } = build(client)
    const error = await ds
      .query({ sql: "SELECT 1" })
      .catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(expected)
    expect((error as Error).cause).toBe(failure)
  })

  it("classifies a failure while reading the body", async () => {
    const resultSet = fakeResultSet()
    resultSet.json.mockRejectedValue(serverError("159", "TIMEOUT_EXCEEDED"))
    const client = createFakeClient()
    client.query.mockResolvedValue(resultSet)
    const { ds } = build(client)
    await expect(ds.query({ sql: "SELECT 1" })).rejects.toThrow(TimeoutError)
    expect(resultSet.close).toHaveBeenCalled()
  })
})

describe("ClickHouseDataSource stream", () => {
  it("yields every row", async () => {
    const { client, ds } = build(createFakeClient([{ a: 1 }, { a: 2 }]))
    const rows: unknown[] = []
    for await (const row of await ds.stream({
      sql: "SELECT {p1:Int64}",
      parameters: [1],
    })) {
      rows.push(row)
    }
    expect(rows).toStrictEqual([{ a: 1 }, { a: 2 }])
    expect(client.query).toHaveBeenCalledWith(
      expect.objectContaining({
        format: "JSONEachRow",
        query_params: { p1: 1 },
      })
    )
  })

  it("closes the result set when the consumer breaks", async () => {
    const resultSet = fakeResultSet([{ a: 1 }, { a: 2 }])
    const client = createFakeClient()
    client.query.mockResolvedValue(resultSet)
    const { ds } = build(client)
    for await (const row of await ds.stream({ sql: "SELECT 1" })) {
      expect(row).toBeDefined()
      break
    }
    expect(resultSet.close).toHaveBeenCalled()
  })

  it("classifies an error and closes the result set", async () => {
    const resultSet = fakeResultSet()
    resultSet.stream.mockImplementation(async function* failing() {
      yield [{ json: () => ({ a: 1 }) }]
      throw serverError("159", "TIMEOUT_EXCEEDED")
    })
    const client = createFakeClient()
    client.query.mockResolvedValue(resultSet)
    const { ds } = build(client)
    const generator = await ds.stream({ sql: "SELECT 1" })
    await generator.next()
    await expect(generator.next()).rejects.toThrow(TimeoutError)
    expect(resultSet.close).toHaveBeenCalled()
  })

  it("ends with a classified error when the data source closes mid-stream", async () => {
    const resultSet = fakeResultSet()
    resultSet.stream.mockImplementation(async function* chunks() {
      yield [{ json: () => ({ a: 1 }) }]
      yield [{ json: () => ({ a: 2 }) }]
    })
    const client = createFakeClient()
    client.query.mockResolvedValue(resultSet)
    const { ds } = build(client)
    const generator = await ds.stream({ sql: "SELECT 1" })
    await generator.next()
    await ds.close()
    const error = await generator.next().catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(QueryExecutionError)
    expect((error as Error).message).toBe("DataSource is closed")
    expect(resultSet.close).toHaveBeenCalled()
  })

  it("observes an abort between stream() and the first next()", async () => {
    const resultSet = fakeResultSet([{ a: 1 }])
    const client = createFakeClient()
    client.query.mockResolvedValue(resultSet)
    const { ds } = build(client)
    const controller = new AbortController()
    const generator = await ds.stream({
      sql: "SELECT 1",
      signal: controller.signal,
    })
    controller.abort()

    expect(resultSet.close).toHaveBeenCalled()
    await expect(generator.next()).rejects.toThrow(CancellationError)
  })

  it("releases the response when an unstarted generator is returned", async () => {
    const resultSet = fakeResultSet([{ a: 1 }])
    const client = createFakeClient()
    client.query.mockResolvedValue(resultSet)
    const { ds } = build(client)
    const generator = await ds.stream({ sql: "SELECT 1" })
    await generator.return(undefined)

    expect(resultSet.close).toHaveBeenCalled()
  })
})

describe("ClickHouse adapter factory", () => {
  const config = {
    host: "http://localhost",
    port: 8123,
    auth: { type: "basic", username: "default", password: MARKER },
  }

  it("creates a data source without network access", async () => {
    const ds = clickhouseAdapterFactory.createDataSource(config, DS)
    expect(ds).toBeInstanceOf(ClickHouseDataSource)
    await ds.close()
  })

  it("rejects an invalid configuration without echoing the password", () => {
    let message = ""
    try {
      clickhouseAdapterFactory.createDataSource({ ...config, port: 0 }, DS)
    } catch (error) {
      ;({ message } = error as Error)
    }
    expect(message).not.toBe("")
    expect(message).not.toContain(MARKER)
  })

  it("builds a write strategy for its own data source", () => {
    const { ds } = build()
    const strategy = clickhouseAdapterFactory.createWriteStrategy({
      dataSource: ds,
      dataSourceName: DS,
      writeConfig: null,
    })
    expect(strategy.write).toBeTypeOf("function")
  })

  it("rejects an invalid write configuration", () => {
    const { ds } = build()
    expect(() =>
      clickhouseAdapterFactory.createWriteStrategy({
        dataSource: ds,
        dataSourceName: DS,
        writeConfig: { strategy: "storage" },
      })
    ).toThrow("not supported")
  })

  it("rejects a data source of another adapter", () => {
    expect(() =>
      clickhouseAdapterFactory.createWriteStrategy({
        dataSource: {} as never,
        dataSourceName: DS,
        writeConfig: {},
      })
    ).toThrow("requires the data source created by the ClickHouse adapter")
  })

  it("exposes the definition with the factory and validators", () => {
    expect(clickhouseAdapterDefinition.codegenDefaults).toStrictEqual({
      mapFormat: "object",
    })
    expect(clickhouseAdapterDefinition.adapterName).toBe(ADAPTER_NAME)
    expect(clickhouseAdapterDefinition.factory).toBe(clickhouseAdapterFactory)
    expect(clickhouseAdapterDefinition.validateDataSourceConfig).toBe(
      validateClickHouseConfig
    )
  })
})
