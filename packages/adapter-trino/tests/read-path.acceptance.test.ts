// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/max-expects
import type { DataSourceReadInput } from "@lakeql/datasource"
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
 * Tests that describe 2.0 behavior are marked `it.fails` until the phase that
 * delivers them; that phase removes the marker. The input uses the 2.0 field
 * map (`fields`), which does not exist in the 1.x read input yet.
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

/**
 * The 1.x read input the generated code passes today: a flat API name → column
 * map across all levels and the raw names of `DateTime` fields. Phase 3
 * removes this helper together with the `it.fails` markers; it keeps the
 * expected failures below about behavior instead of a missing input key.
 */
function legacyInput(nodes: FieldNode[]) {
  const transformFields: Record<string, string> = {}
  const dateFields: string[] = []
  const visit = (level: FieldNode[]) => {
    for (const node of level) {
      if (node.name !== node.column) {
        transformFields[node.name] = node.column
      }
      if (node.type === "DateTime") {
        dateFields.push(node.column)
      }
      if (node.children) {
        visit(node.children)
      }
    }
  }
  visit(nodes)
  return { transformFields, dateFields }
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
 * given columns and values, preceded by the CTE's `total_records` column.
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
        column("total_records", "bigint"),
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
        sorting: [],
        schema,
        context: {},
        fields,
        ...legacyInput(fields),
        ...input,
      } as unknown as DataSourceReadInput),
    sql: () => String(query.mock.calls[0]?.[0].sql),
  }
}

describe("read path with transformed columns", () => {
  it.fails("maps a transformed root column to its API name", async () => {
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

  it.fails("maps a nested Object delivered as a positional ROW", async () => {
    const h = harness(
      [column("shipping", "row(...)", shippingSignature)],
      [["Main Street", "Berlin"]]
    )

    const { nodes } = await h.read({ selectFields: ["shipping"] })

    expect(nodes[0]).toMatchObject({
      shipping: { street_name: "Main Street", city: "Berlin" },
    })
  })

  it.fails("maps an Array of Object delivered as positional ROW values", async () => {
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

describe("read path with date columns", () => {
  it.fails("converts a DateTime column with a space and a hyphen through a quoted identifier", async () => {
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

  it.fails("leaves a Date column unconverted", async () => {
    const h = harness([column("Order.Date", "date")], ["2026-01-02"])

    const { nodes } = await h.read({ selectFields: ["order_date"] })

    expect(h.sql()).not.toContain("to_unixtime")
    expect(nodes[0]).toMatchObject({ order_date: "2026-01-02" })
  })
})

describe("read path sorting", () => {
  it.fails("sorts on a column containing a dot as one quoted identifier", async () => {
    const h = harness([column("Order.Date", "date")], ["2026-01-02"])

    await h.read({
      selectFields: ["order_date"],
      sorting: [{ field: "order_date", direction: "asc" }],
    })

    expect(h.sql()).toMatch(/order by\s+"Order\.Date"\s+asc/iu)
  })

  it.fails("sorts on a column containing a space", async () => {
    const h = harness([column("Region Code", "varchar")], ["EU"])

    await h.read({
      selectFields: ["region"],
      sorting: [{ field: "region", direction: "desc" }],
    })

    expect(h.sql()).toMatch(/order by\s+"Region Code"\s+desc/iu)
  })
})

describe("how nested values arrive today", () => {
  /** Today's read input: a flat name map and a date list, no field map. */
  const todayInput = {
    fields: undefined,
    transformFields: {},
    dateFields: [] as string[],
  }

  it("passes a nested ROW through as a positional array (no field names)", async () => {
    const h = harness(
      [column("shipping", "row(...)", shippingSignature)],
      [["Main Street", "Berlin"]]
    )

    const { nodes } = await h.read({
      ...todayInput,
      selectFields: ["shipping"],
      schema: {
        type: "object",
        properties: { shipping: { type: "object", properties: {} } },
      },
    })

    expect(nodes[0]).toMatchObject({ shipping: ["Main Street", "Berlin"] })
  })

  it("keeps a nested DateTime as the raw Trino timestamp string (not converted)", async () => {
    // Object values are not what Trino delivers today; this records what the
    // transformer does with a nested DateTime once an object reaches it:
    // date conversion applies to top-level columns only (OQ2: known limitation).
    const h = harness(
      [column("shipping", "row(...)", shippingSignature)],
      [{ delivered_at: "2026-01-02 03:04:05.123" }]
    )

    const { nodes } = await h.read({
      ...todayInput,
      selectFields: ["shipping"],
      schema: {
        type: "object",
        properties: {
          shipping: {
            type: "object",
            properties: {
              delivered_at: { format: "date-time", type: "string" },
            },
          },
        },
      },
    })

    expect(nodes[0]).toMatchObject({
      shipping: { delivered_at: "2026-01-02 03:04:05.123" },
    })
  })
})
