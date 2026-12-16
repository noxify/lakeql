import type { EndpointFieldNode } from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it } from "vitest"

import {
  defineEndpoint,
  endpointFieldMap,
  endpointJsonSchema,
} from "../src/index"

const base = {
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
} as const

/** A definition with columns at every level, an auto-fill field and arrays. */
const definition = defineEndpoint({
  ...base,
  fields: {
    order_id: { type: "Integer" },
    order_line: { type: "String", column: "Order-Line" },
    created_at: {
      type: "DateTime",
      column: "Created At",
      options: { autoFill: "write_timestamp" },
    },
    shipping: {
      type: "Object",
      column: "Shipping Info",
      fields: {
        street_name: { type: "String", column: "Street Name" },
        geo: {
          type: "Object",
          fields: { lat: { type: "Float" }, lon: { type: "Float" } },
        },
      },
    },
    lines: {
      type: "Array",
      items: {
        type: "Object",
        fields: {
          sku: { type: "String", column: "SKU-1" },
          quantity: { type: "Integer" },
        },
      },
    },
    tags: { type: "Array", items: { type: "String" } },
  },
  mutation: {
    loadStrategy: "append",
    basePath: "order_line_items",
    partitioning: false,
  },
})

/** The columns of a JSON Schema level as a tree: `column -> children`. */
function schemaColumnTree(schema: Record<string, unknown>): unknown {
  const properties = schema["properties"] as
    | Record<string, Record<string, unknown>>
    | undefined
  if (properties === undefined) {
    return undefined
  }
  return Object.fromEntries(
    Object.entries(properties)
      .map(([column, property]) => [
        column,
        schemaColumnTree(
          property["type"] === "array"
            ? (property["items"] as Record<string, unknown>)
            : property
        ),
      ])
      .toSorted(([a], [b]) => String(a).localeCompare(String(b)))
  )
}

/** The columns of a field-map level as the same tree. */
function mapColumnTree(nodes: readonly EndpointFieldNode[]): unknown {
  return Object.fromEntries(
    nodes
      .map((node) => [
        node.column,
        node.children === undefined ? undefined : mapColumnTree(node.children),
      ])
      .toSorted(([a], [b]) => String(a).localeCompare(String(b)))
  )
}

describe(endpointFieldMap, () => {
  it("maps name, column and type per level, in definition order", () => {
    expect(endpointFieldMap(definition)).toStrictEqual([
      { name: "order_id", column: "order_id", type: "Integer" },
      { name: "order_line", column: "Order-Line", type: "String" },
      { name: "created_at", column: "Created At", type: "DateTime" },
      {
        name: "shipping",
        column: "Shipping Info",
        type: "Object",
        children: [
          { name: "street_name", column: "Street Name", type: "String" },
          {
            name: "geo",
            column: "geo",
            type: "Object",
            children: [
              { name: "lat", column: "lat", type: "Float" },
              { name: "lon", column: "lon", type: "Float" },
            ],
          },
        ],
      },
      {
        name: "lines",
        column: "lines",
        type: "Array",
        children: [
          { name: "sku", column: "SKU-1", type: "String" },
          { name: "quantity", column: "quantity", type: "Integer" },
        ],
      },
      { name: "tags", column: "tags", type: "Array" },
      { name: "created_at_year", column: "Created At_year", type: "Integer" },
      { name: "created_at_month", column: "Created At_month", type: "Integer" },
    ])
  })

  it("has no children key for primitives and arrays of primitives", () => {
    const nodes = endpointFieldMap(definition)
    expect(nodes.find((node) => node.name === "order_id")).not.toHaveProperty(
      "children"
    )
    expect(nodes.find((node) => node.name === "tags")).not.toHaveProperty(
      "children"
    )
  })

  it("puts the auto-fill companions at the root after the declared fields", () => {
    const names = endpointFieldMap(definition).map((node) => node.name)
    expect(names.slice(-2)).toStrictEqual([
      "created_at_year",
      "created_at_month",
    ])
  })

  it("keeps companion columns equal to the name without a column", () => {
    const plain = defineEndpoint({
      ...base,
      fields: {
        created_at: {
          type: "DateTime",
          options: { autoFill: "write_timestamp" },
        },
      },
      mutation: { loadStrategy: "append", basePath: "order_line_items" },
    })
    expect(endpointFieldMap(plain).map((node) => node.column)).toStrictEqual([
      "created_at",
      "created_at_year",
      "created_at_month",
    ])
  })

  it("holds the same columns as the JSON Schema at every level", () => {
    expect(mapColumnTree(endpointFieldMap(definition))).toStrictEqual(
      schemaColumnTree(
        endpointJsonSchema(definition) as Record<string, unknown>
      )
    )
  })
})

describe("endpointFieldMap: map fields", () => {
  const entryFields = {
    key: { type: "String" },
    value: { type: "Integer" },
  } as const

  it("marks a map with its format and keeps the key and value nodes", () => {
    const map = defineEndpoint({
      ...base,
      fields: {
        id: { type: "Integer" },
        counts: {
          type: "Array",
          map: true,
          items: { type: "Object", fields: entryFields },
          options: { mapFormat: "entries" },
        },
        defaulted: {
          type: "Array",
          map: true,
          items: { type: "Object", fields: entryFields },
        },
      },
    })
    const nodes = endpointFieldMap(map)
    expect(nodes[1]).toStrictEqual({
      name: "counts",
      column: "counts",
      type: "Array",
      map: "entries",
      children: [
        { name: "key", column: "key", type: "String" },
        { name: "value", column: "value", type: "Integer" },
      ],
    })
    expect(nodes[2]?.map).toBe("entries")
  })

  it("leaves out the children of a map in the object form", () => {
    const map = defineEndpoint({
      ...base,
      fields: {
        id: { type: "Integer" },
        counts: {
          type: "Array",
          map: true,
          items: { type: "Object", fields: entryFields },
          options: { mapFormat: "object" },
        },
      },
    })
    expect(endpointFieldMap(map)[1]).toStrictEqual({
      name: "counts",
      column: "counts",
      type: "Array",
      map: "object",
    })
  })

  it("derives the open object schema for the object form", () => {
    const map = defineEndpoint({
      ...base,
      fields: {
        id: { type: "Integer" },
        counts: {
          type: "Array",
          map: true,
          items: { type: "Object", fields: entryFields },
          options: { mapFormat: "object" },
        },
      },
    })
    expect(endpointJsonSchema(map).properties?.counts).toStrictEqual({
      additionalProperties: true,
      type: "object",
    })
  })
})
describe("decimal fields in the field map", () => {
  it("carries precision and scale on Decimal nodes only", () => {
    const decimalDefinition = defineEndpoint({
      ...base,
      fields: {
        id: { type: "Integer" },
        price: { type: "Decimal", options: { precision: 10, scale: 2 } },
        open: { type: "Decimal" },
        prices: {
          type: "Array",
          items: { type: "Decimal", options: { precision: 5, scale: 1 } },
        },
      },
    })
    expect(endpointFieldMap(decimalDefinition)).toStrictEqual([
      { name: "id", column: "id", type: "Integer" },
      {
        name: "price",
        column: "price",
        type: "Decimal",
        precision: 10,
        scale: 2,
      },
      { name: "open", column: "open", type: "Decimal" },
      { name: "prices", column: "prices", type: "Array" },
    ])
  })
})
