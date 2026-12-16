// oxlint-disable vitest/prefer-called-with, vitest/max-expects, vitest/require-top-level-describe, vitest/require-mock-type-parameters, vitest/prefer-called-once, vitest/prefer-to-be-falsy, vitest/prefer-mock-return-shorthand, unicorn/catch-error-name, unicorn/no-useless-undefined, unicorn/no-object-as-default-parameter
import {
  AuthenticationError,
  DataSourceError,
  DataSourceValidationError,
  QueryExecutionError,
} from "@lakeql/datasource"
import type { DataSourceWriteConfig } from "@lakeql/datasource"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ClickHouseDataSource } from "../src/adapter"
import type { ClickHouseWriteConfig } from "../src/config"
import { createClickHouseInsertWriteStrategy } from "../src/insert-write-strategy"
import { asClient, fakeResultSet } from "./fake-client"
import type { FakeClient } from "./fake-client"

const DS = "analytics-ds"
const SCHEMA = {
  properties: {
    order_id: { type: "integer" },
    status: { type: "string" },
    created_at: { type: "string", format: "date-time" },
  },
}
const NOW = 1_700_000_000_000
const PENDING = `"demo"."orders__pending_${NOW}"`
const TARGET = '"demo"."orders"'

interface ColumnRow {
  name: string
  type: string
  default_kind?: string
}

const ORDER_COLUMNS: ColumnRow[] = [
  { name: "order_id", type: "Int64" },
  { name: "status", type: "Nullable(String)" },
  { name: "created_at", type: "Nullable(DateTime64(3, 'UTC'))" },
]

/**
 * Fake client with a table catalog for the metadata query and a log of every
 * statement that changes something, in order.
 */
function build(
  tables: Record<string, ColumnRow[]> = { "demo.orders": ORDER_COLUMNS },
  fail: (log: string) => unknown = () => undefined
) {
  const log: string[] = []
  const client: FakeClient = {
    query: vi.fn(async (params: { query_params?: Record<string, string> }) => {
      const { db, t } = params.query_params ?? {}
      return fakeResultSet((tables[`${db}.${t}`] ?? []) as never)
    }),
    command: vi.fn(async ({ query }: { query: string }) => {
      log.push(query)
      const error = fail(query)
      if (error !== undefined) {
        throw error
      }
      return { query_id: "q" }
    }),
    insert: vi.fn(async ({ table }: { table: string }) => {
      log.push(`INSERT ${table}`)
      const error = fail(`INSERT ${table}`)
      if (error !== undefined) {
        throw error
      }
      return { executed: true, query_id: "q" }
    }),
    close: vi.fn().mockResolvedValue(null),
  }
  const ds = new ClickHouseDataSource(asClient(client), DS)
  const strategyFor = (config: ClickHouseWriteConfig = {}) =>
    createClickHouseInsertWriteStrategy({
      dataSource: ds,
      dataSourceName: DS,
      config,
    })
  return { client, ds, log, strategyFor }
}

function input(
  config: Partial<DataSourceWriteConfig> = {},
  records: Record<string, unknown>[] = [
    { order_id: 1, status: "open", created_at: "2026-07-01T10:00:00Z" },
  ],
  schema: unknown = SCHEMA
) {
  return {
    records,
    schema,
    config: {
      table: { catalog: "clickhouse", schema: "demo", tableName: "orders" },
      ...config,
    },
  }
}

function serverError(code: string, type: string): Error {
  return Object.assign(new Error("server text"), { code, type })
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("append", () => {
  it("inserts JSONEachRow into the quoted table under strict settings", async () => {
    const { client, strategyFor } = build()
    await strategyFor().write(input())
    expect(client.insert).toHaveBeenCalledTimes(1)
    expect(client.insert).toHaveBeenCalledWith({
      table: TARGET,
      values: [
        { order_id: "1", status: "open", created_at: "2026-07-01T10:00:00Z" },
      ],
      format: "JSONEachRow",
      clickhouse_settings: {
        input_format_skip_unknown_fields: 0,
        input_format_null_as_default: 0,
        date_time_input_format: "best_effort",
        async_insert: 1,
        wait_for_async_insert: 1,
      },
    })
  })

  it("sends synchronous inserts when asyncInsert is false", async () => {
    const { client, strategyFor } = build()
    await strategyFor({ asyncInsert: false }).write(input())
    const settings = client.insert.mock.calls[0]?.[0].clickhouse_settings
    expect(settings.async_insert).toBe(0)
    expect(settings).not.toHaveProperty("wait_for_async_insert")
    expect(settings.input_format_skip_unknown_fields).toBe(0)
  })

  it("never puts a value into a statement", async () => {
    const { client, log, strategyFor } = build()
    await strategyFor().write(
      input({}, [{ order_id: 1, status: "marker-value-1", created_at: null }])
    )
    expect(client.command).not.toHaveBeenCalled()
    expect(log.join("\n")).not.toContain("marker-value-1")
  })

  it("splits the rows into batches", async () => {
    const { client, strategyFor } = build()
    const records = Array.from({ length: 5 }, (_, index) => ({
      order_id: index,
      status: "open",
      created_at: null,
    }))
    await strategyFor({ batchSize: 2 }).write(input({}, records))
    expect(
      client.insert.mock.calls.map(([call]) => call.values.length)
    ).toStrictEqual([2, 2, 1])
  })

  it("stops at the first failed batch", async () => {
    let calls = 0
    const { client, strategyFor } = build(undefined, (log) =>
      log.startsWith("INSERT") && (calls += 1) === 2
        ? serverError("27", "CANNOT_PARSE_INPUT")
        : undefined
    )
    const records = Array.from({ length: 5 }, (_, index) => ({
      order_id: index,
      status: null,
      created_at: null,
    }))
    const error = await strategyFor({ batchSize: 2 })
      .write(input({}, records))
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(QueryExecutionError)
    expect((error as Error).message).toContain("CANNOT_PARSE_INPUT")
    expect(client.insert).toHaveBeenCalledTimes(2)
  })

  it("checks every record against the table types before sending anything", async () => {
    const { client, log, strategyFor } = build({
      "demo.orders": [
        { name: "order_id", type: "Int8" },
        { name: "status", type: "Nullable(String)" },
        { name: "created_at", type: "Nullable(DateTime64(3, 'UTC'))" },
      ],
    })
    const records = [
      { order_id: 1, status: "a", created_at: null },
      { order_id: 3000, status: "b", created_at: null },
    ]
    await expect(strategyFor().write(input({}, records))).rejects.toThrow(
      /Row 2, column "order_id": is out of range for Int8/u
    )
    expect(log).toStrictEqual([])
    expect(client.insert).not.toHaveBeenCalled()
  })

  it("rejects a Date column filled with an epoch number", async () => {
    const { log, strategyFor } = build()
    await expect(
      strategyFor().write(
        input({}, [{ order_id: 1, status: "a", created_at: 1_751_364_000_000 }])
      )
    ).rejects.toBeInstanceOf(DataSourceValidationError)
    expect(log).toStrictEqual([])
  })

  it("rejects a field that is not in the schema", async () => {
    const { log, strategyFor } = build()
    await expect(
      strategyFor().write(input({}, [{ order_id: 1, extra: 1 }]))
    ).rejects.toThrow("not columns: extra")
    expect(log).toStrictEqual([])
  })

  it("fills a missing Nullable column with null and rejects a missing plain one", async () => {
    const { client, strategyFor } = build()
    await strategyFor().write(input({}, [{ order_id: 1 }]))
    expect(client.insert.mock.calls[0]?.[0].values).toStrictEqual([
      { order_id: "1", status: null, created_at: null },
    ])
    await expect(
      strategyFor().write(input({}, [{ status: "a" }]))
    ).rejects.toThrow('column "order_id"')
  })

  it("returns without a request for empty input", async () => {
    const { client, log, strategyFor } = build()
    await strategyFor().write(input({}, []))
    expect(log).toStrictEqual([])
    expect(client.query).not.toHaveBeenCalled()
  })

  it("requires a schema with a property", async () => {
    const { strategyFor } = build()
    await expect(
      strategyFor().write(input({}, [{ a: 1 }], { properties: {} }))
    ).rejects.toThrow("at least one property")
  })

  it("quotes the target name", async () => {
    const { client, strategyFor } = build({
      'we"ird.or\\ders': ORDER_COLUMNS,
    })
    await strategyFor().write(
      input({
        table: {
          catalog: "clickhouse",
          schema: 'we"ird',
          tableName: "or\\ders",
        },
      })
    )
    expect(client.insert.mock.calls[0]?.[0].table).toBe(
      '"we""ird"."or\\\\ders"'
    )
  })

  it("classifies a server failure", async () => {
    const { strategyFor } = build(undefined, (log) =>
      log.startsWith("INSERT") ? serverError("497", "ACCESS_DENIED") : undefined
    )
    await expect(strategyFor().write(input())).rejects.toBeInstanceOf(
      AuthenticationError
    )
  })

  it("fails after the data source is closed", async () => {
    const { ds, strategyFor } = build()
    await ds.close()
    await expect(strategyFor().write(input())).rejects.toThrow(
      "DataSource is closed"
    )
  })
})

describe("append and the columns of the table", () => {
  it("rejects a column that the table does not have", async () => {
    const { log, strategyFor } = build({
      "demo.orders": [{ name: "order_id", type: "Int64" }],
    })
    await expect(strategyFor().write(input())).rejects.toThrow(
      /columns not in the table: status, created_at/u
    )
    expect(log).toStrictEqual([])
  })

  it("rejects a table column the write leaves out unless it is Nullable or has a default", async () => {
    const { log, strategyFor } = build({
      "demo.orders": [
        ...ORDER_COLUMNS,
        { name: "region", type: "String" },
        { name: "note", type: "Nullable(String)" },
        { name: "score", type: "Int32", default_kind: "DEFAULT" },
        { name: "slug", type: "String", default_kind: "MATERIALIZED" },
      ],
    })
    await expect(strategyFor().write(input())).rejects.toThrow(
      /table columns not in the write: region\)/u
    )
    expect(log).toStrictEqual([])
  })

  it("fails for a missing table without autoCreateTable", async () => {
    const { log, strategyFor } = build({})
    await expect(strategyFor().write(input())).rejects.toThrow(
      "autoCreateTable"
    )
    expect(log).toStrictEqual([])
  })
})

describe("autoCreateTable", () => {
  it("creates the table with Nullable columns and ORDER BY tuple()", async () => {
    const { client, log, strategyFor } = build({})
    await strategyFor({ autoCreateTable: true }).write(input())
    expect(log).toStrictEqual([
      `CREATE TABLE IF NOT EXISTS ${TARGET} ("order_id" Nullable(Int64), "status" Nullable(String), "created_at" Nullable(DateTime64(3, 'UTC'))) ENGINE = MergeTree ORDER BY tuple()`,
      `INSERT ${TARGET}`,
    ])
    expect(client.insert.mock.calls[0]?.[0].values[0].order_id).toBe("1")
  })

  it("keeps the orderBy columns out of Nullable", async () => {
    const { log, strategyFor } = build({})
    await strategyFor({
      autoCreateTable: true,
      orderBy: ["order_id", "created_at"],
    }).write(input())
    expect(log[0]).toBe(
      `CREATE TABLE IF NOT EXISTS ${TARGET} ("order_id" Int64, "status" Nullable(String), "created_at" DateTime64(3, 'UTC')) ENGINE = MergeTree ORDER BY ("order_id", "created_at")`
    )
  })

  it("rejects a null in an orderBy column and an unknown orderBy column", async () => {
    const { log, strategyFor } = build({})
    await expect(
      strategyFor({ autoCreateTable: true, orderBy: ["order_id"] }).write(
        input({}, [{ order_id: null, status: "a", created_at: null }])
      )
    ).rejects.toThrow("not Nullable")
    await expect(
      strategyFor({ autoCreateTable: true, orderBy: ["nope"] }).write(input())
    ).rejects.toThrow("nope")
    expect(log).toStrictEqual([])
  })

  it("renders arrays and tuples without Nullable around them", async () => {
    const { log, strategyFor } = build({})
    await strategyFor({ autoCreateTable: true }).write(
      input({}, [{ tags: ["a"], address: { city: "x", zip: 1 } }], {
        properties: {
          tags: { type: "array", items: { type: "string" } },
          address: {
            type: "object",
            properties: { city: { type: "string" }, zip: { type: "integer" } },
          },
        },
      })
    )
    expect(log[0]).toContain(
      '("tags" Array(Nullable(String)), "address" Tuple("city" Nullable(String), "zip" Nullable(Int64)))'
    )
  })

  it("does not create a table that exists", async () => {
    const { log, strategyFor } = build()
    await strategyFor({ autoCreateTable: true }).write(input())
    expect(log).toStrictEqual([`INSERT ${TARGET}`])
  })
})

describe("full_load", () => {
  const full = { loadStrategy: "full_load" as const }

  it("loads a pending table, swaps it in and drops the old data", async () => {
    const { log, strategyFor } = build()
    await strategyFor().write(input(full))
    expect(log).toStrictEqual([
      `CREATE TABLE ${PENDING} AS ${TARGET}`,
      `INSERT ${PENDING}`,
      `EXCHANGE TABLES ${TARGET} AND ${PENDING}`,
      `DROP TABLE ${PENDING} SYNC`,
    ])
  })

  it("checks the values against the types of the existing table", async () => {
    const { log, strategyFor } = build({
      "demo.orders": [
        { name: "order_id", type: "Int8" },
        { name: "status", type: "Nullable(String)" },
        { name: "created_at", type: "Nullable(DateTime64(3, 'UTC'))" },
      ],
    })
    await expect(
      strategyFor().write(
        input(full, [{ order_id: 500, status: "a", created_at: null }])
      )
    ).rejects.toThrow("out of range")
    expect(log).toStrictEqual([])
  })

  it("leaves the target unchanged and drops the pending table when the load fails", async () => {
    const { log, strategyFor } = build(undefined, (statement) =>
      statement.startsWith("INSERT")
        ? serverError("27", "CANNOT_PARSE_INPUT")
        : undefined
    )
    const error = await strategyFor()
      .write(input(full))
      .catch((caught: unknown) => caught)
    expect(log).toStrictEqual([
      `CREATE TABLE ${PENDING} AS ${TARGET}`,
      `INSERT ${PENDING}`,
      `DROP TABLE IF EXISTS ${PENDING} SYNC`,
    ])
    expect(error).toBeInstanceOf(DataSourceError)
    expect((error as DataSourceError).category).toBe(
      ((error as Error).cause as DataSourceError).category
    )
    expect((error as Error).cause).toBeInstanceOf(QueryExecutionError)
    expect((error as Error).message).toContain(PENDING)
    expect((error as Error).message).toContain("unchanged")
    expect(((error as Error).cause as Error).message).toContain(
      "CANNOT_PARSE_INPUT"
    )
  })

  it("keeps the failure category of a load error", async () => {
    const { strategyFor } = build(undefined, (statement) =>
      statement.startsWith("INSERT")
        ? serverError("497", "ACCESS_DENIED")
        : undefined
    )
    const error = await strategyFor()
      .write(input(full))
      .catch((caught: unknown) => caught)
    expect((error as Error).cause).toBeInstanceOf(AuthenticationError)
    expect((error as DataSourceError).category).toBe(
      ((error as Error).cause as DataSourceError).category
    )
  })

  it("drops the pending table when the swap fails", async () => {
    const { log, strategyFor } = build(undefined, (statement) =>
      statement.startsWith("EXCHANGE")
        ? serverError("48", "NOT_IMPLEMENTED")
        : undefined
    )
    await expect(strategyFor().write(input(full))).rejects.toThrow(
      /exchange of pending table .* failed; pending table dropped/u
    )
    expect(log.at(-1)).toBe(`DROP TABLE IF EXISTS ${PENDING} SYNC`)
  })

  it("reports a failed creation of the pending table and sends nothing else", async () => {
    const { log, strategyFor } = build(undefined, (statement) =>
      statement.startsWith("CREATE")
        ? serverError("497", "ACCESS_DENIED")
        : undefined
    )
    await expect(strategyFor().write(input(full))).rejects.toThrow(
      `failed to create pending table ${PENDING}`
    )
    expect(log).toStrictEqual([`CREATE TABLE ${PENDING} AS ${TARGET}`])
  })

  it("names the pending table even when the cleanup fails", async () => {
    const { strategyFor } = build(undefined, (statement) =>
      statement.startsWith("INSERT") || statement.startsWith("DROP")
        ? serverError("27", "CANNOT_PARSE_INPUT")
        : undefined
    )
    await expect(strategyFor().write(input(full))).rejects.toThrow(PENDING)
  })

  it("fails a column change before it creates anything", async () => {
    const { log, strategyFor } = build({
      "demo.orders": [...ORDER_COLUMNS, { name: "region", type: "String" }],
    })
    const message = await strategyFor()
      .write(input(full, [{ order_id: 1, status: "marker-value-2" }]))
      .catch((error: Error) => error.message)
    expect(message).toContain("table columns not in the write: region")
    expect(message).toContain("A full load does not change the columns")
    expect(message).not.toContain("marker-value-2")
    expect(log).toStrictEqual([])
  })

  it("treats a column the write adds as a change too", async () => {
    const { log, strategyFor } = build({
      "demo.orders": [{ name: "order_id", type: "Int64" }],
    })
    await expect(strategyFor().write(input(full))).rejects.toThrow(
      "columns not in the table: status, created_at"
    )
    expect(log).toStrictEqual([])
  })

  it("creates the pending table from the schema and renames it for the first load", async () => {
    const { log, strategyFor } = build({})
    await strategyFor({ orderBy: ["order_id"] }).write(input(full))
    expect(log).toStrictEqual([
      `CREATE TABLE ${PENDING} ("order_id" Int64, "status" Nullable(String), "created_at" Nullable(DateTime64(3, 'UTC'))) ENGINE = MergeTree ORDER BY ("order_id")`,
      `INSERT ${PENDING}`,
      `RENAME TABLE ${PENDING} TO ${TARGET}`,
    ])
  })

  it("drops the pending table when the first-load rename fails", async () => {
    const { log, strategyFor } = build({}, (statement) =>
      statement.startsWith("RENAME")
        ? serverError("57", "TABLE_ALREADY_EXISTS")
        : undefined
    )
    await expect(strategyFor().write(input(full))).rejects.toThrow(
      "rename of pending table"
    )
    expect(log.at(-1)).toBe(`DROP TABLE IF EXISTS ${PENDING} SYNC`)
  })

  it("keeps the previous data under a __previous_ name with keepShadowTables", async () => {
    const { log, strategyFor } = build()
    await strategyFor().write(input({ ...full, keepShadowTables: true }))
    expect(log).toStrictEqual([
      `CREATE TABLE ${PENDING} AS ${TARGET}`,
      `INSERT ${PENDING}`,
      `EXCHANGE TABLES ${TARGET} AND ${PENDING}`,
      `RENAME TABLE ${PENDING} TO "demo"."orders__previous_${NOW}"`,
    ])
  })

  it("keeps the pending table for the first load with keepShadowTables too", async () => {
    const { log, strategyFor } = build({})
    await strategyFor().write(input({ ...full, keepShadowTables: true }))
    expect(log.at(-1)).toBe(`RENAME TABLE ${PENDING} TO ${TARGET}`)
  })

  it("warns, but succeeds, when the old data cannot be dropped", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const { strategyFor } = build(undefined, (statement) =>
      statement.startsWith("DROP")
        ? serverError("497", "ACCESS_DENIED")
        : undefined
    )
    await expect(strategyFor().write(input(full))).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain(PENDING)
  })

  it("loads in batches", async () => {
    const { client, strategyFor } = build()
    const records = Array.from({ length: 3 }, (_, index) => ({
      order_id: index,
      status: null,
      created_at: null,
    }))
    await strategyFor({ batchSize: 2 }).write(input(full, records))
    expect(client.insert).toHaveBeenCalledTimes(2)
  })
})

describe("full_load_append", () => {
  const both = { loadStrategy: "full_load_append" as const }
  const LATEST = `"demo"."orders_latest"`
  const ALL = `"demo"."orders_all"`
  const LATEST_PENDING = `"demo"."orders_latest__pending_${NOW}"`

  it("swaps the latest table and appends to the all table", async () => {
    const { log, strategyFor } = build({
      "demo.orders_latest": ORDER_COLUMNS,
      "demo.orders_all": ORDER_COLUMNS,
    })
    await strategyFor().write(input(both))
    expect(log).toStrictEqual([
      `CREATE TABLE ${LATEST_PENDING} AS ${LATEST}`,
      `INSERT ${LATEST_PENDING}`,
      `EXCHANGE TABLES ${LATEST} AND ${LATEST_PENDING}`,
      `DROP TABLE ${LATEST_PENDING} SYNC`,
      `INSERT ${ALL}`,
    ])
  })

  it("creates both tables on the first write with autoCreateTable", async () => {
    const { log, strategyFor } = build({})
    await strategyFor({ autoCreateTable: true }).write(input(both))
    expect(log).toHaveLength(5)
    expect(log[0]).toContain(`CREATE TABLE ${LATEST_PENDING} (`)
    expect(log[2]).toBe(`RENAME TABLE ${LATEST_PENDING} TO ${LATEST}`)
    expect(log[3]).toContain(`CREATE TABLE IF NOT EXISTS ${ALL} (`)
    expect(log[4]).toBe(`INSERT ${ALL}`)
  })

  it("fails before any change when the all table is missing", async () => {
    const { log, strategyFor } = build({ "demo.orders_latest": ORDER_COLUMNS })
    await expect(strategyFor().write(input(both))).rejects.toThrow("orders_all")
    expect(log).toStrictEqual([])
  })

  it("does not append when the latest swap fails", async () => {
    const { log, strategyFor } = build(
      {
        "demo.orders_latest": ORDER_COLUMNS,
        "demo.orders_all": ORDER_COLUMNS,
      },
      (statement) =>
        statement.startsWith("EXCHANGE")
          ? serverError("48", "NOT_IMPLEMENTED")
          : undefined
    )
    await expect(strategyFor().write(input(both))).rejects.toThrow("unchanged")
    expect(log.some((entry) => entry === `INSERT ${ALL}`)).toBe(false)
  })

  it("checks the values for both tables before it changes either", async () => {
    const { log, strategyFor } = build({
      "demo.orders_latest": ORDER_COLUMNS,
      "demo.orders_all": [
        { name: "order_id", type: "Int8" },
        { name: "status", type: "Nullable(String)" },
        { name: "created_at", type: "Nullable(DateTime64(3, 'UTC'))" },
      ],
    })
    await expect(
      strategyFor().write(
        input(both, [{ order_id: 500, status: null, created_at: null }])
      )
    ).rejects.toThrow("out of range")
    expect(log).toStrictEqual([])
  })
})

describe("input checks", () => {
  it("rejects the storage write method", async () => {
    const { log, strategyFor } = build()
    await expect(
      strategyFor().write(input({ writeMethod: "storage" }))
    ).rejects.toThrow('writeMethod "storage"')
    expect(log).toStrictEqual([])
  })

  it("rejects the storage-only options, even with empty records", async () => {
    const { strategyFor } = build()
    await expect(
      strategyFor().write(input({ basePath: "/x" }, []))
    ).rejects.toThrow("basePath")
    await expect(
      strategyFor().write(input({ partitioning: ["day"] }))
    ).rejects.toThrow("partitioning")
    await expect(
      strategyFor().write(
        input({ autoFillFields: [{ name: "a", kind: "write_timestamp" }] })
      )
    ).rejects.toThrow("autoFillFields")
  })

  it("accepts empty partitioning", async () => {
    const { strategyFor } = build()
    await expect(
      strategyFor().write(input({ partitioning: false }))
    ).resolves.toBeUndefined()
    await expect(
      strategyFor().write(input({ partitioning: [] }))
    ).resolves.toBeUndefined()
  })

  it("rejects another catalog", async () => {
    const { log, strategyFor } = build()
    await expect(
      strategyFor().write(
        input({
          table: { catalog: "other", schema: "demo", tableName: "orders" },
        })
      )
    ).rejects.toBeInstanceOf(DataSourceValidationError)
    expect(log).toStrictEqual([])
  })

  it("rejects a data source that is not the ClickHouse data source", () => {
    expect(() =>
      createClickHouseInsertWriteStrategy({
        dataSource: {} as never,
        dataSourceName: DS,
        config: {},
      })
    ).toThrow("requires the data source created by the ClickHouse adapter")
  })

  it("rejects an unknown load strategy", async () => {
    const { strategyFor } = build()
    await expect(
      strategyFor().write(input({ loadStrategy: "merge" as never }))
    ).rejects.toThrow("Unsupported load strategy")
  })

  it("requires DDL support from the data source for a swap", async () => {
    const { ds } = build()
    const noDdl = Object.assign(Object.create(ds) as object, {
      capabilities: {
        ...ds.capabilities,
        ddl: { createTable: false, dropTable: false },
      },
    })
    const strategy = createClickHouseInsertWriteStrategy({
      dataSource: noDdl as never,
      dataSourceName: DS,
      config: {},
    })
    await expect(
      strategy.write(input({ loadStrategy: "full_load" }))
    ).rejects.toThrow("requires CREATE TABLE support")
  })
})
