// oxlint-disable vitest/no-conditional-in-test, vitest/max-expects, vitest/require-hook, no-restricted-properties -- manual tests against a local server
import type { DataSourceReadInput } from "@lakeql/datasource"
import { afterAll, describe, expect, it } from "vitest"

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
