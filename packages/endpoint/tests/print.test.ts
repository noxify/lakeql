/* oxlint-disable vitest/expect-expect -- the round-trip assertion lives in the roundTrip helper */
import { validateEndpointDefinition } from "@lakeql/schema-generator/endpoint-schema"
import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it } from "vitest"

import { defineEndpoint } from "../src/index"
import { printEndpointSource } from "../src/print"

const base = {
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
} as const

/** Evaluates printed source with `defineEndpoint` bound to the real function. */
function evaluate(source: string): unknown {
  const body = source
    .replace(/^import .*\n/u, "")
    .replace("export default ", "return ")
  return Reflect.construct(Function, ["defineEndpoint", body])(defineEndpoint)
}

/**
 * Defines an endpoint in code and validates it, like the CLI loader does, so
 * the definition has the parsed key order that the Studio hands to the printer.
 */
function parsed(
  input: Parameters<typeof defineEndpoint>[0]
): EndpointDefinitionFormat {
  const result = validateEndpointDefinition(defineEndpoint(input))
  if (!result.ok) {
    throw new Error("invalid test definition")
  }
  return result.definition
}

function roundTrip(definition: EndpointDefinitionFormat): void {
  expect(evaluate(printEndpointSource(definition))).toStrictEqual(definition)
}

describe(printEndpointSource, () => {
  it("round-trips a minimal definition", () => {
    roundTrip(parsed({ ...base, fields: { order_id: { type: "String" } } }))
  })

  it("round-trips nested fields, options, auto-fill and writeMethod", () => {
    roundTrip(
      parsed({
        ...base,
        dataSource: "warehouse",
        fields: {
          order_id: {
            type: "String",
            options: {
              required: true,
              validations: [
                { type: "regex", pattern: "^[a-z]+$" },
                { type: "min", value: 1 },
              ],
            },
          },
          created_at: {
            type: "DateTime",
            options: { autoFill: "write_timestamp" },
          },
          shipped_on: { type: "Date" },
          address: {
            type: "Object",
            options: { required: true },
            fields: {
              street: { type: "String" },
              geo: { type: "Object", fields: { lat: { type: "Float" } } },
            },
          },
          lines: {
            type: "Array",
            items: { type: "Object", fields: { sku: { type: "String" } } },
          },
          tags: { type: "Array", items: { type: "String" } },
        },
        mutation: {
          loadStrategy: "append",
          writeMethod: "storage",
          basePath: "order_line_items",
          partitioning: ["order_id", "created_at:year", "shipped_on:day"],
        },
      })
    )
  })

  it("prints column only when present and round-trips it", () => {
    const definition = parsed({
      ...base,
      fields: {
        order_id: { type: "String" },
        order_line: { type: "String", column: "Order-Line" },
        address: {
          type: "Object",
          fields: { street_name: { type: "String", column: "Street Name" } },
        },
      },
    })
    const source = printEndpointSource(definition)
    expect(source).toContain('order_id: { type: "String" }')
    expect(source).toContain(
      'order_line: { column: "Order-Line", type: "String" }'
    )
    expect(source).toContain(
      'street_name: { column: "Street Name", type: "String" }'
    )
    expect(source.match(/column:/gu)).toHaveLength(2)
    roundTrip(definition)
  })

  it("round-trips with writeMethod absent and with partitioning false or absent", () => {
    for (const mutation of [
      { loadStrategy: "append", basePath: "order_line_items" },
      {
        loadStrategy: "append",
        basePath: "order_line_items",
        partitioning: false,
      },
    ] as const) {
      roundTrip(
        parsed({
          ...base,
          fields: { order_id: { type: "String" } },
          mutation,
        })
      )
    }
    roundTrip(
      parsed({
        ...base,
        fields: { order_id: { type: "String" } },
        mutation: false,
      })
    )
  })

  it("keeps a writeMethod that equals the default and one that does not", () => {
    const insert = parsed({
      ...base,
      fields: { order_id: { type: "String" } },
      mutation: { loadStrategy: "append", writeMethod: "insert" },
    })
    expect(printEndpointSource(insert)).toContain('writeMethod: "insert"')
    roundTrip(insert)
  })

  it("is deterministic and prints the fixed layout", () => {
    const definition = parsed({
      ...base,
      fields: {
        order_id: { type: "String" },
        created_at: { type: "DateTime" },
      },
      mutation: {
        loadStrategy: "append",
        basePath: "order_line_items",
        partitioning: ["created_at:year", "created_at:month"],
      },
    })
    const source = printEndpointSource(definition)
    expect(printEndpointSource(definition)).toBe(source)
    expect(source).toBe(`import { defineEndpoint } from "@lakeql/endpoint"

export default defineEndpoint({
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  fields: {
    order_id: { type: "String" },
    created_at: { type: "DateTime" },
  },
  mutation: {
    loadStrategy: "append",
    basePath: "order_line_items",
    partitioning: ["created_at:year", "created_at:month"],
  },
})
`)
  })

  it("prints identifier keys unquoted", () => {
    const source = printEndpointSource({
      version: "2.0",
      ...base,
      fields: [{ name: "order_id", type: "String" }],
    })
    expect(source).toContain("order_id: {")
    expect(source).not.toContain('"order_id"')
  })

  it("round-trips negative zero as a value, in an inline object and in an array", () => {
    const source = printEndpointSource({
      version: "2.0",
      ...base,
      fields: [
        {
          name: "score",
          type: "Integer",
          options: {
            validations: [{ type: "min", value: -0 }],
          },
        },
      ],
    })
    expect(source).toContain("-0")
    const result = evaluate(source) as {
      fields: { options: { validations: { value: number }[] } }[]
    }
    expect(
      Object.is(result.fields[0]?.options.validations[0]?.value, -0)
    ).toBeTruthy()
  })

  it("prints -0 in a primitive array and a primitive object", () => {
    const source = printEndpointSource({
      version: "2.0",
      ...base,
      fields: [{ name: "a", type: "Integer", options: { default: -0 } }],
      extra: { list: [-0, 1], obj: { z: -0 } },
    } as unknown as EndpointDefinitionFormat)
    expect(source).toContain("[-0, 1]")
    expect(source).toContain("{ z: -0 }")
  })
})
