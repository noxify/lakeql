// oxlint-disable import/no-named-as-default-member
import type { ParsedColumnType, PrimitiveType } from "@lakeql/datasource"
import fc from "fast-check"
import { describe, expect, it } from "vitest"

import { clickhouseTypeMapper } from "../src/type-mapper"

const parse = (type: string): ParsedColumnType =>
  clickhouseTypeMapper.parseColumnType(type)

const primitive = (type: PrimitiveType): ParsedColumnType => ({
  kind: "primitive",
  type,
})

const unreadable = (sourceType: string): ParsedColumnType => ({
  kind: "unreadable",
  sourceType,
})

describe("ClickHouse type parser: leaves", () => {
  it.each([
    ["String", "String"],
    ["FixedString(4)", "String"],
    ["UUID", "String"],
    ["IPv4", "String"],
    ["IPv6", "String"],
    ["Enum8('a' = 1, 'b' = 2)", "String"],
    ["Enum16('x' = 1)", "String"],
    ["Int8", "Integer"],
    ["Int16", "Integer"],
    ["Int32", "Integer"],
    ["Int64", "BigInt"],
    ["Int128", "BigInt"],
    ["Int256", "BigInt"],
    ["UInt8", "Integer"],
    ["UInt16", "Integer"],
    ["UInt32", "UnsignedInteger"],
    ["UInt64", "BigInt"],
    ["UInt128", "BigInt"],
    ["UInt256", "BigInt"],
    ["Float32", "Float"],
    ["Float64", "Float"],
    ["Bool", "Boolean"],
    ["Date", "Date"],
    ["Date32", "Date"],
    ["DateTime", "DateTime"],
    ["DateTime('Europe/Berlin')", "DateTime"],
    ["DateTime64(3, 'UTC')", "DateTime"],
    ["DateTime64(3, 'Europe/Berlin')", "DateTime"],
    ["uint64", "BigInt"],
  ] as [string, PrimitiveType][])(
    "reads %s as the leaf %s",
    (type, expected) => {
      expect(parse(type)).toStrictEqual(primitive(expected))
    }
  )

  it.each([
    ["Decimal(10, 2)", { precision: 10, scale: 2 }],
    ["Decimal(10,2)", { precision: 10, scale: 2 }],
    ["Decimal(10)", { precision: 10, scale: 0 }],
    ["Decimal32(2)", { precision: 9, scale: 2 }],
    ["Decimal64(4)", { precision: 18, scale: 4 }],
    ["Decimal128(10)", { precision: 38, scale: 10 }],
    ["Decimal256(10)", { precision: 76, scale: 10 }],
    ["Nullable(Decimal(10, 2))", { precision: 10, scale: 2 }],
    ["LowCardinality(Nullable(Decimal(5, 1)))", { precision: 5, scale: 1 }],
  ])(
    "reads %s as a Decimal with its precision and scale",
    (type, parameters) => {
      expect(parse(type)).toStrictEqual({
        kind: "primitive",
        type: "Decimal",
        ...parameters,
      })
    }
  )

  it("reads decimals inside arrays and maps", () => {
    const decimal = {
      kind: "primitive",
      type: "Decimal",
      precision: 10,
      scale: 2,
    }
    expect(parse("Array(Decimal(10, 2))")).toStrictEqual({
      kind: "array",
      item: decimal,
    })
    expect(parse("Map(String, Decimal(10, 2))")).toStrictEqual({
      kind: "map",
      key: primitive("String"),
      value: decimal,
    })
  })

  it.each(["Decimal64(19)", "Decimal32(x)", "Decimal(77)", "Decimal(5, 6)"])(
    "keeps the Decimal leaf of %s without parameters when they are not readable",
    (type) => {
      expect(parse(type)).toStrictEqual(primitive("Decimal"))
    }
  )

  it("maps a type without a known mapping to String", () => {
    expect(parse("Interval(1)")).toStrictEqual(primitive("String"))
    expect(parse("SomethingNew")).toStrictEqual(primitive("String"))
  })

  it("reads quotes, brackets and escapes inside Enum values", () => {
    expect(parse("Enum8('a)b' = 1, 'it\\'s' = 2, '(' = 3)")).toStrictEqual(
      primitive("String")
    )
    expect(parse("Enum8('a''b' = 1)")).toStrictEqual(primitive("String"))
  })

  it("reads time zone names with slashes and underscores", () => {
    expect(
      parse("DateTime64(6, 'America/Argentina/Buenos_Aires')")
    ).toStrictEqual(primitive("DateTime"))
    expect(parse("DateTime('Etc/GMT+5')")).toStrictEqual(primitive("DateTime"))
  })
})

describe("ClickHouse type parser: wrappers", () => {
  it.each([
    "Nullable(Int32)",
    "LowCardinality(Int32)",
    "LowCardinality(Nullable(Int32))",
    "SimpleAggregateFunction(max, Int32)",
    "SimpleAggregateFunction(anyLast, Nullable(Int32))",
    "SimpleAggregateFunction(quantile(0.5), Int32)",
  ])("reads %s as the inner leaf", (type) => {
    expect(parse(type)).toStrictEqual(primitive("Integer"))
  })

  it("reads Nullable(DateTime64(6)) as a DateTime leaf", () => {
    expect(parse("Nullable(DateTime64(6))")).toStrictEqual(
      primitive("DateTime")
    )
  })

  it("reads LowCardinality(Nullable(String)) as a String leaf", () => {
    expect(parse("LowCardinality(Nullable(String))")).toStrictEqual(
      primitive("String")
    )
  })
})

describe("ClickHouse type parser: containers", () => {
  it("reads Array(String)", () => {
    expect(parse("Array(String)")).toStrictEqual({
      kind: "array",
      item: primitive("String"),
    })
  })

  it("reads Array(Nullable(Int32))", () => {
    expect(parse("Array(Nullable(Int32))")).toStrictEqual({
      kind: "array",
      item: primitive("Integer"),
    })
  })

  it("reads a named Tuple as a row in source order", () => {
    expect(parse("Tuple(city String, zip Int32)")).toStrictEqual({
      kind: "row",
      fields: [
        { name: "city", type: primitive("String") },
        { name: "zip", type: primitive("Integer") },
      ],
    })
  })

  it("reads Array(Tuple(a String, b Int32))", () => {
    expect(parse("Array(Tuple(a String, b Int32))")).toStrictEqual({
      kind: "array",
      item: {
        kind: "row",
        fields: [
          { name: "a", type: primitive("String") },
          { name: "b", type: primitive("Integer") },
        ],
      },
    })
  })

  it("reads named elements with nested and wrapped types", () => {
    expect(
      parse(
        "Tuple(tags Array(String), pos Nullable(Float64), at DateTime64(3, 'UTC'))"
      )
    ).toStrictEqual({
      kind: "row",
      fields: [
        { name: "tags", type: { kind: "array", item: primitive("String") } },
        { name: "pos", type: primitive("Float") },
        { name: "at", type: primitive("DateTime") },
      ],
    })
  })

  it("reads quoted element names", () => {
    expect(parse("Tuple(`a b` String, `it``s` Int32)")).toStrictEqual({
      kind: "row",
      fields: [
        { name: "a b", type: primitive("String") },
        { name: "it`s", type: primitive("Integer") },
      ],
    })
  })

  it("keeps an element named like a type", () => {
    expect(parse("Tuple(Date Date, String String)")).toStrictEqual({
      kind: "row",
      fields: [
        { name: "Date", type: primitive("Date") },
        { name: "String", type: primitive("String") },
      ],
    })
  })

  it("reads Map(String, UInt32) with key and value types", () => {
    expect(parse("Map(String, UInt32)")).toStrictEqual({
      kind: "map",
      key: primitive("String"),
      value: primitive("UnsignedInteger"),
    })
  })

  it("reads nested values of a Map", () => {
    expect(
      parse("Map(LowCardinality(String), Array(Tuple(a String, b Int32)))")
    ).toStrictEqual({
      kind: "map",
      key: primitive("String"),
      value: {
        kind: "array",
        item: {
          kind: "row",
          fields: [
            { name: "a", type: primitive("String") },
            { name: "b", type: primitive("Integer") },
          ],
        },
      },
    })
  })

  it("keeps Array(Array(String)) as nested arrays", () => {
    expect(parse("Array(Array(String))")).toStrictEqual({
      kind: "array",
      item: { kind: "array", item: primitive("String") },
    })
  })
})

describe("ClickHouse type parser: unreadable", () => {
  it.each([
    "JSON",
    "JSON(max_dynamic_paths=10)",
    "Variant(String, UInt64)",
    "Dynamic",
    "AggregateFunction(sum, UInt64)",
    "Object('json')",
    "Nested(a String, b Int32)",
    "Point",
    "Polygon",
    "Tuple(String, UInt8)",
    "Tuple(a String, UInt8)",
    "Tuple()",
    "Tuple(a String, a Int32)",
    "Nullable(JSON)",
  ])("marks %s as unreadable and keeps the text", (type) => {
    expect(parse(type)).toStrictEqual(unreadable(type))
  })

  it("marks a nested unreadable type as the whole type", () => {
    expect(parse("Array(JSON)")).toStrictEqual(unreadable("Array(JSON)"))
  })

  it.each([
    "",
    "(",
    ")",
    "Array(",
    "Array(String",
    "Array(String))",
    "Map(String)",
    "Map(String, )",
    "Tuple(a",
    "Enum8('a",
    "Array(String) trailing",
    "%abc",
  ])("marks the malformed text %j as unreadable", (type) => {
    expect(parse(type)).toStrictEqual(unreadable(type))
  })

  it("stops at a depth limit", () => {
    const deep = `${"Array(".repeat(200)}String${")".repeat(200)}`
    expect(parse(deep)).toStrictEqual(unreadable(deep))
    const fine = `${"Array(".repeat(20)}String${")".repeat(20)}`
    expect(parse(fine).kind).toBe("array")
  })

  it("is linear on hostile input", () => {
    const hostile = `Foo(${"(".repeat(200_000)}`
    const started = performance.now()
    expect(parse(hostile).kind).toBe("unreadable")
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe("ClickHouse type parser: totality", () => {
  const alphabet = fc.constantFrom(
    "(",
    ")",
    ",",
    " ",
    "'",
    '"',
    "`",
    "\\",
    "a",
    "Array",
    "Map",
    "Tuple",
    "Nullable",
    "String",
    "Int32",
    "Enum8",
    "SimpleAggregateFunction",
    "1"
  )

  it("never throws and always returns a tree or an unreadable node", () => {
    fc.assert(
      fc.property(fc.array(alphabet, { maxLength: 40 }), (parts) => {
        const type = parts.join("")
        const tree = parse(type)
        expect(["primitive", "array", "row", "map", "unreadable"]).toContain(
          tree.kind
        )
        expect(tree.kind === "unreadable" ? tree.sourceType : type).toBe(type)
      }),
      { numRuns: 2000 }
    )
  })

  it("never throws on arbitrary strings", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (type) => {
        expect(() => parse(type)).not.toThrow()
      }),
      { numRuns: 1000 }
    )
  })
})
