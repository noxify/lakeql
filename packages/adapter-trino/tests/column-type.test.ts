import type { ColumnTypeNode } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import {
  assertHiveStructFieldNames,
  renderColumnType,
} from "../src/column-type"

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

describe(assertHiveStructFieldNames, () => {
  it("accepts '-' in a top-level column name", () => {
    expect(() =>
      assertHiveStructFieldNames([{ name: "Top-Col", type: varchar }])
    ).not.toThrow()
  })

  it("accepts a space and other characters in nested names", () => {
    expect(() =>
      assertHiveStructFieldNames([
        { name: "shipping", type: row("Street Name") },
      ])
    ).not.toThrow()
  })

  it("names the path of a nested field with '-'", () => {
    expect(() =>
      assertHiveStructFieldNames([
        { name: "shipping", type: row("Order-Line") },
      ])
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
      assertHiveStructFieldNames([{ name: "items", type: deep }])
    ).toThrow(`"items.inner.a-b"`)
  })
})
