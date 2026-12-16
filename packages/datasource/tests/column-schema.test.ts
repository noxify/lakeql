import { describe, expect, it } from "vitest"

import { jsonSchemaToColumns } from "../src/column-schema"

describe(jsonSchemaToColumns, () => {
  it("returns no columns for a schema without properties", () => {
    expect(jsonSchemaToColumns({ type: "object" })).toStrictEqual([])
  })

  it("maps the closed scalar set, nullable unions and untyped fields", () => {
    const columns = jsonSchemaToColumns({
      type: "object",
      properties: {
        a: { type: ["string", "null"] },
        b: { type: "string", format: "date-time" },
        c: { type: "integer" },
        d: { type: "number" },
        e: { type: "boolean" },
        f: {},
        g: { type: "object" },
        h: { type: "array" },
      },
    })
    expect(columns).toStrictEqual([
      { name: "a", type: { kind: "scalar", name: "VARCHAR" } },
      { name: "b", type: { kind: "scalar", name: "TIMESTAMP(3)" } },
      { name: "c", type: { kind: "scalar", name: "BIGINT" } },
      { name: "d", type: { kind: "scalar", name: "DOUBLE" } },
      { name: "e", type: { kind: "scalar", name: "BOOLEAN" } },
      { name: "f", type: { kind: "scalar", name: "VARCHAR" } },
      { name: "g", type: { kind: "scalar", name: "VARCHAR" } },
      {
        name: "h",
        type: { kind: "array", item: { kind: "scalar", name: "VARCHAR" } },
      },
    ])
  })

  it("maps nested objects, arrays of objects and nested date-times", () => {
    const columns = jsonSchemaToColumns({
      type: "object",
      properties: {
        Meta: {
          type: ["object", "null"],
          properties: {
            Label: { type: "string" },
            "Seen At": { type: "string", format: "date-time" },
          },
        },
        Items: {
          type: "array",
          items: { type: "object", properties: { SKU: { type: "string" } } },
        },
      },
    })
    expect(columns).toStrictEqual([
      {
        name: "Meta",
        type: {
          kind: "row",
          fields: [
            { name: "Label", type: { kind: "scalar", name: "VARCHAR" } },
            { name: "Seen At", type: { kind: "scalar", name: "TIMESTAMP(3)" } },
          ],
        },
      },
      {
        name: "Items",
        type: {
          kind: "array",
          item: {
            kind: "row",
            fields: [
              { name: "SKU", type: { kind: "scalar", name: "VARCHAR" } },
            ],
          },
        },
      },
    ])
  })

  it("keeps nested names verbatim as data, including injection attempts", () => {
    const hostile = 'x" VARCHAR); DROP TABLE t; -- /* '
    const columns = jsonSchemaToColumns({
      type: "object",
      properties: {
        outer: {
          type: "object",
          properties: {
            [hostile]: { type: "string" },
            "a b": { type: "array", items: { type: "integer" } },
          },
        },
      },
    })
    expect(columns).toStrictEqual([
      {
        name: "outer",
        type: {
          kind: "row",
          fields: [
            { name: hostile, type: { kind: "scalar", name: "VARCHAR" } },
            {
              name: "a b",
              type: {
                kind: "array",
                item: { kind: "scalar", name: "BIGINT" },
              },
            },
          ],
        },
      },
    ])
  })
})
describe("decimal columns", () => {
  it("maps a decimal string to a decimal node, also nested", () => {
    expect(
      jsonSchemaToColumns({
        properties: {
          price: { type: "string", format: "decimal", precision: 10, scale: 2 },
          prices: {
            type: "array",
            items: {
              type: "string",
              format: "decimal",
              precision: 5,
              scale: 1,
            },
          },
        },
      })
    ).toStrictEqual([
      { name: "price", type: { kind: "decimal", precision: 10, scale: 2 } },
      {
        name: "prices",
        type: {
          kind: "array",
          item: { kind: "decimal", precision: 5, scale: 1 },
        },
      },
    ])
  })

  it("throws with the column name when precision and scale are missing", () => {
    expect(() =>
      jsonSchemaToColumns({
        properties: { price: { type: "string", format: "decimal" } },
      })
    ).toThrow(/"price"/u)
  })
})
