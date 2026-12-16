import type { DataSourceReadInput } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { ClickHouseDataSource, clickhouseAdapterFactory } from "../src/adapter"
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
