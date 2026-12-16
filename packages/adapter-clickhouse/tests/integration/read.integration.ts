// oxlint-disable vitest/no-conditional-in-test, vitest/max-expects, vitest/require-hook, no-restricted-properties -- manual tests against a local server
import { createClient } from "@clickhouse/client"
import { DecimalValue } from "@lakeql/datasource"
import type { DataSourceReadInput } from "@lakeql/datasource"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { clickhouseAdapterFactory } from "../../src/adapter"
import type { ClickHouseDataSource } from "../../src/adapter"
import { parseClickHouseJson } from "../../src/row-values"

/**
 * Manual tests against the local ClickHouse of `infrastructure/clickhouse`.
 * Start it with `COMPOSE_PROFILES=clickhouse pnpm infra:up` and run
 * `CLICKHOUSE_INTEGRATION=1 pnpm --filter @lakeql/adapter-clickhouse test:integration`.
 */
const ENABLED = process.env.CLICKHOUSE_INTEGRATION === "1"
const URL_ENV = process.env.CLICKHOUSE_URL ?? "http://127.0.0.1:8123"
const USER = process.env.CLICKHOUSE_USER ?? "lakeql"
const PASSWORD = process.env.CLICKHOUSE_PASSWORD ?? "lakeql-local-only"
const READER_USER = process.env.CLICKHOUSE_READER_USER ?? "lakeql_reader"
const READER_PASSWORD =
  process.env.CLICKHOUSE_READER_PASSWORD ?? "lakeql-reader-local-only"
const SCHEMA = "demo_sales"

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

function open(username = USER, password = PASSWORD): ClickHouseDataSource {
  const dataSource = connect(username, password)
  dataSources.push(dataSource)
  return dataSource
}

function readInput(
  tableName: string,
  fields: DataSourceReadInput["fields"],
  overrides: Partial<DataSourceReadInput> = {}
): DataSourceReadInput {
  return {
    sourceConfig: {
      dataSource: "integration",
      adapter: "clickhouse",
      catalog: "clickhouse",
      schema: SCHEMA,
      tableName,
    },
    selectFields: fields.map((field) => field.name),
    filter: {},
    paging: { page: 1, perPage: 10 },
    sorting: [{ field: "id", direction: "asc" }],
    fields,
    schema: {
      type: "object",
      properties: Object.fromEntries(
        fields.map((field) => [field.name, {}])
      ) as never,
    },
    context: {},
    ...overrides,
  }
}

const ID_FIELD = { column: "id", name: "id", type: "Integer" } as const

async function readRows(
  dataSource: ClickHouseDataSource,
  input: DataSourceReadInput
) {
  const strategy = clickhouseAdapterFactory.createReadStrategy({
    dataSource,
    resolveAuth: async () => ({}),
  })
  return strategy.read<Record<string, unknown>>(input)
}

describe.skipIf(!ENABLED)("ClickHouse read integration", () => {
  afterAll(async () => {
    await Promise.all(dataSources.map(async (ds) => ds.close()))
  })

  describe("metadata", () => {
    it("lists databases, tables and columns without system objects", async () => {
      const ds = open()
      const schemas = await ds.schemas("clickhouse")
      expect(schemas).toContain(SCHEMA)
      expect(schemas).not.toContain("system")
      const tables = await ds.tables("clickhouse", SCHEMA)
      expect(tables).toStrictEqual(
        expect.arrayContaining(["type_cases", "integer_boundaries", "products"])
      )
      const columns = await ds.columns("clickhouse", SCHEMA, "products")
      expect(columns.map((column) => column.name)).toStrictEqual([
        "id",
        "name",
        "category",
        "price",
        "in_stock",
      ])
    })
  })

  describe("permissions", () => {
    it("lets the reader user select", async () => {
      const ds = open(READER_USER, READER_PASSWORD)
      const result = await readRows(
        ds,
        readInput("products", [
          ID_FIELD,
          { column: "name", name: "name", type: "String" },
        ])
      )
      expect(result.totalCount).toBe(3)
    })

    it("rejects DDL for the reader user", async () => {
      const ds = open(READER_USER, READER_PASSWORD)
      await expect(
        ds.createTable({
          catalog: "clickhouse",
          schema: "demo_scratch",
          table: "reader_must_not_create",
          columns: [{ name: "id", type: "INTEGER" }],
        })
      ).rejects.toThrow(/access denied|ClickHouse/iu)
    })
  })

  describe("read path", () => {
    it("returns a total count and no rows for an empty result", async () => {
      const result = await readRows(
        open(),
        readInput("products", [ID_FIELD], {
          filter: { id: { eq: 999_999 } },
        })
      )
      expect(result.totalCount).toBe(0)
      expect(result.nodes).toStrictEqual([])
    })

    it("reads page 2 with a bound offset and keeps the total count", async () => {
      const result = await readRows(
        open(),
        readInput("products", [ID_FIELD], {
          paging: { page: 2, perPage: 2 },
        })
      )
      expect(result.totalCount).toBe(3)
      expect(result.nodes).toHaveLength(1)
      expect(result.nodes[0]).toMatchObject({ id: 3 })
    })

    it.each([
      ["day", "Date"],
      ["day32", "Date"],
      ["event_at", "DateTime"],
      ["event_local_at", "DateTime"],
      ["created_local_at", "DateTime"],
    ] as const)("filters %s with a JS Date", async (column, type) => {
      const result = await readRows(
        open(),
        readInput("type_cases", [ID_FIELD, { column, name: column, type }], {
          filter: { [column]: { gte: new Date("2026-07-01T00:00:00.000Z") } },
        })
      )
      expect(result.totalCount).toBeGreaterThanOrEqual(1)
    })

    describe("64-bit integers", () => {
      const wideFields = [
        { column: "id", name: "id", type: "UnsignedInteger" },
        { column: "unsigned_value", name: "unsigned_value", type: "BigInt" },
        {
          column: "nullable_unsigned",
          name: "nullable_unsigned",
          type: "BigInt",
        },
        { column: "signed_value", name: "signed_value", type: "BigInt" },
      ] as const
      const wideSchema = {
        type: "object",
        properties: {
          id: { type: "integer", format: "uint", minimum: 0 },
          unsigned_value: { type: "integer", format: "bigint" },
          nullable_unsigned: { type: "integer", format: "bigint" },
          signed_value: { type: "integer", format: "bigint" },
        },
      } as never
      const wideInput = (filter: DataSourceReadInput["filter"] = {}) =>
        readInput("integer_boundaries", wideFields, {
          filter,
          schema: wideSchema,
        })

      it("reads UInt64 and Int64 values above 2^53 as exact strings", async () => {
        const result = await readRows(open(), wideInput())

        expect(result.nodes).toStrictEqual([
          {
            id: 1,
            unsigned_value: "0",
            nullable_unsigned: "0",
            signed_value: "0",
          },
          {
            id: 2,
            unsigned_value: "9007199254740991",
            nullable_unsigned: "9007199254740991",
            signed_value: "9007199254740991",
          },
          {
            id: 3,
            unsigned_value: "9007199254740993",
            nullable_unsigned: "9007199254740993",
            signed_value: "9007199254740993",
          },
          {
            id: 4,
            unsigned_value: "18446744073709551615",
            nullable_unsigned: null,
            signed_value: "9223372036854775807",
          },
          {
            id: 5,
            unsigned_value: "1",
            nullable_unsigned: "18446744073709551615",
            signed_value: "-9223372036854775808",
          },
        ])
      })

      it("filters a UInt64 column with the maximum value", async () => {
        const result = await readRows(
          open(),
          wideInput({ unsigned_value: { eq: 18_446_744_073_709_551_615n } })
        )

        expect(result.nodes.map((node) => node["id"])).toStrictEqual([4])
      })

      it("filters an Int64 column with the minimum value and a range", async () => {
        const minimum = await readRows(
          open(),
          wideInput({ signed_value: { eq: -9_223_372_036_854_775_808n } })
        )

        expect(minimum.nodes.map((node) => node["id"])).toStrictEqual([5])

        const range = await readRows(
          open(),
          wideInput({
            signed_value: {
              gt: 9_007_199_254_740_992n,
              lte: 9_223_372_036_854_775_807n,
            },
          })
        )

        expect(range.nodes.map((node) => node["id"])).toStrictEqual([3, 4])
      })

      it("filters with an in list beyond 2^53", async () => {
        const result = await readRows(
          open(),
          wideInput({
            unsigned_value: { in: [9_007_199_254_740_993n, 1n] },
          })
        )

        expect(result.nodes.map((node) => node["id"])).toStrictEqual([3, 5])
      })

      it("fails for a value above 2^53 in an Integer field and names the field", async () => {
        await expect(
          readRows(
            open(),
            readInput(
              "integer_boundaries",
              [
                ID_FIELD,
                {
                  column: "unsigned_value",
                  name: "unsigned_value",
                  type: "Integer",
                },
              ],
              {
                schema: {
                  type: "object",
                  properties: {
                    id: { type: "integer" },
                    unsigned_value: { type: "integer" },
                  },
                } as never,
              }
            )
          )
        ).rejects.toThrow(/Field "unsigned_value"/u)
      })
    })
    it("keeps Nullable null as null", async () => {
      const result = await readRows(
        open(),
        readInput(
          "type_cases",
          [
            ID_FIELD,
            { column: "nullable_int", name: "nullable_int", type: "Integer" },
          ],
          { sorting: [{ field: "id", direction: "asc" }] }
        )
      )
      expect(result.nodes[1]?.nullable_int).toBeNull()
    })

    it("returns Map, Array and named Tuple values", async () => {
      const rows = await open().query<Record<string, unknown>>({
        sql: "SELECT attributes, tags, address FROM demo_sales.type_cases WHERE id = 1",
      })
      expect(rows[0]).toStrictEqual({
        attributes: { a: 1, b: 2 },
        tags: ["red", "green"],
        address: { city: "Springfield", zip: 12_345 },
      })
    })

    it("treats %, _ and backslash in a like value literally", async () => {
      const result = await readRows(
        open(),
        readInput(
          "products",
          [ID_FIELD, { column: "name", name: "name", type: "String" }],
          { filter: { name: { like: "100%_\\" } } }
        )
      )
      expect(result.totalCount).toBe(0)
    })

    it("binds newline and NUL characters as values", async () => {
      const rows = await open().query<{ value: string }>({
        sql: "SELECT {p1:String} AS value",
        parameters: ["a\nb\u0000c"],
      })
      expect(rows[0]?.value).toBe("a\nb\u0000c")
    })

    it("cancels a running query on abort", async () => {
      const controller = new AbortController()
      const pending = open().query({
        sql: "SELECT sleep(3) FROM system.one",
        signal: controller.signal,
      })
      controller.abort()
      await expect(pending).rejects.toThrow(/cancel/iu)
    })

    it("classifies a server timeout", async () => {
      const url = new URL(URL_ENV)
      const ds = clickhouseAdapterFactory.createDataSource(
        {
          host: `${url.protocol}//${url.hostname}`,
          port: Number(url.port || 80),
          auth: { type: "basic", username: USER, password: PASSWORD },
          timeout: 1000,
        },
        "integration"
      ) as ClickHouseDataSource
      dataSources.push(ds)
      await expect(
        ds.query({ sql: "SELECT sleep(3) FROM system.one" })
      ).rejects.toThrow(/timed out|ClickHouse/iu)
    })
  })

  describe("json parsing", () => {
    it("returns an unsafe integer in the response text as a bigint", () => {
      expect(parseClickHouseJson('{"v":18446744073709551615}')).toStrictEqual({
        v: 18_446_744_073_709_551_615n,
      })
    })
  })
})

/** Decimal fields of the scratch table `decimal_cases` (see `beforeAll`). */
const DECIMAL_FIELDS = [
  { column: "id", name: "id", type: "Integer" },
  { column: "price", name: "price", type: "Decimal", precision: 10, scale: 2 },
  { column: "wide", name: "wide", type: "Decimal", precision: 38, scale: 10 },
  { column: "huge", name: "huge", type: "Decimal", precision: 76, scale: 10 },
  { column: "ratio", name: "ratio", type: "Float" },
  {
    column: "prices",
    name: "prices",
    type: "Array",
    children: [{ column: "value", name: "value", type: "Decimal" }],
  },
] as const
const DECIMAL_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "integer" },
    price: { type: "string", format: "decimal", precision: 10, scale: 2 },
    wide: { type: "string", format: "decimal", precision: 38, scale: 10 },
    huge: { type: "string", format: "decimal", precision: 76, scale: 10 },
    ratio: { type: "number" },
    prices: {
      type: "array",
      items: { type: "string", format: "decimal", precision: 10, scale: 2 },
    },
  },
} as never
const DECIMAL_TABLE = `decimal_cases_${Date.now()}`
const raw = () =>
  createClient({ url: URL_ENV, username: USER, password: PASSWORD })
const input = (
  filter: DataSourceReadInput["filter"] = {},
  overrides: Partial<DataSourceReadInput> = {}
) =>
  readInput(
    DECIMAL_TABLE,
    DECIMAL_FIELDS as unknown as DataSourceReadInput["fields"],
    { filter, schema: DECIMAL_SCHEMA, ...overrides }
  )
describe.skipIf(!ENABLED)("ClickHouse decimal read integration", () => {
  beforeAll(async () => {
    const client = raw()
    try {
      await client.command({
        query: `CREATE TABLE demo_scratch.${DECIMAL_TABLE} (id UInt32, price Decimal(10, 2), wide Decimal(38, 10), huge Decimal256(10), ratio Float64, prices Array(Decimal(10, 2)), by_name Map(String, Decimal(10, 2))) ENGINE = MergeTree ORDER BY id`,
      })
      await client.command({
        query: `INSERT INTO demo_scratch.${DECIMAL_TABLE} VALUES (1, 1.50, 12345678901234567.8901234567, 123456789012345678901234567890.1234567891, 0.1, [1.50, 0.00], map('a', 1.50)), (2, 0.00, 0, 0, 2.5, [], map()), (3, -0.05, -1.5, -1, 3.5, [100], map('b', 2.00, 'c', 0.10)), (4, 12345678.90, 99999999999999999999999999.9999999999, 1, 4.5, [], map())`,
      })
    } finally {
      await client.close()
    }
  })
  afterAll(async () => {
    await open().dropTable("clickhouse", "demo_scratch", DECIMAL_TABLE)
  })
  const scratchInput = (
    filter: DataSourceReadInput["filter"] = {},
    overrides: Partial<DataSourceReadInput> = {}
  ): DataSourceReadInput => ({
    ...input(filter, overrides),
    sourceConfig: {
      dataSource: "integration",
      adapter: "clickhouse",
      catalog: "clickhouse",
      schema: "demo_scratch",
      tableName: DECIMAL_TABLE,
    },
  })
  it("fills the scale up and keeps values above 15 digits exact", async () => {
    const result = await readRows(open(), scratchInput())
    const [first, second, third, fourth] = result.nodes
    expect(first).toMatchObject({
      price: "1.50",
      wide: "12345678901234567.8901234567",
      huge: "123456789012345678901234567890.1234567891",
      ratio: 0.1,
      prices: ["1.50", "0.00"],
    })
    expect(second).toMatchObject({
      price: "0.00",
      wide: "0.0000000000",
      huge: "0.0000000000",
      prices: [],
    })
    expect(third).toMatchObject({
      price: "-0.05",
      wide: "-1.5000000000",
      huge: "-1.0000000000",
      prices: ["100.00"],
    })
    expect(fourth).toMatchObject({
      price: "12345678.90",
      wide: "99999999999999999999999999.9999999999",
    })
  })
  it("keeps Float64 a number next to the decimals", async () => {
    const result = await readRows(open(), scratchInput())
    expect(result.nodes.map((node) => typeof node["ratio"])).toStrictEqual([
      "number",
      "number",
      "number",
      "number",
    ])
  })
  it("filters with eq, lt and in against columns of another scale", async () => {
    const eq = await readRows(
      open(),
      scratchInput({ price: { eq: DecimalValue.parse("1.5") } })
    )
    expect(eq.nodes.map((node) => node["id"])).toStrictEqual([1])
    const lt = await readRows(
      open(),
      scratchInput({ price: { lt: DecimalValue.parse("0.1") } })
    )
    expect(lt.nodes.map((node) => node["id"])).toStrictEqual([2, 3])
    const inList = await readRows(
      open(),
      scratchInput({
        price: {
          in: [DecimalValue.parse("-0.05"), DecimalValue.parse("12345678.9")],
        },
      })
    )
    expect(inList.nodes.map((node) => node["id"])).toStrictEqual([3, 4])
    const wide = await readRows(
      open(),
      scratchInput({
        wide: { eq: DecimalValue.parse("12345678901234567.8901234567") },
      })
    )
    expect(wide.nodes.map((node) => node["id"])).toStrictEqual([1])
  })
  it("does not cut off fraction digits of a filter value", async () => {
    // 1.55 as Decimal(3, 1) would be cut to 1.5; the parameter type comes
    // from the text, so it stays Decimal(3, 2) and matches nothing.
    const result = await readRows(
      open(),
      scratchInput({ price: { eq: DecimalValue.parse("1.505") } })
    )
    expect(result.nodes).toStrictEqual([])
  })
  it("reads a Map(String, Decimal) as entries (padded) and as an object", async () => {
    const mapFields = [
      ID_FIELD,
      {
        column: "by_name",
        name: "by_name",
        type: "Array",
        map: "entries",
        children: [
          { column: "key", name: "key", type: "String" },
          {
            column: "value",
            name: "value",
            type: "Decimal",
            precision: 10,
            scale: 2,
          },
        ],
      },
    ] as unknown as DataSourceReadInput["fields"]
    const entries = await readRows(open(), {
      ...readInput(DECIMAL_TABLE, mapFields, {
        schema: {
          type: "object",
          properties: {
            id: { type: "integer" },
            by_name: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  key: { type: "string" },
                  value: {
                    type: "string",
                    format: "decimal",
                    precision: 10,
                    scale: 2,
                  },
                },
              },
            },
          },
        } as never,
      }),
      sourceConfig: scratchInput().sourceConfig,
    })
    expect(entries.nodes[2]?.["by_name"]).toStrictEqual([
      { key: "b", value: "2.00" },
      { key: "c", value: "0.10" },
    ])
    const objectFields = [
      ID_FIELD,
      { column: "by_name", name: "by_name", type: "Array", map: "object" },
    ] as unknown as DataSourceReadInput["fields"]
    const asObject = await readRows(open(), {
      ...readInput(DECIMAL_TABLE, objectFields, {
        schema: {
          type: "object",
          properties: {
            id: { type: "integer" },
            by_name: { type: "object", additionalProperties: true },
          },
        } as never,
      }),
      sourceConfig: scratchInput().sourceConfig,
    })
    // The object form has no type information: the text is not padded.
    expect(asObject.nodes[2]?.["by_name"]).toStrictEqual({
      b: "2",
      c: "0.1",
    })
  })
})
