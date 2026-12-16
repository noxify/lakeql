import { describe, expect, it } from "vitest"

import { PullNamingError } from "@/pipeline/columns-to-definition"

import { columnsToDefinition } from "../support/model-columns"
import type { ModelType as JSONType } from "../support/model-columns"

describe(columnsToDefinition, () => {
  const baseOptions = {
    tableName: "user_events",
    catalog: "analytics",
    schema: "tracking",
  }

  it("sets version, tableName, catalog, and schema from options", () => {
    const result = columnsToDefinition({ ...baseOptions, parsedColumns: {} })

    expect(result.version).toBe("2.0")
    expect(result.tableName).toBe("user_events")
    expect(result.catalog).toBe("analytics")
    expect(result.schema).toBe("tracking")
  })

  it("returns empty fields for empty parsedColumns", () => {
    const result = columnsToDefinition({ ...baseOptions, parsedColumns: {} })
    expect(result.fields).toStrictEqual([])
  })

  it.each([
    ["varchar", "String"],
    ["integer", "Integer"],
    ["bigint", "BigInt"],
    ["double", "Float"],
    ["boolean", "Boolean"],
    ["timestamp(3)", "DateTime"],
    ["date", "Date"],
    ["somecustomtype", "String"],
  ])("maps primitive %s to %s", (engineType, expected) => {
    const parsedColumns: Record<string, JSONType> = { col: engineType }
    const result = columnsToDefinition({ ...baseOptions, parsedColumns })
    expect(result.fields).toStrictEqual([{ name: "col", type: expected }])
  })

  it.each([
    ["decimal(10,2)", { precision: 10, scale: 2 }],
    ["decimal(38, 0)", { precision: 38, scale: 0 }],
    ["decimal", { precision: 38, scale: 0 }],
  ])(
    "maps %s to Decimal with its precision and scale",
    (engineType, options) => {
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: { col: engineType },
      })
      expect(result.fields).toStrictEqual([
        { name: "col", type: "Decimal", options },
      ])
    }
  )

  it("maps decimal array items and row fields with their parameters", () => {
    const result = columnsToDefinition({
      ...baseOptions,
      parsedColumns: {
        prices: ["decimal(10,2)"],
        box: { cost: "decimal(5,1)" },
      },
    })
    expect(result.fields).toStrictEqual([
      {
        name: "prices",
        type: "Array",
        items: { type: "Decimal", options: { precision: 10, scale: 2 } },
      },
      {
        name: "box",
        type: "Object",
        fields: [
          {
            name: "cost",
            type: "Decimal",
            options: { precision: 5, scale: 1 },
          },
        ],
      },
    ])
  })

  it("maps object (row) to Object with nested fields", () => {
    const parsedColumns: Record<string, JSONType> = {
      address: { street: "varchar", zip: "integer" },
    }
    const result = columnsToDefinition({ ...baseOptions, parsedColumns })
    expect(result.fields).toStrictEqual([
      {
        name: "address",
        type: "Object",
        fields: [
          { name: "street", type: "String" },
          { name: "zip", type: "Integer" },
        ],
      },
    ])
  })

  it("maps array of primitives", () => {
    const parsedColumns: Record<string, JSONType> = { tags: ["varchar"] }
    const result = columnsToDefinition({ ...baseOptions, parsedColumns })
    expect(result.fields).toStrictEqual([
      { name: "tags", type: "Array", items: { type: "String" } },
    ])
  })

  it("maps array of objects", () => {
    const parsedColumns: Record<string, JSONType> = {
      dimensions: [{ key: "varchar", value: "varchar" }],
    }
    const result = columnsToDefinition({ ...baseOptions, parsedColumns })
    expect(result.fields).toStrictEqual([
      {
        name: "dimensions",
        type: "Array",
        items: {
          type: "Object",
          fields: [
            { name: "key", type: "String" },
            { name: "value", type: "String" },
          ],
        },
      },
    ])
  })

  it("sets mutation to false for pulled endpoints", () => {
    const parsedColumns: Record<string, JSONType> = { id: "varchar" }
    const result = columnsToDefinition({ ...baseOptions, parsedColumns })
    expect(result.mutation).toBeFalsy()
  })

  describe("naming", () => {
    it.each([
      ["Order-Line", "Order_Line"],
      ["order line", "order_line"],
      ["1abc", "_1abc"],
      ["_id", "id"],
      ["__hidden__", "hidden"],
      ["value_", "value"],
      ["a--b", "a_b"],
      ["---", "field"],
    ])("names column %j %j and keeps the column", (column, name) => {
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: { [column]: "varchar" },
      })
      expect(result.fields).toStrictEqual([{ name, column, type: "String" }])
    })

    it("leaves out column when the name equals it", () => {
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: { order_id: "varchar" },
      })
      expect(result.fields).toStrictEqual([
        { name: "order_id", type: "String" },
      ])
    })

    it("keeps a 128 character column as name without a column", () => {
      const column = "a".repeat(128)
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: { [column]: "varchar" },
      })
      expect(result.fields).toStrictEqual([{ name: column, type: "String" }])
    })

    it("cuts the name of a 129 character column and keeps the column", () => {
      const column = "a".repeat(129)
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: { [column]: "varchar" },
      })
      expect(result.fields).toStrictEqual([
        { column, name: "a".repeat(128), type: "String" },
      ])
    })

    it("names nested struct fields per level, in objects and array items", () => {
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: {
          "Home-Address": { "Street Name": "varchar", zip: "integer" },
          "Line-Items": [{ "Unit-Price": "double" }],
        },
      })
      expect(result.fields).toStrictEqual([
        {
          name: "Home_Address",
          column: "Home-Address",
          type: "Object",
          fields: [
            { name: "Street_Name", column: "Street Name", type: "String" },
            { name: "zip", type: "Integer" },
          ],
        },
        {
          name: "Line_Items",
          column: "Line-Items",
          type: "Array",
          items: {
            type: "Object",
            fields: [
              { name: "Unit_Price", column: "Unit-Price", type: "Float" },
            ],
          },
        },
      ])
    })

    it("allows the same name on different levels", () => {
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: { "a-b": { "a b": "varchar" } },
      })
      expect(result.fields[0]?.fields).toStrictEqual([
        { name: "a_b", column: "a b", type: "String" },
      ])
    })

    it.each(["or", "and", "OR", "And", "oR"])(
      "renames the top-level column %j, which is a filter group key",
      (column) => {
        const result = columnsToDefinition({
          ...baseOptions,
          parsedColumns: { [column]: "varchar" },
        })
        expect(result.fields).toStrictEqual([
          { name: `${column}_`, column, type: "String" },
        ])
      }
    )

    it("renames a column that sanitizes to a group key", () => {
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: { "-or-": "varchar" },
      })
      expect(result.fields).toStrictEqual([
        { name: "or_", column: "-or-", type: "String" },
      ])
    })

    it("keeps group keys as names below the top level", () => {
      const result = columnsToDefinition({
        ...baseOptions,
        parsedColumns: {
          parent: { or: "varchar" },
          list: [{ and: "varchar" }],
        },
      })
      expect(result.fields).toStrictEqual([
        {
          name: "parent",
          type: "Object",
          fields: [{ name: "or", type: "String" }],
        },
        {
          name: "list",
          type: "Array",
          items: { type: "Object", fields: [{ name: "and", type: "String" }] },
        },
      ])
    })

    it("fails when a renamed group key collides with another column", () => {
      expect(() =>
        columnsToDefinition({
          ...baseOptions,
          parsedColumns: { or: "varchar", or_: "varchar" },
        })
      ).toThrow(/"or_" collides with "or".*both become "or_"/u)
    })

    it.each([
      ["root", { "a-b": "varchar", "a b": "varchar" }],
      ["nested", { parent: { "a-b": "varchar", "a b": "varchar" } }],
      ["array item", { parent: [{ "a-b": "varchar", "a b": "varchar" }] }],
    ] as [string, Record<string, JSONType>][])(
      "fails on a collision at %s level",
      (_level, parsedColumns) => {
        expect(() =>
          columnsToDefinition({ ...baseOptions, parsedColumns })
        ).toThrow(PullNamingError)
        expect(() =>
          columnsToDefinition({ ...baseOptions, parsedColumns })
        ).toThrow(
          /"a b" collides with "a-b".*both become "a_b".*create-endpoint/u
        )
      }
    )
  })
})
