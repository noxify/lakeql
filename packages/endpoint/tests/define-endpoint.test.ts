import { validateEndpointDefinition } from "@lakeql/schema-generator/endpoint-schema"
import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it } from "vitest"

import { defineEndpoint, EndpointDefinitionError } from "../src/index"

const base = {
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
} as const

/** Runs `fn` and returns the thrown error, failing when nothing is thrown. */
function thrown(fn: () => unknown): EndpointDefinitionError {
  let caught: unknown
  try {
    fn()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(EndpointDefinitionError)
  return caught as EndpointDefinitionError
}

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

  it("returns the validated definition and drops unknown keys", () => {
    const definition = define({
      ...base,
      fields: {
        order_id: { type: "String", optoins: { required: true } },
      },
      extra: true,
    })
    expect(definition.fields).toStrictEqual([
      { name: "order_id", type: "String" },
    ])
    expect(definition).not.toHaveProperty("extra")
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

  it("reports an invalid column at the field key", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: { order_line: { type: "String", column: "total_records" } },
      })
    )
    expect(error.issues.map((issue) => issue.path)).toContainEqual([
      "fields",
      "order_line",
      "column",
    ])
  })

  it("maps a duplicate_column issue to the field key", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: {
          order_line: { type: "String", column: "Order-Line" },
          line: { type: "String", column: "order-line" },
        },
      })
    )
    expect(error.issues).toHaveLength(1)
    expect(error.issues[0]).toMatchObject({
      kind: "duplicate_column",
      path: ["fields", "line", "column"],
    })
  })
})
describe("defineEndpoint errors", () => {
  it("has the error shape of the consumers' brand check", () => {
    const error = thrown(() =>
      define({ ...base, fields: { order_id: { type: "Text" } } })
    )
    expect(error.name).toBe("EndpointDefinitionError")
    expect(error).toBeInstanceOf(Error)
    expect(error.issues.length).toBeGreaterThan(0)
    expect(error.message).toContain("fields.order_id")
    for (const issue of error.issues) {
      expect(error.message).toContain(issue.message)
    }
  })

  it("maps a flat path to the field key", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: {
          order_id: { type: "String" },
          created_at: {
            type: "String",
            options: { autoFill: "write_timestamp" },
          },
        },
        mutation: { loadStrategy: "append", basePath: "order_line_items" },
      })
    )
    expect(error.issues.map((issue) => issue.path)).toContainEqual([
      "fields",
      "created_at",
      "options",
      "autoFill",
    ])
  })

  it("maps a path through a nested Object field", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: {
          order_id: { type: "String" },
          address: {
            type: "Object",
            fields: {
              street: { type: "String" },
              created_at: {
                type: "DateTime",
                options: { autoFill: "write_timestamp" },
              },
            },
          },
        },
        mutation: { loadStrategy: "append", basePath: "order_line_items" },
      })
    )
    expect(error.issues.map((issue) => issue.path)).toContainEqual([
      "fields",
      "address",
      "fields",
      "created_at",
      "options",
      "autoFill",
    ])
  })

  it("maps a path through Array items", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: {
          lines: {
            type: "Array",
            items: {
              type: "Object",
              fields: {
                sku: { type: "String" },
                quantity: {
                  type: "Integer",
                  options: { validations: [{ type: "regex", pattern: "(" }] },
                },
              },
            },
          },
        },
      })
    )
    expect(error.issues).toStrictEqual([
      expect.objectContaining({
        kind: "pattern",
        path: [
          "fields",
          "lines",
          "items",
          "fields",
          "quantity",
          "options",
          "validations",
          0,
          "pattern",
        ],
      }),
    ])
  })

  it("maps a path that ends at a name to the field key", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: {
          created_at: {
            type: "DateTime",
            options: { autoFill: "write_timestamp" },
          },
          created_at_year: { type: "Integer" },
        },
        mutation: { loadStrategy: "append", basePath: "order_line_items" },
      })
    )
    expect(error.issues).toStrictEqual([
      expect.objectContaining({
        kind: "reserved_name",
        path: ["fields", "created_at_year"],
        name: "created_at_year",
      }),
    ])
  })

  it("reports a name key on a field value, also when nested", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: {
          order_id: { name: "other", type: "String" },
          address: {
            type: "Object",
            fields: { street: { name: "x", type: "String" } },
          },
        },
      })
    )
    expect(error.issues.map((issue) => issue.path)).toStrictEqual([
      ["fields", "order_id"],
      ["fields", "address", "fields", "street"],
    ])
  })

  it("leaves paths outside fields unchanged", () => {
    const error = thrown(() =>
      define({ ...base, tableName: "bad name", fields: {} })
    )
    expect(error.issues.map((issue) => issue.path)).toStrictEqual([
      ["tableName"],
    ])
  })

  it("reports an unresolved partition segment at mutation.partitioning", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: { order_id: { type: "String" } },
        mutation: {
          loadStrategy: "append",
          basePath: "order_line_items",
          partitioning: ["regoin"],
        },
      })
    )
    expect(error.issues).toStrictEqual([
      expect.objectContaining({
        kind: "partition",
        path: ["mutation", "partitioning"],
      }),
    ])
  })

  it("reports the neutral message once for an empty partition array", () => {
    const error = thrown(() =>
      define({
        ...base,
        fields: { order_id: { type: "String" } },
        mutation: {
          loadStrategy: "append",
          basePath: "order_line_items",
          partitioning: [],
        },
      })
    )
    expect(error.issues).toStrictEqual([
      {
        kind: "schema",
        path: ["mutation", "partitioning"],
        message: "Partitioning needs at least one segment, or set it to false.",
      },
    ])
  })
})
