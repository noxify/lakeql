// oxlint-disable vitest/max-expects, vitest/prefer-to-be-truthy, unicorn/consistent-function-scoping
import { describe, expect, it } from "vitest"

import {
  parseWriteType,
  renderWriteType,
  toWriteType,
} from "../src/column-type"
import type { WriteType } from "../src/column-type"

describe(toWriteType, () => {
  it("wraps scalars in Nullable and renders the ClickHouse names", () => {
    const render = (name: Parameters<typeof toWriteType>[0]) =>
      renderWriteType(toWriteType(name, true))
    expect(render({ kind: "scalar", name: "VARCHAR" })).toBe("Nullable(String)")
    expect(render({ kind: "scalar", name: "BIGINT" })).toBe("Nullable(Int64)")
    expect(render({ kind: "scalar", name: "DOUBLE" })).toBe("Nullable(Float64)")
    expect(render({ kind: "scalar", name: "BOOLEAN" })).toBe("Nullable(Bool)")
    expect(render({ kind: "scalar", name: "TIMESTAMP(3)" })).toBe(
      "Nullable(DateTime64(3, 'UTC'))"
    )
  })

  it("leaves a scalar plain when it must not be Nullable", () => {
    expect(
      renderWriteType(toWriteType({ kind: "scalar", name: "BIGINT" }, false))
    ).toBe("Int64")
  })

  it("never wraps arrays and tuples, but their elements", () => {
    const type = toWriteType(
      {
        kind: "array",
        item: {
          kind: "row",
          fields: [
            { name: "city", type: { kind: "scalar", name: "VARCHAR" } },
            { name: "a b", type: { kind: "scalar", name: "BIGINT" } },
          ],
        },
      },
      true
    )
    expect(renderWriteType(type)).toBe(
      'Array(Tuple("city" Nullable(String), "a b" Nullable(Int64)))'
    )
  })

  it("quotes quote and backslash characters in field names", () => {
    const type = toWriteType(
      {
        kind: "row",
        fields: [{ name: 'a"\\', type: { kind: "scalar", name: "VARCHAR" } }],
      },
      false
    )
    expect(renderWriteType(type)).toBe('Tuple("a""\\\\" Nullable(String))')
  })

  it("rejects a row without fields", () => {
    expect(() => toWriteType({ kind: "row", fields: [] }, false)).toThrow(
      "at least one field"
    )
  })
})

describe(parseWriteType, () => {
  it.each([
    ["Int8", 8, true],
    ["UInt8", 8, false],
    ["Int32", 32, true],
    ["UInt64", 64, false],
    ["Int128", 128, true],
    ["UInt256", 256, false],
  ])("reads %s as an integer", (text, bits, signed) => {
    expect(parseWriteType(text)).toStrictEqual({
      kind: "int",
      text,
      bits,
      signed,
    })
  })

  it("reads strings, floats and booleans", () => {
    expect(parseWriteType("String").kind).toBe("string")
    expect(parseWriteType("UUID").kind).toBe("string")
    expect(parseWriteType("Enum8('a' = 1, 'b' = 2)").kind).toBe("string")
    expect(parseWriteType("FixedString(4)")).toMatchObject({
      kind: "string",
      maxBytes: 4,
    })
    expect(parseWriteType("Float32")).toMatchObject({ kind: "float", bits: 32 })
    expect(parseWriteType("Float64")).toMatchObject({ kind: "float", bits: 64 })
    expect(parseWriteType("Bool").kind).toBe("bool")
  })

  it("reads decimals", () => {
    expect(parseWriteType("Decimal(10, 2)")).toMatchObject({
      kind: "decimal",
      precision: 10,
      scale: 2,
    })
    expect(parseWriteType("Decimal64(4)")).toMatchObject({
      kind: "decimal",
      precision: 18,
      scale: 4,
    })
    expect(parseWriteType("Decimal(10)").kind).toBe("unsupported")
  })

  it("builds the write type of a decimal node, Nullable for a leaf", () => {
    const node = { kind: "decimal", precision: 10, scale: 2 } as const
    expect(renderWriteType(toWriteType(node, true))).toBe(
      "Nullable(Decimal(10, 2))"
    )
    expect(renderWriteType(toWriteType(node, false))).toBe("Decimal(10, 2)")
    expect(
      renderWriteType(toWriteType({ kind: "array", item: node }, false))
    ).toBe("Array(Nullable(Decimal(10, 2)))")
  })

  it("rejects a decimal node above 76 digits or with bad parameters", () => {
    expect(() =>
      toWriteType({ kind: "decimal", precision: 77, scale: 2 }, false)
    ).toThrow(/from 1 to 76/u)
    expect(() =>
      toWriteType({ kind: "decimal", precision: 5, scale: 6 }, false)
    ).toThrow(/from 1 to 76/u)
  })

  it("reads dates and date times", () => {
    expect(parseWriteType("Date")).toMatchObject({ kind: "date", wide: false })
    expect(parseWriteType("Date32")).toMatchObject({ kind: "date", wide: true })
    expect(parseWriteType("DateTime('Europe/Berlin')")).toMatchObject({
      kind: "datetime",
      precision: 0,
      wide: false,
    })
    expect(parseWriteType("DateTime64(6, 'UTC')")).toMatchObject({
      kind: "datetime",
      precision: 6,
      wide: true,
    })
    expect(parseWriteType("DateTime64(12)").kind).toBe("unsupported")
  })

  it("keeps Nullable and drops LowCardinality and SimpleAggregateFunction", () => {
    expect(parseWriteType("Nullable(Int32)")).toMatchObject({
      kind: "nullable",
      inner: { kind: "int", bits: 32 },
    })
    expect(parseWriteType("LowCardinality(String)").kind).toBe("string")
    expect(parseWriteType("LowCardinality(Nullable(String))").kind).toBe(
      "nullable"
    )
    expect(
      parseWriteType("SimpleAggregateFunction(sum, UInt64)")
    ).toMatchObject({ kind: "int", bits: 64 })
  })

  it("reads arrays, maps and nested types", () => {
    expect(parseWriteType("Array(Nullable(Int32))")).toMatchObject({
      kind: "array",
      item: { kind: "nullable" },
    })
    expect(parseWriteType("Map(String, Array(Int32))")).toMatchObject({
      kind: "map",
      key: { kind: "string" },
      value: { kind: "array" },
    })
  })

  it("reads named and unnamed tuples", () => {
    const named = parseWriteType("Tuple(city String, zip Nullable(Int32))")
    expect(named).toMatchObject({
      kind: "tuple",
      fields: [
        { name: "city", type: { kind: "string" } },
        { name: "zip", type: { kind: "nullable" } },
      ],
    })
    const unnamed = parseWriteType("Tuple(String, Int32)") as Extract<
      WriteType,
      { kind: "tuple" }
    >
    expect(unnamed.fields.map((field) => field.name)).toStrictEqual([
      undefined,
      undefined,
    ])
  })

  it("reads quoted tuple field names with escapes and commas", () => {
    const type = parseWriteType(
      'Tuple(`a, b` String, "c""d" Int32, `e\\`f` UInt8)'
    ) as Extract<WriteType, { kind: "tuple" }>
    expect(type.fields.map((field) => field.name)).toStrictEqual([
      "a, b",
      'c"d',
      "e`f",
    ])
  })

  it("round-trips a rendered tuple", () => {
    const rendered = renderWriteType(
      toWriteType(
        {
          kind: "row",
          fields: [
            { name: 'a"b', type: { kind: "scalar", name: "VARCHAR" } },
            { name: "x, y", type: { kind: "scalar", name: "BIGINT" } },
          ],
        },
        false
      )
    )
    const parsed = parseWriteType(rendered) as Extract<
      WriteType,
      { kind: "tuple" }
    >
    expect(parsed.fields.map((field) => field.name)).toStrictEqual([
      'a"b',
      "x, y",
    ])
  })

  it.each([
    "JSON",
    "Variant(String, Int32)",
    "Dynamic",
    "AggregateFunction(sum, UInt64)",
    "Nested(a Int32)",
    "Point",
    "Array(",
    "",
    "Tuple()",
    "Tuple(a String, Int32)",
  ])("marks %j as unsupported", (text) => {
    const type = parseWriteType(text)
    const unsupported =
      type.kind === "unsupported" ||
      (type.kind === "array" && type.item.kind === "unsupported")
    expect(unsupported).toBe(true)
  })

  it("stops at an excessive depth instead of recursing without bound", () => {
    const deep = `${"Array(".repeat(200)}Int32${")".repeat(200)}`
    expect(() => parseWriteType(deep)).not.toThrow()
  })
})
