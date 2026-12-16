import { DecimalValue } from "@lakeql/datasource"
import type { DataSourceReadInput } from "@lakeql/datasource"
import type { FabricClient } from "@lakeql/fabric-client"
import { createSqlReadStrategy } from "@lakeql/sql-read-strategy"
import { describe, expect, it, vi } from "vitest"

import { FabricDataSource } from "../src/adapter"
import { fabricDialect } from "../src/dialect"
import { fabricResponseNormalizer } from "../src/normalizer"

interface CapturedQuery {
  sql: string
  parameters?: readonly unknown[]
}

/** A fake client whose `query` records the call and returns the rows. */
function harness(rows: Record<string, unknown>[]) {
  const calls: CapturedQuery[] = []
  const query = vi.fn<(props: CapturedQuery) => Promise<unknown[]>>((props) => {
    calls.push(props)
    return Promise.resolve(rows)
  })
  const client = {
    query,
    close: vi.fn<() => Promise<void>>(),
  } as unknown as FabricClient
  const strategy = createSqlReadStrategy({
    dataSource: new FabricDataSource(client, "fabric"),
    resolveAuth: async () => ({}),
    dialect: fabricDialect,
    normalizer: fabricResponseNormalizer,
  })

  return { calls, strategy }
}

function readInput(overrides: Record<string, unknown> = {}) {
  return {
    sourceConfig: {
      dataSource: "fabric",
      adapter: "fabric",
      catalog: "lake",
      schema: "dbo",
      tableName: "events",
    },
    selectFields: ["id", "plain"],
    filter: {},
    paging: { page: 1, perPage: 10 },
    sorting: [{ field: "id", direction: "asc" }],
    fields: [
      { name: "id", column: "id", type: "BigInt" },
      { name: "plain", column: "plain", type: "Integer" },
    ],
    schema: {
      type: "object",
      properties: {
        id: { type: "integer", format: "bigint" },
        plain: { type: "integer" },
      },
    },
    context: {},
    ...overrides,
  } as unknown as DataSourceReadInput
}

function dataRow(values: Record<string, unknown>) {
  return {
    __lakeql_record_present: 1,
    __lakeql_total_records: 1,
    ...values,
  }
}

describe("Fabric read path with bigint columns", () => {
  it("accepts a digit string above 2^53 for a BigInt field (the TDS driver returns bigint as a string)", async () => {
    const { strategy } = harness([
      dataRow({ id: "9223372036854775807", plain: 7 }),
    ])
    const result = await strategy.read(readInput())

    expect(result.nodes).toStrictEqual([
      { id: "9223372036854775807", plain: 7 },
    ])
  })

  it("accepts a bigint value above 2^53 for a BigInt field", async () => {
    const { strategy } = harness([
      dataRow({ id: 18_446_744_073_709_551_615n, plain: 7 }),
    ])
    const result = await strategy.read(readInput())

    expect(result.nodes[0]).toMatchObject({ id: "18446744073709551615" })
  })

  it("rejects a text that is not an integer in a BigInt field and names it", async () => {
    const { strategy } = harness([dataRow({ id: "12abc", plain: 7 })])

    await expect(strategy.read(readInput())).rejects.toThrow(/field "id"/u)
  })

  it("binds a bigint filter as a decimal string cast to bigint", async () => {
    const { strategy, calls } = harness([dataRow({ id: "1", plain: 7 })])
    await strategy.read(
      readInput({ filter: { id: { eq: 9_223_372_036_854_775_807n } } })
    )

    expect(calls[0]?.sql).toContain("cast(@1 as bigint)")
    expect(calls[0]?.parameters).toContain("9223372036854775807")
    expect(calls[0]?.parameters).not.toContain(9_223_372_036_854_775_807n)
  })

  it("binds a number filter without a cast", async () => {
    const { strategy, calls } = harness([dataRow({ id: "1", plain: 7 })])
    await strategy.read(readInput({ filter: { plain: { eq: 2_147_483_648 } } }))

    expect(calls[0]?.sql).not.toContain("cast(")
    expect(calls[0]?.parameters).toContain(2_147_483_648)
  })

  it.each([2n ** 63n, -(2n ** 63n) - 1n])(
    "rejects the bigint filter %s outside the bigint range before the query",
    async (value) => {
      const { strategy, calls } = harness([])

      await expect(
        strategy.read(readInput({ filter: { id: { eq: value } } }))
      ).rejects.toThrow(/outside the Fabric bigint range/u)
      expect(calls).toHaveLength(0)
    }
  )
})
describe("Fabric read path with decimal columns (not checked against a real Fabric)", () => {
  const decimalFields = [
    { name: "id", column: "id", type: "Integer" },
    {
      name: "price",
      column: "price",
      type: "Decimal",
      precision: 10,
      scale: 2,
    },
    { name: "cost", column: "cost", type: "Decimal", precision: 10, scale: 2 },
  ]
  const decimalSchema = {
    type: "object",
    properties: {
      id: { type: "integer" },
      price: { type: "string", format: "decimal", precision: 10, scale: 2 },
      cost: { type: "string", format: "decimal", precision: 10, scale: 2 },
    },
  }
  function decimalInput(overrides: Record<string, unknown> = {}) {
    return readInput({
      fields: decimalFields,
      schema: decimalSchema,
      selectFields: ["id", "price"],
      sorting: [{ field: "id", direction: "asc" }],
      ...overrides,
    })
  }

  it("selects a decimal as text under the alias and renames it back", async () => {
    const { strategy, calls } = harness([
      dataRow({ id: 1, __lakeql_d_price: "1.5" }),
    ])
    const result = await strategy.read(decimalInput())
    expect(calls[0]?.sql).toContain(
      'CAST("price" AS varchar(42)) as "__lakeql_d_price"'
    )
    // Every schema property is returned; an unselected one is null.
    expect(result.nodes).toStrictEqual([{ id: 1, price: "1.50", cost: null }])
  })

  it("reads a sort on a decimal that is not selected without failing", async () => {
    // The query keeps the raw column for ORDER BY and adds the text alias, so
    // the row carries a JS number and the text. The text wins.
    const { strategy, calls } = harness([
      dataRow({
        id: 1,
        cost: 2.5,
        __lakeql_d_cost: "2.5",
        __lakeql_d_price: "1.5",
      }),
    ])
    const result = await strategy.read(
      decimalInput({ sorting: [{ field: "cost", direction: "desc" }] })
    )
    expect(calls[0]?.sql).toContain('"cost" as "cost"')
    expect(calls[0]?.sql).toContain('as "__lakeql_d_cost"')
    expect(result.nodes).toStrictEqual([{ id: 1, price: "1.50", cost: "2.50" }])
  })

  it("fails when a driver hands a decimal over as a number", async () => {
    const { strategy } = harness([dataRow({ id: 1, price: 1.5 })])
    await expect(strategy.read(decimalInput())).rejects.toThrow(
      /field "price" is a Decimal field/u
    )
  })

  it("binds a decimal filter as text cast to decimal(P,S) from its digits", async () => {
    const { strategy, calls } = harness([
      dataRow({ id: 1, __lakeql_d_price: "1.5" }),
    ])
    await strategy.read(
      decimalInput({ filter: { price: { gt: DecimalValue.parse("-0.05") } } })
    )
    expect(calls[0]?.sql).toContain("cast(@1 as decimal(2,2))")
    expect(calls[0]?.parameters).toContain("-0.05")
  })

  it("rejects a decimal filter above 38 digits before the query", async () => {
    const { strategy, calls } = harness([])
    await expect(
      strategy.read(
        decimalInput({
          filter: { price: { eq: DecimalValue.parse("1".repeat(39)) } },
        })
      )
    ).rejects.toThrow(/at most 38 digits/u)
    expect(calls).toHaveLength(0)
  })
})
