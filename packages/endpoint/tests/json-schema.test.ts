import { deriveAutoFillColumns } from "@lakeql/schema-generator/endpoint-schema"
import {
  deepSortKeys,
  generateJsonSchemaFromFields,
} from "@lakeql/schema-generator/json-schema"
import { describe, expect, it } from "vitest"

import { defineEndpoint, endpointJsonSchema } from "../src/index"

const base = {
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
} as const

describe(endpointJsonSchema, () => {
  it("is key-order equal to the former json-schema.json without column", () => {
    const definition = defineEndpoint({
      ...base,
      fields: {
        status: { type: "String" },
        order_id: { type: "Integer" },
        created_at: {
          type: "DateTime",
          options: { autoFill: "write_timestamp" },
        },
        shipping: {
          type: "Object",
          fields: {
            street: { type: "String" },
            city: { type: "String" },
          },
        },
        lines: {
          type: "Array",
          items: {
            type: "Object",
            fields: {
              sku_code: { type: "String" },
              quantity: { type: "Integer" },
            },
          },
        },
        tags: { type: "Array", items: { type: "String" } },
      },
      mutation: { loadStrategy: "append", basePath: "order_line_items" },
    })
    const { fields } = definition
    // Today's generator input: fields plus companions, sorted by the serializer.
    const former = deepSortKeys(
      generateJsonSchemaFromFields([
        ...fields,
        ...fields.flatMap((field) => deriveAutoFillColumns(field)),
      ])
    )
    const schema = endpointJsonSchema(definition)
    expect(schema).toStrictEqual(former)
    expect(JSON.stringify(schema)).toBe(JSON.stringify(former))
    expect(Object.keys(schema.properties ?? {})).toStrictEqual([
      "created_at",
      "created_at_month",
      "created_at_year",
      "lines",
      "order_id",
      "shipping",
      "status",
      "tags",
    ])
  })

  it("keys by effective column at every level and sorts by it", () => {
    const schema = endpointJsonSchema(
      defineEndpoint({
        ...base,
        fields: {
          zeta: { type: "String", column: "Alpha-Column" },
          alpha: { type: "String", column: "Zeta Column" },
          shipping: {
            type: "Object",
            fields: {
              b_field: { type: "String", column: "A Nested" },
              a_field: { type: "String", column: "B Nested" },
            },
          },
        },
      })
    )
    expect(Object.keys(schema.properties ?? {})).toStrictEqual([
      "Alpha-Column",
      "Zeta Column",
      "shipping",
    ])
    const shipping = schema.properties?.["shipping"] as {
      properties: Record<string, unknown>
    }
    expect(Object.keys(shipping.properties)).toStrictEqual([
      "A Nested",
      "B Nested",
    ])
  })

  it("includes companion columns derived from the column", () => {
    const schema = endpointJsonSchema(
      defineEndpoint({
        ...base,
        fields: {
          created_at: {
            type: "DateTime",
            column: "Created At",
            options: { autoFill: "write_timestamp" },
          },
        },
        mutation: { loadStrategy: "append", basePath: "order_line_items" },
      })
    )
    expect(Object.keys(schema.properties ?? {})).toStrictEqual([
      "Created At",
      "Created At_month",
      "Created At_year",
    ])
  })

  it("keeps integer-like columns first, as JavaScript orders them", () => {
    const schema = endpointJsonSchema(
      defineEndpoint({
        ...base,
        fields: {
          order_id: { type: "Integer" },
          year_2023: { type: "Float", column: "2023" },
        },
      })
    )
    expect(Object.keys(schema.properties ?? {})).toStrictEqual([
      "2023",
      "order_id",
    ])
  })

  it("keeps a column named __proto__", () => {
    const schema = endpointJsonSchema(
      defineEndpoint({
        ...base,
        fields: { proto_value: { type: "String", column: "__proto__" } },
      })
    )
    expect(Object.keys(schema.properties ?? {})).toStrictEqual(["__proto__"])
  })

  it("is the JSON Schema, draft-07, with additionalProperties false", () => {
    const schema = endpointJsonSchema(
      defineEndpoint({ ...base, fields: { order_id: { type: "String" } } })
    )
    expect(schema).toStrictEqual({
      $schema: "https://json-schema.org/draft-07/schema#",
      additionalProperties: false,
      properties: { order_id: { type: "string" } },
      type: "object",
    })
  })
})
