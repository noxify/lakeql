import { describe, expect, it } from "vitest"

import type { FieldDefinition } from "../src/endpoint-schema"
import { deepSortKeys, generateJsonSchemaFromFields } from "../src/json-schema"

describe(generateJsonSchemaFromFields, () => {
  it("keys properties by the effective column at every level", () => {
    const fields: FieldDefinition[] = [
      { name: "order_line", column: "Order-Line", type: "String" },
      { name: "status", type: "String" },
      {
        name: "shipping",
        column: "Shipping Info",
        type: "Object",
        fields: [
          { name: "street_name", column: "Street Name", type: "String" },
          { name: "city", type: "String" },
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
    ]
    const schema = generateJsonSchemaFromFields(fields)
    expect(Object.keys(schema.properties ?? {})).toStrictEqual([
      "Order-Line",
      "status",
      "Shipping Info",
      "lines",
    ])
    expect(schema.properties?.["Shipping Info"]).toStrictEqual({
      type: "object",
      properties: {
        "Street Name": { type: "string" },
        city: { type: "string" },
      },
      additionalProperties: false,
    })
    expect(schema.properties?.["lines"]).toStrictEqual({
      type: "array",
      items: {
        type: "object",
        properties: { "SKU-1": { type: "string" } },
        additionalProperties: false,
      },
    })
  })

  it("equals the former name-keyed schema for fields without a column", () => {
    const schema = generateJsonSchemaFromFields([
      { name: "order_id", type: "Integer" },
      { name: "created_at", type: "DateTime" },
    ])
    expect(JSON.stringify(schema)).toBe(
      JSON.stringify({
        $schema: "https://json-schema.org/draft-07/schema#",
        type: "object",
        properties: {
          order_id: { type: "integer" },
          created_at: { type: "string", format: "date-time" },
        },
        additionalProperties: false,
      })
    )
  })

  it("keeps a column named __proto__ as an own key", () => {
    const schema = generateJsonSchemaFromFields([
      { name: "proto_value", column: "__proto__", type: "String" },
      {
        name: "nested",
        type: "Object",
        fields: [{ name: "inner", column: "__proto__", type: "Integer" }],
      },
    ])
    const properties = schema.properties ?? {}
    expect(Object.keys(properties)).toStrictEqual(["__proto__", "nested"])
    expect(Object.getPrototypeOf(properties)).toBe(Object.prototype)
    expect(
      Object.getOwnPropertyDescriptor(properties, "__proto__")?.value
    ).toStrictEqual({ type: "string" })
    const sorted = deepSortKeys(schema) as typeof schema
    expect(Object.keys(sorted.properties ?? {})).toStrictEqual([
      "__proto__",
      "nested",
    ])
    expect(JSON.stringify(sorted)).toContain('"__proto__":{"type":"string"}')
  })
})

describe(deepSortKeys, () => {
  it("sorts keys at every level and inside arrays", () => {
    const sorted = deepSortKeys({
      b: 1,
      a: { d: [{ z: 1, y: 2 }], c: null },
    })
    expect(JSON.stringify(sorted)).toBe(
      '{"a":{"c":null,"d":[{"y":2,"z":1}]},"b":1}'
    )
  })

  it("keeps array order and returns primitives unchanged", () => {
    expect(deepSortKeys([3, 1, 2])).toStrictEqual([3, 1, 2])
    expect(deepSortKeys("text")).toBe("text")
    expect(deepSortKeys(null)).toBeNull()
  })

  it("leaves integer-like keys first, as JavaScript orders them", () => {
    const sorted = deepSortKeys({ b: 1, "2024": 2, a: 3, "2023": 4 })
    expect(Object.keys(sorted as object)).toStrictEqual([
      "2023",
      "2024",
      "a",
      "b",
    ])
  })

  it("does not mutate its input", () => {
    const input = { b: 1, a: 2 }
    deepSortKeys(input)
    expect(Object.keys(input)).toStrictEqual(["b", "a"])
  })
})
