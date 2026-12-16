import { DecimalValue } from "@lakeql/datasource"
import type { DataSourceReadInput } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { ClickHouseDataSource, clickhouseAdapterFactory } from "../src/adapter"
import { parseClickHouseJson } from "../src/row-values"
import { asClient, createFakeClient } from "./fake-client"
import type { FakeClient } from "./fake-client"

function strategyFor(client: FakeClient) {
  const dataSource = new ClickHouseDataSource(asClient(client), "ds")
  return clickhouseAdapterFactory.createReadStrategy({
    dataSource,
    resolveAuth: async () => ({}),
  })
}

function readInput(
  overrides: Partial<DataSourceReadInput> = {}
): DataSourceReadInput {
  return {
    sourceConfig: {
      dataSource: "ds",
      adapter: "clickhouse",
      catalog: "clickhouse",
      schema: "analytics",
      tableName: "analytics_sales",
    },
    selectFields: ["order_id", "status"],
    filter: {},
    paging: { page: 1, perPage: 2 },
    sorting: [{ field: "order_id", direction: "asc" }],
    fields: [
      { column: "order_id", name: "order_id", type: "Integer" },
      { column: "status", name: "status", type: "String" },
      { column: "created_at", name: "created_at", type: "DateTime" },
    ],
    schema: {
      type: "object",
      properties: { order_id: { type: "integer" }, status: { type: "string" } },
    },
    context: {},
    ...overrides,
  }
}

function dataRow(orderId: number, status: string, total: number) {
  return {
    __lakeql_record_present: true,
    __lakeql_total_records: total,
    order_id: orderId,
    status,
  }
}

describe("ClickHouse read path", () => {
  it("returns nodes, total count and page info", async () => {
    const client = createFakeClient([
      dataRow(1, "open", 5),
      dataRow(2, "shipped", 5),
    ])
    const result = await strategyFor(client).read<{
      order_id: number
      status: string
    }>(readInput())
    expect(result.totalCount).toBe(5)
    expect(result.nodes).toStrictEqual([
      { order_id: 1, status: "open" },
      { order_id: 2, status: "shipped" },
    ])
    expect(result.pageInfo).toMatchObject({
      currentPage: 1,
      hasNext: true,
      hasPrevious: false,
      maxPages: 3,
      nextPage: 2,
    })
    const sent = client.query.mock.calls[0]?.[0] as { format: string }
    expect(sent.format).toBe("JSONEachRow")
  })

  it("returns no nodes for an empty result", async () => {
    const client = createFakeClient([
      { __lakeql_record_present: null, __lakeql_total_records: 0 },
    ])
    const result = await strategyFor(client).read(readInput())
    expect(result.totalCount).toBe(0)
    expect(result.nodes).toStrictEqual([])
    expect(result.pageInfo.maxPages).toBe(0)
  })

  it("binds a Date filter as a UTC DateTime64 parameter", async () => {
    const client = createFakeClient([])
    await strategyFor(client).read(
      readInput({
        filter: { created_at: { gte: new Date("2026-07-01T00:00:00.000Z") } },
      })
    )
    const sent = client.query.mock.calls[0]?.[0] as {
      query: string
      query_params: Record<string, unknown>
    }
    expect(sent.query).toMatch(/\{p\d+:DateTime64\(3, 'UTC'\)\}/u)
    expect(Object.values(sent.query_params)).toContain(
      "2026-07-01 00:00:00.000"
    )
    expect(sent.query).not.toContain("2026-07-01")
  })

  it("passes the abort signal of the read to the client", async () => {
    const client = createFakeClient([])
    const controller = new AbortController()
    await strategyFor(client).read(readInput({ signal: controller.signal }))
    const sent = client.query.mock.calls[0]?.[0] as {
      abort_signal: AbortSignal
    }
    expect(sent.abort_signal).toBe(controller.signal)
  })
})

describe("ClickHouse read path with decimals", () => {
  const decimalFields = [
    { column: "order_id", name: "order_id", type: "Integer" },
    {
      column: "price",
      name: "price",
      type: "Decimal",
      precision: 10,
      scale: 2,
    },
  ] as DataSourceReadInput["fields"]
  const decimalSchema = {
    type: "object",
    properties: {
      order_id: { type: "integer" },
      price: { type: "string", format: "decimal", precision: 10, scale: 2 },
    },
  }
  const input = (overrides: Partial<DataSourceReadInput> = {}) =>
    readInput({
      fields: decimalFields,
      schema: decimalSchema,
      selectFields: ["order_id", "price"],
      ...overrides,
    })

  it("fills the scale up: ClickHouse trims trailing zeros", async () => {
    // Measured: Decimal64(2) with 1.50 arrives as "1.5", 0.00 as "0".
    const client = createFakeClient([
      { ...dataRow(1, "x", 3), price: "1.5" },
      { ...dataRow(2, "x", 3), price: "0" },
      { ...dataRow(3, "x", 3), price: "12345678901234567.89" },
    ])
    const result = await strategyFor(client).read<{ price: string }>(input())
    expect(result.nodes.map((node) => node.price)).toStrictEqual([
      "1.50",
      "0.00",
      "12345678901234567.89",
    ])
  })

  it("rejects a decimal that arrives as a number", async () => {
    const client = createFakeClient([{ ...dataRow(1, "x", 1), price: 1.5 }])
    await expect(strategyFor(client).read(input())).rejects.toThrow(
      /field "price" is a Decimal field/u
    )
  })

  it("binds a decimal filter as Decimal(P, S) with the text as the value", async () => {
    const client = createFakeClient([])
    await strategyFor(client).read(
      input({ filter: { price: { eq: DecimalValue.parse("1.55") } } })
    )
    const sent = client.query.mock.calls[0]?.[0] as {
      query: string
      query_params: Record<string, unknown>
    }
    expect(sent.query).toContain("{p1:Decimal(3, 2)}")
    expect(Object.values(sent.query_params)).toContain("1.55")
  })
})
/** A row as the JSON reviver of the client delivers it. */
function parsedRow(text: string): Record<string, unknown> {
  return parseClickHouseJson(text) as Record<string, unknown>
}

describe("ClickHouse read path with 64-bit integers", () => {
  const wideFields = [
    { column: "id", name: "id", type: "BigInt" },
    { column: "small", name: "small", type: "UnsignedInteger" },
    { column: "plain", name: "plain", type: "Integer" },
  ]
  const wideSchema = {
    type: "object",
    properties: {
      id: { type: "integer", format: "bigint" },
      small: { type: "integer", format: "uint", minimum: 0 },
      plain: { type: "integer" },
    },
  }

  it("returns UInt64, Int64 and Int128 values above 2^53 as exact strings", async () => {
    const client = createFakeClient([
      parsedRow(
        '{"__lakeql_record_present":true,"__lakeql_total_records":2,"id":18446744073709551615,"small":4294967295,"plain":7}'
      ),
      parsedRow(
        '{"__lakeql_record_present":true,"__lakeql_total_records":2,"id":170141183460469231731687303715884105727,"small":0,"plain":-7}'
      ),
    ])
    const result = await strategyFor(client).read(
      readInput({
        selectFields: ["id", "small", "plain"],
        fields: wideFields,
        schema: wideSchema,
        sorting: [{ field: "id", direction: "asc" }],
      } as never)
    )

    expect(result.nodes).toStrictEqual([
      { id: "18446744073709551615", small: 4_294_967_295, plain: 7 },
      {
        id: "170141183460469231731687303715884105727",
        small: 0,
        plain: -7,
      },
    ])
  })

  it("fails for a value above 2^53 in an Integer field and names the field", async () => {
    const client = createFakeClient([
      parsedRow(
        '{"__lakeql_record_present":true,"__lakeql_total_records":1,"id":1,"small":1,"plain":9007199254740993}'
      ),
    ])

    await expect(
      strategyFor(client).read(
        readInput({
          selectFields: ["id", "small", "plain"],
          fields: wideFields,
          schema: wideSchema,
          sorting: [{ field: "id", direction: "asc" }],
        } as never)
      )
    ).rejects.toThrow(/Field "plain"/u)
  })

  it("binds a UInt64 maximum filter as a decimal string of type Int128", async () => {
    const client = createFakeClient([])
    await strategyFor(client).read(
      readInput({
        selectFields: ["id"],
        fields: wideFields,
        schema: wideSchema,
        sorting: [{ field: "id", direction: "asc" }],
        filter: { id: { eq: 18_446_744_073_709_551_615n } },
      } as never)
    )
    const sent = client.query.mock.calls[0]?.[0] as {
      query: string
      query_params: Record<string, unknown>
    }

    expect(sent.query).toMatch(/\{p\d+:Int128\}/u)
    expect(Object.values(sent.query_params)).toContain("18446744073709551615")
  })

  it("binds a filter above Int128 as Int256 and above Int256 as UInt256", async () => {
    const client = createFakeClient([])
    await strategyFor(client).read(
      readInput({
        selectFields: ["id"],
        fields: wideFields,
        schema: wideSchema,
        sorting: [{ field: "id", direction: "asc" }],
        filter: { id: { in: [2n ** 200n, 2n ** 255n] } },
      } as never)
    )
    const sent = client.query.mock.calls[0]?.[0] as { query: string }

    expect(sent.query).toContain(":Int256}")
    expect(sent.query).toContain(":UInt256}")
  })

  it("rejects a filter value above UInt256 before the query", async () => {
    const client = createFakeClient([])

    await expect(
      strategyFor(client).read(
        readInput({
          selectFields: ["id"],
          fields: wideFields,
          schema: wideSchema,
          sorting: [{ field: "id", direction: "asc" }],
          filter: { id: { eq: 2n ** 256n } },
        } as never)
      )
    ).rejects.toThrow(/outside the range of every ClickHouse integer type/u)
    expect(client.query).not.toHaveBeenCalled()
  })
})
