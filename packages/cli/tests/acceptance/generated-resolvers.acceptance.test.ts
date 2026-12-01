// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/max-expects
// The mocked modules are not dependencies of this package, so they cannot be dynamic imports.
// oxlint-disable vitest/prefer-import-in-mock
// Field map nodes may carry optional keys; toEqual keeps the expectation about the contract.
// oxlint-disable vitest/prefer-strict-equal
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

import type { EndpointDefinitionFormat } from "@/pipeline/schema"

import {
  captureReadInput,
  captureWriteInput,
  generateAndLoad,
} from "../support/generated-surface"
import type { GeneratedEndpoint } from "../support/generated-surface"

/**
 * Acceptance tests for the LakeQL 2.0 endpoint contract, written against
 * today's code before any production change.
 *
 * The generated `query-schema.ts` and `mutation-schema.ts` are executed for
 * real: `@lakeql/api` is replaced by a recording builder, so the test sees
 * exactly what the generated resolvers hand to the read and write strategies.
 * Each test describes the 2.0 behavior of the generated read and mutation
 * resolvers.
 */

vi.mock("@lakeql/api/builder", async () => {
  const { apiBuilderModule } = await import("../support/recording-builder")
  return apiBuilderModule
})

vi.mock("@lakeql/api/helpers", async () => {
  const { apiHelpersModule } = await import("../support/recording-builder")
  return apiHelpersModule
})

vi.mock("@lakeql/query-builder", async () => {
  const { queryBuilderModule } = await import("../support/recording-builder")
  return queryBuilderModule
})

vi.mock(import("@/commands/create-registry"), () => ({
  runConfigRegistryGeneration: vi.fn().mockResolvedValue(undefined),
  default: vi.fn(),
}))

/**
 * Table with a transformed column at root, a nested `Object`, an `Array` of
 * `Object`, `DateTime` columns with `-` and a space, a partition on a
 * transformed column and an auto-fill field that carries a `column`.
 */
const definition = {
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  mutation: {
    loadStrategy: "append",
    basePath: "warehouse/order_line_items",
    partitioning: "order_date:year/region",
  },
  fields: [
    { name: "order_id", type: "Integer" },
    { name: "order_line", type: "String", column: "Order-Line" },
    { name: "region", type: "String", column: "Region Code" },
    { name: "order_date", type: "DateTime", column: "Order-Date" },
    { name: "event_time", type: "DateTime", column: "Event Time" },
    { name: "note", type: "String", options: { required: false } },
    {
      name: "shipping",
      type: "Object",
      options: { required: false },
      fields: [
        { name: "street_name", type: "String", column: "Street-Name" },
        { name: "city", type: "String", options: { required: false } },
      ],
    },
    {
      name: "items",
      type: "Array",
      options: { required: false },
      items: {
        type: "Object",
        fields: [
          { name: "sku_code", type: "String", column: "Sku Code" },
          { name: "quantity", type: "Integer" },
        ],
      },
    },
    {
      name: "loaded_at",
      type: "DateTime",
      column: "Loaded-At",
      options: { autoFill: "write_timestamp" },
    },
  ],
} satisfies EndpointDefinitionFormat

/** What `endpointFieldMap` must produce for {@link definition}. */
const expectedFieldMap = [
  { name: "order_id", column: "order_id", type: "Integer" },
  { name: "order_line", column: "Order-Line", type: "String" },
  { name: "region", column: "Region Code", type: "String" },
  { name: "order_date", column: "Order-Date", type: "DateTime" },
  { name: "event_time", column: "Event Time", type: "DateTime" },
  { name: "note", column: "note", type: "String" },
  {
    name: "shipping",
    column: "shipping",
    type: "Object",
    children: [
      { name: "street_name", column: "Street-Name", type: "String" },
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
  { name: "loaded_at", column: "Loaded-At", type: "DateTime" },
  { name: "loaded_at_year", column: "Loaded-At_year", type: "Integer" },
  { name: "loaded_at_month", column: "Loaded-At_month", type: "Integer" },
]

/** The JSON Schema over the real columns, as the strategies must receive it. */
const expectedJsonSchema = {
  $schema: "https://json-schema.org/draft-07/schema#",
  additionalProperties: false,
  type: "object",
  properties: {
    order_id: { type: "integer" },
    "Order-Line": { type: "string" },
    "Region Code": { type: "string" },
    "Order-Date": { format: "date-time", type: "string" },
    "Event Time": { format: "date-time", type: "string" },
    note: { type: "string" },
    shipping: {
      additionalProperties: false,
      type: "object",
      properties: {
        "Street-Name": { type: "string" },
        city: { type: "string" },
      },
    },
    items: {
      type: "array",
      items: {
        additionalProperties: false,
        type: "object",
        properties: {
          "Sku Code": { type: "string" },
          quantity: { type: "integer" },
        },
      },
    },
    "Loaded-At": { format: "date-time", type: "string" },
    "Loaded-At_year": { type: "integer" },
    "Loaded-At_month": { type: "integer" },
  },
}

describe("generated endpoint code", () => {
  let endpoint: GeneratedEndpoint

  beforeAll(async () => {
    endpoint = await generateAndLoad(definition, import.meta.dirname)
  })

  afterAll(async () => {
    await endpoint.dispose()
  })

  const runRead = () =>
    captureReadInput(
      endpoint,
      ["order_id", "order_line", "order_date"],
      [{ field: "order_line", direction: "asc" }]
    )

  describe("generated read resolver", () => {
    it("passes the field map instead of transformFields and dateFields", async () => {
      const input = await runRead()

      expect(input.fields).toEqual(expectedFieldMap)
      expect(input).not.toHaveProperty("transformFields")
      expect(input).not.toHaveProperty("dateFields")
    })

    it("passes the JSON Schema keyed by the real columns", async () => {
      const input = await runRead()

      expect(input.schema).toEqual(expectedJsonSchema)
    })
  })

  describe("generated mutation resolver", () => {
    const apiRecord = {
      order_id: 1,
      order_line: "A-1",
      region: "EU",
      order_date: "2026-01-02T03:04:05.000Z",
      event_time: "2026-01-02T03:04:05.000Z",
      shipping: { street_name: "Main Street" },
      items: [{ sku_code: "SKU 1", quantity: 2 }],
    }

    it("maps API names to columns at every level", async () => {
      const input = await captureWriteInput(endpoint, [apiRecord])

      expect(input.records).toStrictEqual([
        {
          order_id: 1,
          "Order-Line": "A-1",
          "Region Code": "EU",
          "Order-Date": "2026-01-02T03:04:05.000Z",
          "Event Time": "2026-01-02T03:04:05.000Z",
          shipping: { "Street-Name": "Main Street" },
          items: [{ "Sku Code": "SKU 1", quantity: 2 }],
        },
      ])
    })

    it("creates no keys for absent optional fields", async () => {
      const input = await captureWriteInput(endpoint, [
        { order_id: 1, order_line: "A-1", region: "EU" },
      ])

      expect(input.records).toStrictEqual([
        { order_id: 1, "Order-Line": "A-1", "Region Code": "EU" },
      ])
    })

    it("hands the strategy a JSON Schema keyed by the real columns", async () => {
      const input = await captureWriteInput(endpoint, [apiRecord])

      expect(input.schema).toEqual(expectedJsonSchema)
    })

    it("partitions by the real columns as structured segments", async () => {
      const input = await captureWriteInput(endpoint, [apiRecord])

      expect(input.config.partitioning).toStrictEqual([
        { column: "Order-Date", component: "year" },
        { column: "Region Code" },
      ])
    })

    it("auto-fills by the effective column of the auto-fill field", async () => {
      const input = await captureWriteInput(endpoint, [apiRecord])

      expect(input.config.autoFillFields).toStrictEqual([
        { name: "Loaded-At", kind: "write_timestamp" },
      ])
    })
  })
})

/** Renamed fields with validations, a read-only field and a required field. */
const validated = {
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  mutation: {
    loadStrategy: "append",
    writeMethod: "insert",
    partitioning: false,
  },
  fields: [
    {
      name: "order_line",
      type: "String",
      column: "Order-Line",
      options: { required: true, validations: [{ type: "min", value: 3 }] },
    },
    { name: "note", type: "String", column: "Note Text" },
    {
      name: "internal_note",
      type: "String",
      column: "Internal-Note",
      options: { readOnly: true },
    },
  ],
} satisfies EndpointDefinitionFormat

describe("generated mutation resolver for renamed fields", () => {
  let endpoint: GeneratedEndpoint

  beforeAll(async () => {
    endpoint = await generateAndLoad(validated, import.meta.dirname)
  })

  afterAll(async () => {
    await endpoint.dispose()
  })

  it("keys required and read-only lookups by API name", () => {
    expect(
      endpoint.types["AnalyticsSales_OrderLineItemsInput"]?.fields
    ).toStrictEqual([
      ["order_line", "string!"],
      ["note", "string"],
    ])
  })

  it("validates API keys first, then maps to columns", async () => {
    const input = await captureWriteInput(endpoint, [
      { order_line: "abc", note: "x" },
    ])

    expect(input.records).toStrictEqual([
      { "Order-Line": "abc", "Note Text": "x" },
    ])
  })

  it("rejects an invalid record before anything is written", async () => {
    await expect(
      captureWriteInput(endpoint, [{ order_line: "ab" }])
    ).rejects.toThrow(/too small/iu)
  })
})
