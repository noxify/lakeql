/* oxlint-disable vitest/expect-expect -- type-level test: assertions are compile-time via @ts-expect-error / expectTypeOf, not runtime expect() */
import { describe, expectTypeOf, it } from "vitest"

import { defineEndpoint } from "../src/index"
import type { EndpointInput, FieldsInput, PartitionSegment } from "../src/index"

const base = {
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
} as const

describe("defineEndpoint type-level tests: column", () => {
  it("accepts a string column on every field kind", () => {
    defineEndpoint({
      ...base,
      fields: {
        order_line: { type: "String", column: "Order-Line" },
        address: {
          type: "Object",
          column: "Address",
          fields: { street_name: { type: "String", column: "Street Name" } },
        },
        lines: {
          type: "Array",
          column: "Lines",
          items: {
            type: "Object",
            fields: { sku: { type: "String", column: "SKU" } },
          },
        },
      },
    })
  })

  it("rejects a non-string column and keeps name forbidden", () => {
    defineEndpoint({
      ...base,
      fields: {
        // @ts-expect-error column must be a string
        order_line: { type: "String", column: 1 },
      },
    })
    defineEndpoint({
      ...base,
      fields: {
        // @ts-expect-error name is the record key
        order_line: { type: "String", name: "order_line" },
      },
    })
  })
})
describe("defineEndpoint type-level tests: partition segments", () => {
  it("accepts valid segments for each field type", () => {
    defineEndpoint({
      ...base,
      fields: {
        order_id: { type: "String" },
        created_at: { type: "DateTime" },
        shipped_on: { type: "Date" },
      },
      mutation: {
        loadStrategy: "append",
        basePath: "order_line_items",
        partitioning: [
          "order_id",
          "created_at:year",
          "created_at:second",
          "shipped_on:day",
        ],
      },
    })
  })

  it("rejects unknown names and wrong components", () => {
    defineEndpoint({
      ...base,
      fields: {
        order_id: { type: "String" },
        created_at: { type: "DateTime" },
        shipped_on: { type: "Date" },
      },
      mutation: {
        loadStrategy: "append",
        // @ts-expect-error unknown field name
        partitioning: ["order_idd"],
      },
    })
    defineEndpoint({
      ...base,
      fields: { shipped_on: { type: "Date" } },
      mutation: {
        loadStrategy: "append",
        // @ts-expect-error hour is not valid on a Date field
        partitioning: ["shipped_on:hour"],
      },
    })
    defineEndpoint({
      ...base,
      fields: { order_id: { type: "String" } },
      mutation: {
        loadStrategy: "append",
        // @ts-expect-error a component needs a Date or DateTime field
        partitioning: ["order_id:year"],
      },
    })
    defineEndpoint({
      ...base,
      fields: { created_at: { type: "DateTime" } },
      mutation: {
        loadStrategy: "append",
        // @ts-expect-error a bare Date or DateTime name is not a segment
        partitioning: ["created_at"],
      },
    })
  })

  it("excludes Object and Array fields", () => {
    defineEndpoint({
      ...base,
      fields: {
        address: {
          type: "Object",
          fields: { street: { type: "String" } },
        },
        tags: { type: "Array", items: { type: "String" } },
      },
      mutation: {
        loadStrategy: "append",
        // @ts-expect-error Object fields cannot be partition sources
        partitioning: ["address"],
      },
    })
    defineEndpoint({
      ...base,
      fields: { tags: { type: "Array", items: { type: "String" } } },
      mutation: {
        loadStrategy: "append",
        // @ts-expect-error Array fields cannot be partition sources
        partitioning: ["tags"],
      },
    })
  })

  it("rejects an empty partitioning array and accepts false", () => {
    defineEndpoint({
      ...base,
      fields: { order_id: { type: "String" } },
      mutation: {
        loadStrategy: "append",
        // @ts-expect-error at least one segment is required
        partitioning: [],
      },
    })
    defineEndpoint({
      ...base,
      fields: { order_id: { type: "String" } },
      mutation: { loadStrategy: "append", partitioning: false },
    })
  })

  it("computes the segment union from the literal field types", () => {
    const fields = {
      order_id: { type: "String" },
      created_at: { type: "DateTime" },
      shipped_on: { type: "Date" },
      address: { type: "Object", fields: {} },
    } as const
    type F = typeof fields
    expectTypeOf<PartitionSegment<F>>().toEqualTypeOf<
      | "order_id"
      | `created_at:${"year" | "month" | "day" | "hour" | "minute" | "second"}`
      | `shipped_on:${"year" | "month" | "day"}`
    >()
  })

  it("does not check names for the unspecific input type", () => {
    expectTypeOf<PartitionSegment<FieldsInput>>().toEqualTypeOf<string>()
    const input: EndpointInput = {
      ...base,
      fields: { order_id: { type: "String" } },
      mutation: { loadStrategy: "append", partitioning: ["anything"] },
    }
    expectTypeOf(input).toExtend<EndpointInput>()
  })
})

describe("defineEndpoint type-level tests: fields", () => {
  it("rejects a name on a field value", () => {
    defineEndpoint({
      ...base,
      fields: {
        // @ts-expect-error the key is the field name
        order_id: { name: "order_id", type: "String" },
      },
    })
  })

  it("allows options on every field variant", () => {
    defineEndpoint({
      ...base,
      fields: {
        order_id: {
          type: "String",
          options: {
            required: true,
            validations: [{ type: "regex", pattern: "^[a-z]+$" }],
          },
        },
        address: {
          type: "Object",
          options: { required: true },
          fields: { street: { type: "String" } },
        },
        tags: {
          type: "Array",
          options: { readOnly: true },
          items: { type: "String" },
        },
        lines: {
          type: "Array",
          items: {
            type: "Object",
            fields: { sku: { type: "String" } },
          },
        },
      },
    })
  })

  it("rejects an unknown field type", () => {
    defineEndpoint({
      ...base,
      fields: {
        // @ts-expect-error not a field type
        order_id: { type: "Text" },
      },
    })
  })
})

describe("defineEndpoint type-level tests: performance", () => {
  it("handles 200 fields", () => {
    type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
    type Many = Record<`f${Digit}${Digit}${0 | 1}`, { type: "DateTime" }>
    expectTypeOf<PartitionSegment<Many>>().toBeString()
    expectTypeOf<"f000:year">().toExtend<PartitionSegment<Many>>()
  })
})
