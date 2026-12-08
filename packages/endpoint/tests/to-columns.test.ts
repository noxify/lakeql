import { describe, expect, it } from "vitest"

import { defineEndpoint, endpointFieldMap, toColumns } from "../src/index"

const definition = defineEndpoint({
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
  fields: {
    order_id: { type: "Integer" },
    order_line: { type: "String", column: "Order-Line" },
    tags: { type: "Array", items: { type: "String" } },
    shipping: {
      type: "Object",
      column: "Shipping Info",
      fields: {
        street_name: { type: "String", column: "Street-Name" },
        city: { type: "String" },
      },
    },
    items: {
      type: "Array",
      items: {
        type: "Object",
        fields: { sku_code: { type: "String", column: "Sku Code" } },
      },
    },
    proto_field: { type: "String", column: "__proto__" },
  },
})

const fields = endpointFieldMap(definition)

describe(toColumns, () => {
  it("renames keys at every level", () => {
    expect(
      toColumns(
        {
          order_id: 1,
          order_line: "A-1",
          shipping: { street_name: "Main Street", city: "Springfield" },
          items: [{ sku_code: "SKU 1" }, { sku_code: "SKU 2" }],
        },
        fields
      )
    ).toStrictEqual({
      order_id: 1,
      "Order-Line": "A-1",
      "Shipping Info": { "Street-Name": "Main Street", city: "Springfield" },
      items: [{ "Sku Code": "SKU 1" }, { "Sku Code": "SKU 2" }],
    })
  })

  it("creates no key for an absent field and keeps explicit null", () => {
    const result = toColumns({ order_id: 1, shipping: null }, fields)

    expect(result).toStrictEqual({ order_id: 1, "Shipping Info": null })
    expect(Object.keys(result)).not.toContain("Order-Line")
  })

  it("passes scalar arrays through and drops unknown keys", () => {
    expect(
      toColumns({ tags: ["a", "b"], unknown_key: 1 }, fields)
    ).toStrictEqual({ tags: ["a", "b"] })
  })

  it("keeps a column named __proto__ as an own property", () => {
    const result = toColumns({ proto_field: "x" }, fields)

    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
    expect(Object.keys(result)).toStrictEqual(["__proto__"])
  })

  it("does not mutate the input", () => {
    const input = { shipping: { street_name: "Main Street" } }
    toColumns(input, fields)

    expect(input).toStrictEqual({ shipping: { street_name: "Main Street" } })
  })

  it("includes the auto-fill companions that endpointFieldMap derives", () => {
    const autoFilled = defineEndpoint({
      catalog: "hive",
      schema: "analytics_sales",
      tableName: "order_line_items",
      fields: {
        created_at: {
          type: "DateTime",
          options: { autoFill: "write_timestamp" },
        },
      },
    })
    expect(
      toColumns(
        { created_at: "t", created_at_year: 2025, created_at_month: 1 },
        endpointFieldMap(autoFilled)
      )
    ).toStrictEqual({
      created_at: "t",
      created_at_year: 2025,
      created_at_month: 1,
    })
  })
})
