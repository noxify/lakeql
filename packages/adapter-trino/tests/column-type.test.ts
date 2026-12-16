import type { ColumnTypeNode } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { assertHiveColumnNames, renderColumnType } from "../src/column-type"

const varchar: ColumnTypeNode = { kind: "scalar", name: "VARCHAR" }

describe(renderColumnType, () => {
  it.each([
    ["VARCHAR", "VARCHAR"],
    ["BIGINT", "BIGINT"],
    ["DOUBLE", "DOUBLE"],
    ["BOOLEAN", "BOOLEAN"],
    ["TIMESTAMP(3)", "TIMESTAMP(3)"],
  ] as const)("renders scalar %s", (name, expected) => {
    expect(renderColumnType({ kind: "scalar", name })).toBe(expected)
  })

  it("renders a decimal with its precision and scale, also nested", () => {
    const decimal: ColumnTypeNode = { kind: "decimal", precision: 10, scale: 2 }
    expect(renderColumnType(decimal)).toBe("DECIMAL(10, 2)")
    expect(
      renderColumnType({
        kind: "row",
        fields: [{ name: "p", type: { kind: "array", item: decimal } }],
      })
    ).toBe('ROW("p" ARRAY(DECIMAL(10, 2)))')
  })

  it("rejects a decimal above 38 digits or with bad parameters", () => {
    expect(() =>
      renderColumnType({ kind: "decimal", precision: 39, scale: 2 })
    ).toThrow(/at most 38/u)
    expect(() =>
      renderColumnType({ kind: "decimal", precision: 5, scale: 6 })
    ).toThrow(/integer precision and scale/u)
    expect(() =>
      renderColumnType({ kind: "decimal", precision: 1.5, scale: 0 })
    ).toThrow(/integer precision and scale/u)
  })

  it("treats a decimal as a leaf in the name check", () => {
    expect(() =>
      assertHiveColumnNames([
        { name: "price", type: { kind: "decimal", precision: 10, scale: 2 } },
      ])
    ).not.toThrow()
  })

  it("renders nested arrays and rows with quoted field names", () => {
    const node: ColumnTypeNode = {
      kind: "array",
      item: {
        kind: "row",
        fields: [
          { name: "Sku Code", type: varchar },
          {
            name: "dims",
            type: {
              kind: "row",
              fields: [
                { name: "w.h", type: { kind: "scalar", name: "DOUBLE" } },
              ],
            },
          },
        ],
      },
    }
    expect(renderColumnType(node)).toBe(
      'ARRAY(ROW("Sku Code" VARCHAR, "dims" ROW("w.h" DOUBLE)))'
    )
  })

  it.each([
    ['a" VARCHAR, "b'],
    ["x); DROP TABLE t; --"],
    ["/* c */"],
    ["a,b"],
    ["ROW(x"],
  ])(
    "keeps the hostile nested name %j inside one quoted identifier",
    (name) => {
      const rendered = renderColumnType({
        kind: "row",
        fields: [{ name, type: varchar }],
      })
      expect(rendered).toBe(`ROW("${name.replaceAll('"', '""')}" VARCHAR)`)
    }
  )

  it("rejects empty and control-character field names", () => {
    expect(() =>
      renderColumnType({ kind: "row", fields: [{ name: "", type: varchar }] })
    ).toThrow("must not be empty")
    expect(() =>
      renderColumnType({
        kind: "row",
        fields: [{ name: "a\nb", type: varchar }],
      })
    ).toThrow("control characters")
  })

  it("rejects a row without fields and unknown nodes", () => {
    expect(() => renderColumnType({ kind: "row", fields: [] })).toThrow(
      "at least one field"
    )
    expect(() =>
      renderColumnType({ kind: "map" } as unknown as ColumnTypeNode)
    ).toThrow("Unsupported column type node")
  })
})

const row = (name: string): ColumnTypeNode => ({
  kind: "row",
  fields: [{ name, type: varchar }],
})

describe(assertHiveColumnNames, () => {
  it("accepts '-' in a top-level column name", () => {
    expect(() =>
      assertHiveColumnNames([{ name: "Top-Col", type: varchar }])
    ).not.toThrow()
  })

  // Accepted and read back by Trino 479's Hive connector (minitrino probe).
  it.each([
    ["Street Name"],
    ["w.h"],
    ["a..b"],
    ["a$b"],
    ["_a"],
    ["a_1"],
    ["1a"],
    ["straße"],
    ["café"],
    ["名前"],
    ["ab٣"],
  ])("accepts the nested name %j that Hive stores", (name) => {
    expect(() =>
      assertHiveColumnNames([{ name: "shipping", type: row(name) }])
    ).not.toThrow()
  })

  // Refused by the Hive metastore at CREATE TABLE (minitrino probe).
  it.each([
    ["a:b", "':'"],
    ["a,b", "','"],
    ["a<b", "'<'"],
    ["a>b", "'>'"],
    ["a`b", "'`'"],
    ["a(b", "'('"],
    ["a)b", "')'"],
    ["a;b", "';'"],
    ["a'b", "'''"],
    ['a"b', `'"'`],
    ["a#b", "'#'"],
    ["a/b", "'/'"],
    ["a=b", "'='"],
    ["a[b", "'['"],
    ["a]b", "']'"],
    ["a😀b", "'😀'"],
    ["a\tb", "U+0009"],
    ["a\nb", "U+000A"],
    ["a\u00A0b", "U+00A0"],
    ["a\u200Bb", "U+200B"],
  ])("rejects the nested name %j and names %s", (name, shown) => {
    expect(() =>
      assertHiveColumnNames([{ name: "shipping", type: row(name) }])
    ).toThrow(
      `Hive does not allow ${shown} in nested field names; set a different column for "shipping.${name}"`
    )
  })

  // Top-level names: Hive stores every probed character except ',' (minitrino probe).
  it.each([
    ["a-b"],
    ["a:b"],
    ["a<b"],
    ["a(b"],
    ["a;b"],
    ["a'b"],
    ["a=b"],
    ["a😀b"],
  ])("accepts the top-level name %j", (name) => {
    expect(() => assertHiveColumnNames([{ name, type: varchar }])).not.toThrow()
  })

  // Trino refuses top-level names that differ only by case at CREATE TABLE;
  // Hive creates a table with such nested fields, then every write fails
  // (minitrino probe).
  it("rejects two top-level columns that differ only by case", () => {
    expect(() =>
      assertHiveColumnNames([
        { name: "A", type: varchar },
        { name: "a", type: varchar },
      ])
    ).toThrow(
      `Trino does not allow two columns whose names differ only by case; set a different column for "a" ("A" already exists)`
    )
  })

  it("rejects two nested fields of one row that differ only by case", () => {
    const node: ColumnTypeNode = {
      kind: "array",
      item: {
        kind: "row",
        fields: [
          { name: "Ab", type: varchar },
          { name: "aB", type: varchar },
        ],
      },
    }
    expect(() =>
      assertHiveColumnNames([{ name: "items", type: node }])
    ).toThrow(
      `Hive does not allow two nested fields whose names differ only by case; set a different column for "items.aB" ("items.Ab" already exists)`
    )
  })

  it.each([
    ["É", "é"],
    ["ÄÖÜ", "äöü"],
  ])("folds %j and %j like Trino", (first, second) => {
    expect(() =>
      assertHiveColumnNames([
        { name: first, type: varchar },
        { name: second, type: varchar },
      ])
    ).toThrow("differ only by case")
  })

  it("accepts the same name at different levels and names Trino keeps apart", () => {
    expect(() =>
      assertHiveColumnNames([
        { name: "A", type: row("a") },
        { name: "b", type: row("A") },
        { name: "Straße", type: varchar },
        { name: "STRASSE", type: varchar },
      ])
    ).not.toThrow()
  })

  it("rejects ',' in a top-level column name", () => {
    expect(() =>
      assertHiveColumnNames([
        { name: "id", type: varchar },
        { name: "a,b", type: varchar },
      ])
    ).toThrow(
      `Hive does not allow ',' in column names; set a different column for "a,b"`
    )
  })

  it("names the path of a nested field with '-'", () => {
    expect(() =>
      assertHiveColumnNames([{ name: "shipping", type: row("Order-Line") }])
    ).toThrow(
      `Hive does not allow '-' in nested field names; set a different column for "shipping.Order-Line"`
    )
  })

  it("finds the field below arrays and rows", () => {
    const deep: ColumnTypeNode = {
      kind: "array",
      item: {
        kind: "row",
        fields: [{ name: "inner", type: row("a-b") }],
      },
    }
    expect(() =>
      assertHiveColumnNames([{ name: "items", type: deep }])
    ).toThrow(`"items.inner.a-b"`)
  })
})
