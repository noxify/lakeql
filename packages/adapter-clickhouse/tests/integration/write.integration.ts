// oxlint-disable vitest/no-conditional-in-test, vitest/max-expects, vitest/require-hook, no-restricted-properties -- manual tests against a local server
import { createClient } from "@clickhouse/client"
import { AuthenticationError, DecimalValue } from "@lakeql/datasource"
import type { DataSourceWriteConfig } from "@lakeql/datasource"
import { afterAll, describe, expect, it } from "vitest"

import { clickhouseAdapterFactory } from "../../src/adapter"
import type { ClickHouseDataSource } from "../../src/adapter"
import type { ClickHouseWriteConfig } from "../../src/config"

/**
 * Manual tests against the local ClickHouse of `infrastructure/clickhouse`.
 * Start it with `COMPOSE_PROFILES=clickhouse pnpm infra:up` and run
 * `CLICKHOUSE_INTEGRATION=1 pnpm --filter @lakeql/adapter-clickhouse test:integration`.
 * Every test writes into its own table of `demo_scratch`.
 */
const ENABLED = process.env.CLICKHOUSE_INTEGRATION === "1"
const URL_ENV = process.env.CLICKHOUSE_URL ?? "http://127.0.0.1:8123"
const USER = process.env.CLICKHOUSE_USER ?? "lakeql"
const PASSWORD = process.env.CLICKHOUSE_PASSWORD ?? "lakeql-local-only"
const READER_USER = process.env.CLICKHOUSE_READER_USER ?? "lakeql_reader"
const READER_PASSWORD =
  process.env.CLICKHOUSE_READER_PASSWORD ?? "lakeql-reader-local-only"
const SCRATCH = "demo_scratch"

function connect(username: string, password: string): ClickHouseDataSource {
  const url = new URL(URL_ENV)
  return clickhouseAdapterFactory.createDataSource(
    {
      host: `${url.protocol}//${url.hostname}`,
      port: Number(url.port || (url.protocol === "https:" ? 443 : 80)),
      auth: { type: "basic", username, password },
      timeout: 20_000,
    },
    "integration"
  ) as ClickHouseDataSource
}

const dataSources: ClickHouseDataSource[] = []
const created: string[] = []

function open(username = USER, password = PASSWORD): ClickHouseDataSource {
  const dataSource = connect(username, password)
  dataSources.push(dataSource)
  return dataSource
}

let counter = 0

/** A unique table name; every table of a test is dropped afterwards. */
function tableName(label: string): string {
  counter += 1
  const name = `w_${label}_${Date.now()}_${counter}`
  created.push(name, `${name}_latest`, `${name}_all`)
  return name
}

function writer(
  dataSource: ClickHouseDataSource,
  writeConfig: ClickHouseWriteConfig = {}
) {
  return clickhouseAdapterFactory.createWriteStrategy({
    dataSource,
    dataSourceName: "integration",
    writeConfig,
  })
}

function target(table: string): DataSourceWriteConfig["table"] {
  return { catalog: "clickhouse", schema: SCRATCH, tableName: table }
}

async function rows(
  dataSource: ClickHouseDataSource,
  table: string,
  select = "*",
  order = "order_id"
): Promise<Record<string, unknown>[]> {
  return dataSource.query<Record<string, unknown>>({
    sql: `SELECT ${select} FROM "${SCRATCH}"."${table}" ORDER BY ${order}`,
  })
}

async function tablesWithPrefix(
  dataSource: ClickHouseDataSource,
  prefix: string
): Promise<string[]> {
  const names = await dataSource.tables("clickhouse", SCRATCH)
  return names.filter((name) => name.startsWith(prefix))
}

const SCHEMA = {
  properties: {
    order_id: { type: "integer" },
    status: { type: "string" },
    amount: { type: "number" },
    paid: { type: "boolean" },
    created_at: { type: "string", format: "date-time" },
    tags: { type: "array", items: { type: "string" } },
    address: {
      type: "object",
      properties: { city: { type: "string" }, zip: { type: "integer" } },
    },
  },
}

const RECORDS = [
  {
    order_id: 1,
    status: "open",
    amount: 12.5,
    paid: true,
    created_at: "2026-07-01T10:00:00.123Z",
    tags: ["a", "b"],
    address: { city: "Springfield", zip: 12_345 },
  },
  {
    order_id: 2,
    status: null,
    amount: null,
    paid: false,
    created_at: new Date("2026-07-02T10:00:00.000Z"),
    tags: [],
    address: { city: "Shelbyville", zip: null },
  },
]

describe.skipIf(!ENABLED)("ClickHouse write integration", () => {
  afterAll(async () => {
    const [first] = dataSources
    if (first !== undefined) {
      await Promise.all(
        created.map(async (name) =>
          first.dropTable("clickhouse", SCRATCH, name)
        )
      )
    }
    await Promise.all(dataSources.map(async (ds) => ds.close()))
  })

  it("appends every column type into a table it creates and reads it back", async () => {
    const ds = open()
    const table = tableName("append")
    await writer(ds, { autoCreateTable: true, orderBy: ["order_id"] }).write({
      records: RECORDS,
      schema: SCHEMA,
      config: { table: target(table), loadStrategy: "append" },
    })
    const result = await rows(
      ds,
      table,
      "toString(order_id) AS order_id, status, amount, paid, toString(created_at) AS created_at, tags, address"
    )
    expect(result).toStrictEqual([
      {
        order_id: "1",
        status: "open",
        amount: 12.5,
        paid: true,
        created_at: "2026-07-01 10:00:00.123",
        tags: ["a", "b"],
        address: { city: "Springfield", zip: 12_345 },
      },
      {
        order_id: "2",
        status: null,
        amount: null,
        paid: false,
        created_at: "2026-07-02 10:00:00.000",
        tags: [],
        address: { city: "Shelbyville", zip: null },
      },
    ])
  })

  it("creates Decimal columns from a decimal schema and writes exact values", async () => {
    const ds = open()
    const table = tableName("decimal")
    await writer(ds, { autoCreateTable: true, orderBy: ["order_id"] }).write({
      records: [
        {
          order_id: 1,
          price: DecimalValue.parse("12.50"),
          wide: "12345678901234567890.1234567891",
          prices: ["1.5", DecimalValue.parse("0.25")],
        },
        { order_id: 2, price: "-0.05", wide: 7n, prices: [] },
        { order_id: 3, price: null, wide: null, prices: [] },
      ],
      schema: {
        properties: {
          order_id: { type: "integer" },
          price: { type: "string", format: "decimal", precision: 10, scale: 2 },
          wide: { type: "string", format: "decimal", precision: 38, scale: 10 },
          prices: {
            type: "array",
            items: {
              type: "string",
              format: "decimal",
              precision: 10,
              scale: 2,
            },
          },
        },
      },
      config: { table: target(table), loadStrategy: "append" },
    })
    const columns = await ds.columns("clickhouse", SCRATCH, table)
    expect(columns.map((column) => column.type)).toStrictEqual([
      "Int64",
      "Nullable(Decimal(10, 2))",
      "Nullable(Decimal(38, 10))",
      "Array(Nullable(Decimal(10, 2)))",
    ])
    const result = await rows(
      ds,
      table,
      "toString(price) AS price, toString(wide) AS wide, arrayMap(x -> toString(x), prices) AS prices"
    )
    expect(result).toStrictEqual([
      {
        price: "12.5",
        wide: "12345678901234567890.1234567891",
        prices: ["1.5", "0.25"],
      },
      { price: "-0.05", wide: "7", prices: [] },
      { price: null, wide: null, prices: [] },
    ])
  })
  it("rejects a decimal with more fraction digits than the column before the insert", async () => {
    const ds = open()
    const table = tableName("decimal_scale")
    const raw = createClient({
      url: URL_ENV,
      username: USER,
      password: PASSWORD,
    })
    try {
      await raw.command({
        query: `CREATE TABLE "${SCRATCH}"."${table}" (order_id UInt32, price Decimal(10, 2)) ENGINE = MergeTree ORDER BY order_id`,
      })
    } finally {
      await raw.close()
    }
    await expect(
      writer(ds).write({
        records: [{ order_id: 1, price: DecimalValue.parse("1.505") }],
        schema: {
          properties: {
            order_id: { type: "integer", format: "uint", minimum: 0 },
            price: {
              type: "string",
              format: "decimal",
              precision: 10,
              scale: 2,
            },
          },
        },
        config: { table: target(table), loadStrategy: "append" },
      })
    ).rejects.toThrow(/more fractional digits/u)
    expect(await rows(ds, table, "count() AS n", "n")).toStrictEqual([{ n: 0 }])
  })
  it("appends with synchronous inserts", async () => {
    const ds = open()
    const table = tableName("sync")
    await writer(ds, { autoCreateTable: true, asyncInsert: false }).write({
      records: RECORDS,
      schema: SCHEMA,
      config: { table: target(table) },
    })
    expect(await rows(ds, table, "count() AS n", "n")).toStrictEqual([{ n: 2 }])
  })

  it("writes UInt64, Int64, Int128 and UInt32 values at their bounds", async () => {
    const ds = open()
    const table = tableName("wide")
    const raw = createClient({
      url: URL_ENV,
      username: USER,
      password: PASSWORD,
    })
    try {
      await raw.command({
        query: `CREATE TABLE "${SCRATCH}"."${table}" (order_id UInt32, big UInt64, signed Int64, huge Int128) ENGINE = MergeTree ORDER BY order_id`,
      })
    } finally {
      await raw.close()
    }
    await writer(ds).write({
      records: [
        {
          order_id: 4_294_967_295,
          big: 18_446_744_073_709_551_615n,
          signed: -9_223_372_036_854_775_808n,
          huge: 170_141_183_460_469_231_731_687_303_715_884_105_727n,
        },
        { order_id: 1, big: "9007199254740993", signed: 5, huge: 0 },
      ],
      schema: {
        properties: {
          order_id: { type: "integer", format: "uint", minimum: 0 },
          big: { type: "integer", format: "bigint" },
          signed: { type: "integer", format: "bigint" },
          huge: { type: "integer", format: "bigint" },
        },
      },
      config: { table: target(table), loadStrategy: "append" },
    })

    expect(await rows(ds, table)).toStrictEqual([
      { order_id: 1, big: 9_007_199_254_740_993n, signed: 5, huge: 0 },
      {
        order_id: 4_294_967_295,
        big: 18_446_744_073_709_551_615n,
        signed: -9_223_372_036_854_775_808n,
        huge: 170_141_183_460_469_231_731_687_303_715_884_105_727n,
      },
    ])
  })
  it("rejects a value above the UInt32 maximum before the insert", async () => {
    const ds = open()
    const table = tableName("uint32")
    const raw = createClient({
      url: URL_ENV,
      username: USER,
      password: PASSWORD,
    })
    try {
      await raw.command({
        query: `CREATE TABLE "${SCRATCH}"."${table}" (order_id UInt32) ENGINE = MergeTree ORDER BY order_id`,
      })
    } finally {
      await raw.close()
    }

    await expect(
      writer(ds).write({
        records: [{ order_id: 4_294_967_296 }],
        schema: {
          properties: { order_id: { type: "integer", format: "uint" } },
        },
        config: { table: target(table), loadStrategy: "append" },
      })
    ).rejects.toThrow(/out of range/u)
    expect(await rows(ds, table, "count() AS n", "n")).toStrictEqual([{ n: 0 }])
  })
  it("writes a map as an object and as entries", async () => {
    const ds = open()
    const table = tableName("map")
    const raw = createClient({
      url: URL_ENV,
      username: USER,
      password: PASSWORD,
    })
    try {
      await raw.command({
        query: `CREATE TABLE "${SCRATCH}"."${table}" (order_id Int32, labels Map(String, Int32)) ENGINE = MergeTree ORDER BY order_id`,
      })
    } finally {
      await raw.close()
    }
    await writer(ds).write({
      records: [
        { order_id: 1, labels: { a: 1 } },
        { order_id: 2, labels: [{ key: "b", value: 2 }] },
      ],
      schema: {
        properties: {
          order_id: { type: "integer" },
          labels: { type: "object" },
        },
      },
      config: { table: target(table) },
    })
    expect(await rows(ds, table, "order_id, labels")).toStrictEqual([
      { order_id: 1, labels: { a: 1 } },
      { order_id: 2, labels: { b: 2 } },
    ])
  })

  it("writes nothing for a batch with one wrong row, and the check runs before the request", async () => {
    const ds = open()
    const table = tableName("bad")
    await writer(ds, { autoCreateTable: true }).write({
      records: [RECORDS[0] as Record<string, unknown>],
      schema: SCHEMA,
      config: { table: target(table) },
    })
    await expect(
      writer(ds).write({
        records: [
          RECORDS[1] as Record<string, unknown>,
          { ...RECORDS[0], order_id: 3, created_at: 1_751_364_000_000 },
        ],
        schema: SCHEMA,
        config: { table: target(table) },
      })
    ).rejects.toThrow('Row 2, column "created_at"')
    expect(await rows(ds, table, "count() AS n", "n")).toStrictEqual([{ n: 1 }])
  })

  it("full_load replaces the data and leaves no helper table", async () => {
    const ds = open()
    const table = tableName("full")
    const write = async (records: Record<string, unknown>[]) =>
      writer(ds, { autoCreateTable: true, orderBy: ["order_id"] }).write({
        records,
        schema: SCHEMA,
        config: { table: target(table), loadStrategy: "full_load" },
      })
    await write([RECORDS[0] as Record<string, unknown>])
    expect(await rows(ds, table, "count() AS n", "n")).toStrictEqual([{ n: 1 }])
    await write(RECORDS)
    expect(await rows(ds, table, "count() AS n", "n")).toStrictEqual([{ n: 2 }])
    const names = await tablesWithPrefix(ds, table)
    expect(names).toStrictEqual([table])
  })

  it("full_load leaves the target unchanged when the load fails", async () => {
    const ds = open()
    const table = tableName("fullfail")
    const config = { table: target(table), loadStrategy: "full_load" as const }
    await writer(ds).write({
      records: [RECORDS[0] as Record<string, unknown>],
      schema: SCHEMA,
      config,
    })
    await expect(
      writer(ds).write({
        records: [{ ...RECORDS[1], order_id: "9223372036854775808" }],
        schema: SCHEMA,
        config,
      })
    ).rejects.toThrow("out of range")
    expect(
      await rows(ds, table, "toString(order_id) AS order_id")
    ).toStrictEqual([{ order_id: "1" }])
    expect(await tablesWithPrefix(ds, table)).toStrictEqual([table])
  })

  it("full_load fails on a column change and keeps the table", async () => {
    const ds = open()
    const table = tableName("fullschema")
    const config = { table: target(table), loadStrategy: "full_load" as const }
    await writer(ds).write({
      records: [RECORDS[0] as Record<string, unknown>],
      schema: SCHEMA,
      config,
    })
    await expect(
      writer(ds).write({
        records: [{ order_id: 1 }],
        schema: { properties: { order_id: { type: "integer" } } },
        config,
      })
    ).rejects.toThrow("table columns not in the write")
    expect(await rows(ds, table, "count() AS n", "n")).toStrictEqual([{ n: 1 }])
  })

  it("full_load keeps the previous data with keepShadowTables", async () => {
    const ds = open()
    const table = tableName("fullkeep")
    const config = {
      table: target(table),
      loadStrategy: "full_load" as const,
      keepShadowTables: true,
    }
    await writer(ds).write({
      records: [RECORDS[0] as Record<string, unknown>],
      schema: SCHEMA,
      config,
    })
    await writer(ds).write({ records: RECORDS, schema: SCHEMA, config })
    const kept = await tablesWithPrefix(ds, `${table}__previous_`)
    expect(kept).toHaveLength(1)
    created.push(...kept)
  })

  it("full_load_append replaces the latest table and extends the all table", async () => {
    const ds = open()
    const table = tableName("both")
    const write = async (records: Record<string, unknown>[]) =>
      writer(ds, { autoCreateTable: true }).write({
        records,
        schema: SCHEMA,
        config: { table: target(table), loadStrategy: "full_load_append" },
      })
    await write([RECORDS[0] as Record<string, unknown>])
    await write(RECORDS)
    expect(
      await rows(ds, `${table}_latest`, "count() AS n", "n")
    ).toStrictEqual([{ n: 2 }])
    expect(await rows(ds, `${table}_all`, "count() AS n", "n")).toStrictEqual([
      { n: 3 },
    ])
  })

  it("rejects a read-only user on a table it can see", async () => {
    const reader = open(READER_USER, READER_PASSWORD)
    await expect(
      writer(reader).write({
        records: [
          { id: 99, name: "x", category: "y", price: "1.00", in_stock: true },
        ],
        schema: {
          properties: {
            id: { type: "integer" },
            name: { type: "string" },
            category: { type: "string" },
            price: { type: "string" },
            in_stock: { type: "boolean" },
          },
        },
        config: {
          table: {
            catalog: "clickhouse",
            schema: "demo_sales",
            tableName: "products",
          },
        },
      })
    ).rejects.toBeInstanceOf(AuthenticationError)
  })

  it("checks the Decimal, UInt32 and Bool columns of an existing table", async () => {
    const ds = open()
    await expect(
      writer(ds).write({
        records: [
          { id: -1, name: "x", category: "y", price: "1.00", in_stock: true },
        ],
        schema: {
          properties: {
            id: { type: "integer" },
            name: { type: "string" },
            category: { type: "string" },
            price: { type: "string" },
            in_stock: { type: "boolean" },
          },
        },
        config: {
          table: {
            catalog: "clickhouse",
            schema: "demo_sales",
            tableName: "products",
          },
        },
      })
    ).rejects.toThrow('column "id": is out of range for UInt32')
  })
})
