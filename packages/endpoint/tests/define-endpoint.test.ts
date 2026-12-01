import { validateEndpointDefinition } from "@lakeql/schema-generator/endpoint-schema"
import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it } from "vitest"

import { defineEndpoint } from "../src/index"

const base = {
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
} as const

/** Calls `defineEndpoint` with an input that the types would reject. */
function define(input: unknown): EndpointDefinitionFormat {
  return (defineEndpoint as (input: unknown) => EndpointDefinitionFormat)(input)
}

describe(defineEndpoint, () => {
  it("converts records to arrays in key order and adds the version", () => {
    const definition = defineEndpoint({
      ...base,
      dataSource: "warehouse",
      fields: {
        order_id: { type: "String" },
        created_at: { type: "DateTime" },
        quantity: { type: "Integer" },
      },
    })
    expect(definition.version).toBe("2.0")
    expect(definition.fields.map((field) => field.name)).toStrictEqual([
      "order_id",
      "created_at",
      "quantity",
    ])
  })

  it("converts nested Object fields and Array items", () => {
    const definition = defineEndpoint({
      ...base,
      fields: {
        address: {
          type: "Object",
          fields: { street: { type: "String" }, city: { type: "String" } },
        },
        lines: {
          type: "Array",
          items: { type: "Object", fields: { sku: { type: "String" } } },
        },
        tags: { type: "Array", items: { type: "String" } },
      },
    })
    expect(definition.fields).toStrictEqual([
      {
        name: "address",
        type: "Object",
        fields: [
          { name: "street", type: "String" },
          { name: "city", type: "String" },
        ],
      },
      {
        name: "lines",
        type: "Array",
        items: { type: "Object", fields: [{ name: "sku", type: "String" }] },
      },
      { name: "tags", type: "Array", items: { type: "String" } },
    ])
  })

  it("joins the partition array and keeps auto-fill fields", () => {
    const definition = defineEndpoint({
      ...base,
      fields: {
        order_id: { type: "String" },
        created_at: {
          type: "DateTime",
          options: { autoFill: "write_timestamp" },
        },
      },
      mutation: {
        loadStrategy: "append",
        basePath: "order_line_items",
        partitioning: ["order_id", "created_at:year", "created_at:month"],
      },
    })
    expect(definition.mutation).toStrictEqual({
      loadStrategy: "append",
      basePath: "order_line_items",
      partitioning: "order_id/created_at:year/created_at:month",
    })
    expect(definition.fields[1]?.options?.autoFill).toBe("write_timestamp")
  })

  it("equals the result of the JSON path", () => {
    const definition = defineEndpoint({
      ...base,
      dataSource: "warehouse",
      fields: {
        order_id: { type: "String", options: { required: true } },
        created_at: { type: "DateTime" },
        address: {
          type: "Object",
          fields: { street: { type: "String" } },
        },
      },
      mutation: {
        loadStrategy: "append",
        basePath: "order_line_items",
        partitioning: ["order_id", "created_at:year"],
      },
    })
    const result = validateEndpointDefinition({
      version: "2.0",
      ...base,
      dataSource: "warehouse",
      fields: [
        { name: "order_id", type: "String", options: { required: true } },
        { name: "created_at", type: "DateTime" },
        {
          name: "address",
          type: "Object",
          fields: [{ name: "street", type: "String" }],
        },
      ],
      mutation: {
        loadStrategy: "append",
        basePath: "order_line_items",
        partitioning: "order_id/created_at:year",
      },
    })
    expect(result).toStrictEqual({ ok: true, definition })
  })

  it("does not validate: unknown keys stay until the loader validates", () => {
    const definition = define({
      ...base,
      fields: {
        order_id: { type: "String", optoins: { required: true } },
      },
      extra: true,
    })

    expect(definition.fields).toStrictEqual([
      { name: "order_id", type: "String", optoins: { required: true } },
    ])
    expect(definition).toHaveProperty("extra", true)

    const result = validateEndpointDefinition(definition)

    expect(result.ok).toBeTruthy()
    expect(result.ok && result.definition.fields).toStrictEqual([
      { name: "order_id", type: "String" },
    ])
    expect(result.ok && result.definition).not.toHaveProperty("extra")
  })
})

describe("defineEndpoint column", () => {
  it("carries column at the root, in nested Object fields and in Array items", () => {
    const definition = defineEndpoint({
      ...base,
      fields: {
        order_line: { type: "String", column: "Order-Line" },
        status: { type: "String" },
        address: {
          type: "Object",
          column: "Address Info",
          fields: { street_name: { type: "String", column: "Street Name" } },
        },
        lines: {
          type: "Array",
          items: {
            type: "Object",
            fields: { sku: { type: "String", column: "SKU-1" } },
          },
        },
      },
    })
    expect(definition.fields).toStrictEqual([
      { name: "order_line", column: "Order-Line", type: "String" },
      { name: "status", type: "String" },
      {
        name: "address",
        column: "Address Info",
        type: "Object",
        fields: [
          { name: "street_name", column: "Street Name", type: "String" },
        ],
      },
      {
        name: "lines",
        type: "Array",
        items: {
          type: "Object",
          fields: [{ name: "sku", column: "SKU-1", type: "String" }],
        },
      },
    ])
  })
})

describe("defineEndpoint does not validate", () => {
  it.each([
    ["an unknown field type", { order_id: { type: "Text" } }],
    [
      "a reserved column",
      { order_id: { type: "String", column: "__lakeql_total_records" } },
    ],
    [
      "duplicate columns",
      {
        a: { type: "String", column: "x" },
        b: { type: "String", column: "X" },
      },
    ],
    ["an invalid name", { "bad-name": { type: "String" } }],
  ])("returns %s without throwing", (_label, fields) => {
    const definition = define({ ...base, fields })

    expect(definition.fields).toHaveLength(Object.keys(fields).length)
    expect(validateEndpointDefinition(definition).ok).toBeFalsy()
  })

  it("does not throw for a partition segment that names no field", () => {
    const definition = define({
      ...base,
      fields: { order_id: { type: "String" } },
      mutation: {
        loadStrategy: "append",
        basePath: "order_line_items",
        partitioning: ["regoin"],
      },
    })

    expect(definition.mutation).toMatchObject({ partitioning: "regoin" })
  })

  it("joins an empty partition array to the empty string", () => {
    const definition = define({
      ...base,
      fields: { order_id: { type: "String" } },
      mutation: {
        loadStrategy: "append",
        basePath: "order_line_items",
        partitioning: [],
      },
    })

    expect(definition.mutation).toMatchObject({ partitioning: "" })
  })

  it("lets the key win over a name in the field value, also when nested", () => {
    const definition = define({
      ...base,
      fields: {
        order_id: { name: "other", type: "String" },
        address: {
          type: "Object",
          fields: { street: { name: "x", type: "String" } },
        },
      },
    })

    expect(definition.fields).toStrictEqual([
      { name: "order_id", type: "String" },
      {
        name: "address",
        type: "Object",
        fields: [{ name: "street", type: "String" }],
      },
    ])
  })

  it("passes a value that is not an object through", () => {
    expect(define(undefined)).toBeUndefined()
  })
})
