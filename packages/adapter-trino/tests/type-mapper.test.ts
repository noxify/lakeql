// oxlint-disable import/no-named-as-default-member
import type { ParsedColumnType, PrimitiveType } from "@lakeql/datasource"
import fc from "fast-check"
import { describe, expect, it } from "vitest"

import { trinoTypeMapper } from "../src/type-mapper"

const parse = (type: string): ParsedColumnType =>
  trinoTypeMapper.parseColumnType(type)

const leaf = (
  type: PrimitiveType,
  parameters?: { precision: number; scale: number }
): ParsedColumnType => ({
  kind: "primitive",
  type,
  ...parameters,
})

const unreadable = (sourceType: string): ParsedColumnType => ({
  kind: "unreadable",
  sourceType,
})

const row = (...fields: [string, ParsedColumnType][]): ParsedColumnType => ({
  kind: "row",
  fields: fields.map(([name, type]) => ({ name, type })),
})

describe("Trino type parser: leaves", () => {
  it.each([
    ["varchar", "String"],
    ["char", "String"],
    ["text", "String"],
    ["json", "String"],
    ["uuid", "String"],
    ["varbinary", "String"],
    ["bigint", "BigInt"],
    ["integer", "Integer"],
    ["int", "Integer"],
    ["smallint", "Integer"],
    ["tinyint", "Integer"],
    ["double", "Float"],
    ["real", "Float"],
    ["decimal", "Decimal"],
    ["numeric", "Decimal"],
    ["boolean", "Boolean"],
    ["date", "Date"],
    ["timestamp", "DateTime"],
    ["timestamp with time zone", "DateTime"],
    ["varchar(255)", "String"],
    ["timestamp(3)", "DateTime"],
    ["timestamp(3) with time zone", "DateTime"],
    ["VARCHAR", "String"],
    ["BigInt", "BigInt"],
    ["hyperloglog", "String"],
    ["double precision", "String"],
  ] as [string, PrimitiveType][])(
    "reads %s as the leaf %s",
    (type, expected) => {
      expect(parse(type)).toStrictEqual(
        leaf(
          expected,
          expected === "Decimal" ? { precision: 38, scale: 0 } : undefined
        )
      )
    }
  )

  it.each(["constructor", "__proto__", "toString"])(
    "falls back to String for the inherited member name %s",
    (name) => {
      expect(parse(name)).toStrictEqual(leaf("String"))
    }
  )
})

describe("Trino type parser: decimals", () => {
  it.each([
    ["decimal(10,2)", { precision: 10, scale: 2 }],
    ["decimal(10, 2)", { precision: 10, scale: 2 }],
    ["numeric(38, 10)", { precision: 38, scale: 10 }],
    ["decimal(5)", { precision: 5, scale: 0 }],
    ["decimal", { precision: 38, scale: 0 }],
  ])("reads %s with its precision and scale", (type, parameters) => {
    expect(parse(type)).toStrictEqual(leaf("Decimal", parameters))
  })

  it("keeps the parameters in maps and rows", () => {
    expect(parse("map(varchar(1), decimal(5, 1))")).toStrictEqual({
      kind: "map",
      key: leaf("String"),
      value: leaf("Decimal", { precision: 5, scale: 1 }),
    })
    expect(parse("row(price decimal(10, 2))")).toStrictEqual(
      row(["price", leaf("Decimal", { precision: 10, scale: 2 })])
    )
  })

  it("keeps a leaf without parameters when they are not readable", () => {
    expect(parse("decimal(99, 2)")).toStrictEqual(leaf("Decimal"))
  })
})
describe("Trino type parser: containers", () => {
  it("reads array(varchar)", () => {
    expect(parse("array(varchar)")).toStrictEqual({
      kind: "array",
      item: leaf("String"),
    })
  })

  it("reads parameterised array items whole", () => {
    expect(parse("array(decimal(10, 2))")).toStrictEqual({
      kind: "array",
      item: leaf("Decimal", { precision: 10, scale: 2 }),
    })
    expect(parse("array(timestamp(3) with time zone)")).toStrictEqual({
      kind: "array",
      item: leaf("DateTime"),
    })
  })

  it("reads a row in source order", () => {
    expect(
      parse("row(sub1 varchar, sub2 integer, sub3 boolean)")
    ).toStrictEqual(
      row(
        ["sub1", leaf("String")],
        ["sub2", leaf("Integer")],
        ["sub3", leaf("Boolean")]
      )
    )
  })

  it("keeps the source order of numeric-looking names", () => {
    expect(parse("row(b varchar, 2 integer, 1 integer)")).toStrictEqual(
      row(["b", leaf("String")], ["2", leaf("Integer")], ["1", leaf("Integer")])
    )
  })

  it("reads an array of rows with nesting", () => {
    expect(
      parse(
        "row(name varchar, array_sub1 array(row(sub1 varchar, sub2 array(row(subele1 varchar)))), sub3 boolean)"
      )
    ).toStrictEqual(
      row(
        ["name", leaf("String")],
        [
          "array_sub1",
          {
            kind: "array",
            item: row(
              ["sub1", leaf("String")],
              [
                "sub2",
                { kind: "array", item: row(["subele1", leaf("String")]) },
              ]
            ),
          },
        ],
        ["sub3", leaf("Boolean")]
      )
    )
  })

  it("reads map(varchar, integer) with key and value types", () => {
    expect(parse("map(varchar, integer)")).toStrictEqual({
      kind: "map",
      key: leaf("String"),
      value: leaf("Integer"),
    })
  })

  it("reads a map inside a row and an array", () => {
    expect(parse("array(row(a map(varchar, array(integer))))")).toStrictEqual({
      kind: "array",
      item: row([
        "a",
        {
          kind: "map",
          key: leaf("String"),
          value: { kind: "array", item: leaf("Integer") },
        },
      ]),
    })
  })

  it.each([
    ['row("my col" varchar, b integer)', ["my col", "b"]],
    ['row("a,b" varchar)', ["a,b"]],
    ['row("a(b" varchar)', ["a(b"]],
    ['row("a""b" varchar)', ['a"b']],
    ["row(é varchar)", ["é"]],
    ["row(名 varchar)", ["名"]],
    ["row(1a varchar)", ["1a"]],
    ["row(my-col varchar)", ["my-col"]],
    ["row(array integer)", ["array"]],
    ["row(a  varchar)", ["a"]],
    ["row(__proto__ varchar, b integer)", ["__proto__", "b"]],
    ["row(a varchar, A integer)", ["a", "A"]],
  ] as [string, string[]][])(
    "reads the row field names of %s",
    (type, names) => {
      const parsed = parse(type)
      const fieldNames =
        parsed.kind === "row" ? parsed.fields.map((field) => field.name) : []
      expect(fieldNames).toStrictEqual(names)
    }
  )
})

describe("Trino type parser: unreadable", () => {
  it.each([
    "",
    "   ",
    "array(",
    "array)",
    "array()",
    "row()",
    "row(a varchar",
    "row(varchar)",
    "row(a varchar) row(b integer)",
    "array(varchar), array(integer)",
    "varchar)",
    "row(a varchar, b)",
    'row("a varchar)',
    "map(varchar)",
    "map(varchar, )",
    "map(varchar, integer",
    "row(a varchar, a integer)",
    'row(a varchar, "a" integer)',
    "array(row(x varchar, y integer, x double))",
    "row(r row(a varchar, a integer))",
  ])("reports %j as unreadable and keeps the source text", (type) => {
    expect(parse(type)).toStrictEqual(unreadable(type))
  })

  it("reports a type nested deeper than the parser reads", () => {
    const type = `${"array(".repeat(5000)}varchar${")".repeat(5000)}`
    expect(parse(type)).toStrictEqual(unreadable(type))
  })
})

describe("Trino type parser: totality", () => {
  const alphabet = fc.constantFrom(
    "(",
    ")",
    ",",
    " ",
    '"',
    "array",
    "row",
    "map",
    "varchar",
    "a",
    "1"
  )

  it("never throws and returns a tree or an unreadable node", () => {
    fc.assert(
      fc.property(fc.array(alphabet, { maxLength: 40 }), (parts) => {
        const type = parts.join("")
        const tree = parse(type)
        expect(["primitive", "array", "row", "map", "unreadable"]).toContain(
          tree.kind
        )
      }),
      { numRuns: 2000 }
    )
  })
})
