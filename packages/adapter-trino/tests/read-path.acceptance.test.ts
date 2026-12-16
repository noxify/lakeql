// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/max-expects
import type { DataSourceReadInput, EndpointFieldNode } from "@lakeql/datasource"
import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import { createSqlReadStrategy } from "@lakeql/sql-read-strategy"
import type { Column, TrinoClient } from "@lakeql/trino-client"
import { describe, expect, it, vi } from "vitest"

import { TrinoDataSource } from "../src/adapter"
import { trinoDialect } from "../src/dialect"
import { trinoResponseNormalizer } from "../src/normalizer"

/**
 * Acceptance tests for the LakeQL 2.0 read path, written against today's code.
 *
 * The real read strategy, Trino dialect, Trino normalizer and `TrinoDataSource`
 * run against a fake Trino client that answers like the wire protocol does:
 * rows are positional arrays, nested `ROW` values are positional arrays too,
 * and field names exist only in the column's `typeSignature` (verified against
 * a local Trino with the Hive connector; Hive stores them in lower case).
 *
 * The input carries the 2.0 field map (`fields`).
 */

interface FieldNode {
  name: string
  column: string
  type: string
  children?: FieldNode[]
}

const fields: FieldNode[] = [
  { name: "order_id", column: "order_id", type: "Integer" },
  { name: "order_line", column: "Order-Line", type: "String" },
  { name: "region", column: "Region Code", type: "String" },
  { name: "order_date", column: "Order.Date", type: "Date" },
  { name: "event_time", column: "Event Time", type: "DateTime" },
  { name: "created_at", column: "Created-At", type: "DateTime" },
  {
    name: "shipping",
    column: "shipping",
    type: "Object",
    children: [
      { name: "street_name", column: "Street Name", type: "String" },
      { name: "city", column: "city", type: "String" },
    ],
  },
  {
    name: "items",
    column: "items",
    type: "Array",
    children: [
      { name: "sku_code", column: "Sku Code", type: "String" },
      { name: "quantity", column: "quantity", type: "Integer" },
    ],
  },
]

/** JSON Schema keyed by the real columns, as the strategy receives it. */
const schema = {
  type: "object",
  properties: {
    order_id: { type: "integer" },
    "Order-Line": { type: "string" },
    "Region Code": { type: "string" },
    "Order.Date": { format: "date", type: "string" },
    "Event Time": { format: "date-time", type: "string" },
    "Created-At": { format: "date-time", type: "string" },
    shipping: {
      type: "object",
      properties: {
        "Street Name": { type: "string" },
        city: { type: "string" },
      },
    },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          "Sku Code": { type: "string" },
          quantity: { type: "integer" },
        },
      },
    },
  },
}

/** Wire-format `typeSignature` for `row(...)` with lower-case field names. */
function rowSignature(names: [string, string][]) {
  return {
    rawType: "row",
    arguments: names.map(([fieldName, rawType]) => ({
      kind: "NAMED_TYPE",
      value: {
        fieldName: { name: fieldName },
        typeSignature: { rawType, arguments: [] },
      },
    })),
  }
}

const shippingSignature = rowSignature([
  ["street name", "varchar"],
  ["city", "varchar"],
])

const shippingTimestampSignature = rowSignature([["delivered at", "timestamp"]])
const itemsSignature = {
  rawType: "array",
  arguments: [
    {
      kind: "TYPE",
      value: rowSignature([
        ["sku code", "varchar"],
        ["quantity", "integer"],
      ]),
    },
  ],
}

function column(name: string, type: string, typeSignature?: unknown): Column {
  return { name, type, typeSignature } as Column
}

interface Harness {
  read: (
    input: Partial<DataSourceReadInput> & Record<string, unknown>
  ) => Promise<{
    nodes: Record<string, unknown>[]
  }>
  sql: () => string
}

/**
 * Builds a read strategy over a fake client that returns one data row with the
 * given columns and values, preceded by the CTE's `__lakeql_total_records` column.
 */
function harness(columns: Column[], values: unknown[]): Harness {
  const query = vi.fn(
    async ({
      transform,
    }: {
      sql: string
      transform: (row: unknown[], columns: Column[]) => unknown
    }) => {
      const all = [
        column("__lakeql_total_records", "bigint"),
        ...columns,
        column("__lakeql_record_present", "boolean"),
      ]
      return [transform([1, ...values, true], all)]
    }
  )
  const client = { query } as unknown as TrinoClient
  const dataSource = new TrinoDataSource(client, "warehouse")
  const strategy = createSqlReadStrategy({
    dataSource,
    resolveAuth: async () => ({}),
    dialect: trinoDialect,
    normalizer: trinoResponseNormalizer,
  })
  return {
    read: async (input) =>
      strategy.read({
        sourceConfig: {
          dataSource: "warehouse",
          adapter: "trino",
          catalog: "hive",
          schema: "analytics_sales",
          tableName: "order_line_items",
        },
        selectFields: [],
        filter: {},
        paging: { page: 1, perPage: 10 },
        sorting: [
          {
            field: ((input.fields as FieldNode[] | undefined) ?? fields)[0]
              ?.name,
            direction: "asc",
          },
        ],
        schema,
        context: {},
        fields,
        ...input,
      } as unknown as DataSourceReadInput),
    sql: () => String(query.mock.calls[0]?.[0].sql),
  }
}

describe("read path with transformed columns", () => {
  it("maps a transformed root column to its API name", async () => {
    const h = harness([column("Order-Line", "varchar")], ["A-1"])

    const { nodes } = await h.read({ selectFields: ["order_line"] })

    expect(h.sql()).toContain(String.raw`"Order-Line"`)
    expect(nodes[0]).toMatchObject({ order_line: "A-1" })
    expect(nodes[0]).not.toHaveProperty("Order-Line")
  })

  it("filters on the quoted column of a transformed field", async () => {
    const h = harness([column("Region Code", "varchar")], ["EU"])

    await h.read({
      selectFields: ["region"],
      filter: { region: { eq: "EU" } },
    })

    expect(h.sql()).toMatch(/where\s+"Region Code"\s+=/u)
  })

  it("maps a nested Object delivered as a positional ROW", async () => {
    const h = harness(
      [column("shipping", "row(...)", shippingSignature)],
      [["Main Street", "Berlin"]]
    )

    const { nodes } = await h.read({ selectFields: ["shipping"] })

    expect(nodes[0]).toMatchObject({
      shipping: { street_name: "Main Street", city: "Berlin" },
    })
  })

  it("maps an Array of Object delivered as positional ROW values", async () => {
    const h = harness(
      [column("items", "array(row(...))", itemsSignature)],
      [
        [
          ["SKU 1", 2],
          ["SKU 2", 3],
        ],
      ]
    )

    const { nodes } = await h.read({ selectFields: ["items"] })

    expect(nodes[0]).toMatchObject({
      items: [
        { sku_code: "SKU 1", quantity: 2 },
        { sku_code: "SKU 2", quantity: 3 },
      ],
    })
  })
})

describe("read path with 64-bit integers", () => {
  const wide: EndpointFieldNode[] = [
    { name: "id", column: "id", type: "BigInt" },
    { name: "count", column: "count", type: "UnsignedInteger" },
    { name: "plain", column: "plain", type: "Integer" },
    { name: "ratio", column: "ratio", type: "Float" },
  ]
  const wideSchema = {
    type: "object",
    properties: {
      id: { type: "integer", format: "bigint" },
      count: { type: "integer", format: "uint", minimum: 0 },
      plain: { type: "integer" },
      ratio: { type: "number" },
    },
  }

  it("returns a bigint above 2^53 as an exact string", async () => {
    const h = harness(
      [
        column("id", "bigint"),
        column("count", "bigint"),
        column("plain", "integer"),
        column("ratio", "double"),
      ],
      [9_223_372_036_854_775_807n, 4_294_967_295, 7, 1.5]
    )
    const { nodes } = await h.read({
      fields: wide,
      schema: wideSchema,
      selectFields: ["id", "count", "plain", "ratio"],
      sorting: [{ field: "id", direction: "asc" }],
    })

    expect(nodes[0]).toStrictEqual({
      id: "9223372036854775807",
      count: 4_294_967_295,
      plain: 7,
      ratio: 1.5,
    })
  })

  it("rounds a bigint in a Float field (a double the client read as an integer)", async () => {
    const h = harness([column("ratio", "double")], [9_007_199_254_740_993n])
    const { nodes } = await h.read({
      fields: [wide[3] as EndpointFieldNode],
      schema: {
        type: "object",
        properties: { ratio: { type: "number" } },
      },
      selectFields: ["ratio"],
      sorting: [{ field: "ratio", direction: "asc" }],
    })

    expect(nodes[0]).toStrictEqual({ ratio: 9_007_199_254_740_992 })
  })

  it("fails for a bigint in an Integer field and names the field", async () => {
    const h = harness([column("plain", "bigint")], [9_007_199_254_740_993n])

    await expect(
      h.read({
        fields: [wide[2] as EndpointFieldNode],
        schema: {
          type: "object",
          properties: { plain: { type: "integer" } },
        },
        selectFields: ["plain"],
        sorting: [{ field: "plain", direction: "asc" }],
      })
    ).rejects.toThrow(/Field "plain"/u)
  })

  it("sends a bigint filter as an exact cast literal", async () => {
    const h = harness([column("id", "bigint")], [1n])
    await h.read({
      fields: [wide[0] as EndpointFieldNode],
      schema: {
        type: "object",
        properties: { id: { type: "integer", format: "bigint" } },
      },
      selectFields: ["id"],
      filter: { id: { eq: 9_223_372_036_854_775_807n } },
      sorting: [{ field: "id", direction: "asc" }],
    })

    expect(h.sql()).toContain("CAST(9223372036854775807 AS bigint)")
  })
})

describe("read path with decimals", () => {
  const priced: EndpointFieldNode[] = [
    {
      name: "price",
      column: "price",
      type: "Decimal",
      precision: 38,
      scale: 2,
    },
    { name: "tax", column: "tax", type: "Decimal", precision: 10, scale: 4 },
  ]
  const pricedSchema = {
    type: "object",
    properties: {
      price: { type: "string", format: "decimal", precision: 38, scale: 2 },
      tax: { type: "string", format: "decimal", precision: 10, scale: 4 },
    },
  }

  it("returns the text Trino sends, exactly, without rounding", async () => {
    // Measured against Trino: a decimal arrives as a string with the scale.
    const h = harness(
      [column("price", "decimal(38, 2)"), column("tax", "decimal(10, 4)")],
      ["12345678901234567.89", "0.0500"]
    )
    const { nodes } = await h.read({
      fields: priced,
      schema: pricedSchema,
      selectFields: ["price", "tax"],
      sorting: [{ field: "price", direction: "asc" }],
    })

    expect(nodes[0]).toStrictEqual({
      price: "12345678901234567.89",
      tax: "0.0500",
    })
  })

  it("rejects a decimal that arrives as a number", async () => {
    const h = harness([column("price", "decimal(38, 2)")], [12.5])

    await expect(
      h.read({
        fields: [priced[0] as EndpointFieldNode],
        schema: {
          type: "object",
          properties: { price: pricedSchema.properties.price },
        },
        selectFields: ["price"],
        sorting: [{ field: "price", direction: "asc" }],
      })
    ).rejects.toThrow(/field "price" is a Decimal field/u)
  })

  it("sends a decimal filter as an exact DECIMAL literal", async () => {
    const h = harness([column("price", "decimal(38, 2)")], ["1.00"])
    await h.read({
      fields: [priced[0] as EndpointFieldNode],
      schema: {
        type: "object",
        properties: { price: pricedSchema.properties.price },
      },
      selectFields: ["price"],
      filter: { price: { gt: DecimalValue.parse("-0.05") } },
      sorting: [{ field: "price", direction: "asc" }],
    })

    expect(h.sql()).toContain("DECIMAL '-0.05'")
  })
})

describe("read path with date columns", () => {
  it("converts a DateTime column with a space and a hyphen through a quoted identifier", async () => {
    const h = harness(
      [column("Event Time", "double"), column("Created-At", "double")],
      [1_767_323_045.123, 1_767_323_046]
    )

    const { nodes } = await h.read({
      selectFields: ["event_time", "created_at"],
    })

    expect(h.sql()).toContain(String.raw`to_unixtime("Event Time")`)
    expect(h.sql()).toContain(String.raw`to_unixtime("Created-At")`)
    expect(nodes[0]).toMatchObject({
      event_time: 1_767_323_045_123,
      created_at: 1_767_323_046_000,
    })
  })

  it("leaves a Date column unconverted", async () => {
    const h = harness([column("Order.Date", "date")], ["2026-01-02"])

    const { nodes } = await h.read({ selectFields: ["order_date"] })

    expect(h.sql()).not.toContain("to_unixtime")
    expect(nodes[0]).toMatchObject({ order_date: "2026-01-02" })
  })
})

describe("read path sorting", () => {
  it("rejects an empty sorting with a 400 validation error on sorting", async () => {
    const h = harness([column("Region Code", "varchar")], ["EU"])
    const error = await h
      .read({ selectFields: ["region"], sorting: [] })
      .catch((error_: unknown) => error_)
    expect(error).toBeInstanceOf(DataSourceValidationError)
    expect((error as DataSourceValidationError).field).toBe("sorting")
  })

  it("sorts on a column containing a dot as one quoted identifier", async () => {
    const h = harness([column("Order.Date", "date")], ["2026-01-02"])

    await h.read({
      selectFields: ["order_date"],
      sorting: [{ field: "order_date", direction: "asc" }],
    })

    expect(h.sql()).toMatch(/order by\s+"Order\.Date"\s+asc/iu)
  })

  it("sorts on a column containing a space", async () => {
    const h = harness([column("Region Code", "varchar")], ["EU"])

    await h.read({
      selectFields: ["region"],
      sorting: [{ field: "region", direction: "desc" }],
    })

    expect(h.sql()).toMatch(/order by\s+"Region Code"\s+desc/iu)
  })
})

describe("nested values", () => {
  it("delivers a nested DateTime as an ISO UTC string the DateTime scalar accepts", async () => {
    // Root DateTime columns go through to_unixtime in SQL; a nested timestamp
    // arrives as Trino's text and the row zipper converts it to ISO.
    const h = harness(
      [column("shipping", "row(...)", shippingTimestampSignature)],
      [["2026-01-02 03:04:05.123"]]
    )
    const { nodes } = await h.read({
      selectFields: ["shipping"],
      fields: [
        {
          name: "shipping",
          column: "shipping",
          type: "Object",
          children: [
            { name: "delivered_at", column: "Delivered At", type: "DateTime" },
          ],
        },
      ],
      schema: {
        type: "object",
        properties: {
          shipping: {
            type: "object",
            properties: {
              "Delivered At": { format: "date-time", type: "string" },
            },
          },
        },
      },
    })
    expect(nodes[0]).toMatchObject({
      shipping: { delivered_at: "2026-01-02T03:04:05.123Z" },
    })
  })

  it("keeps a ROW value that already arrives as an object", async () => {
    const h = harness(
      [column("shipping", "row(...)", shippingSignature)],
      [{ "street name": "Main Street", city: "Berlin" }]
    )
    const { nodes } = await h.read({ selectFields: ["shipping"] })
    expect(nodes[0]).toMatchObject({
      shipping: { street_name: "Main Street", city: "Berlin" },
    })
  })
})
