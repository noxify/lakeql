import { describe, expect, it } from "vitest"

import { parseColumns, parseColumnsWithIssues } from "../src/index"

const parse = (type: string) =>
  parseColumns([{ name: "c", type, extra: "", description: "" }]).c

describe("parseColumns multi-word and multi-parameter types", () => {
  it.each([
    ["timestamp(3) with time zone", "timestamp(3) with time zone"],
    ["time(3) with time zone", "time(3) with time zone"],
    ["double precision", "double precision"],
    ["decimal(10, 2)", "decimal(10, 2)"],
    ["decimal(10,2)", "decimal(10,2)"],
    ["map(varchar, integer)", "map(varchar, integer)"],
    ["array(decimal(10, 2))", ["decimal(10, 2)"]],
    ["array(timestamp(3) with time zone)", ["timestamp(3) with time zone"]],
    [
      "row(a integer, b array(decimal(10,2)))",
      { a: "integer", b: ["decimal(10,2)"] },
    ],
    ["row(a decimal(10, 2), b integer)", { a: "decimal(10, 2)", b: "integer" }],
    [
      "row(a timestamp(3) with time zone)",
      { a: "timestamp(3) with time zone" },
    ],
    ["array(row(a map(varchar, integer)))", [{ a: "map(varchar, integer)" }]],
  ])("%s", (type, expected) => {
    expect(parse(type)).toStrictEqual(expected)
  })
})

describe("parseColumns row field names", () => {
  it.each([
    ['row("my col" varchar, b integer)', { "my col": "varchar", b: "integer" }],
    ['row("a,b" varchar)', { "a,b": "varchar" }],
    ['row("a(b" varchar)', { "a(b": "varchar" }],
    ['row("a""b" varchar)', { 'a"b': "varchar" }],
    ["row(é varchar)", { é: "varchar" }],
    ["row(名 varchar)", { 名: "varchar" }],
    ["row(1a varchar)", { "1a": "varchar" }],
    ["row(my-col varchar)", { "my-col": "varchar" }],
    ["row(array integer)", { array: "integer" }],
    ["row(a  varchar)", { a: "varchar" }],
  ])("%s", (type, expected) => {
    expect(parse(type)).toStrictEqual(expected)
  })

  it("keeps a row field named __proto__ as an own key", () => {
    const row = parse("row(__proto__ varchar, b integer)") as Record<
      string,
      unknown
    >
    expect(Object.keys(row)).toStrictEqual(["__proto__", "b"])
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype)
  })
})

describe("parseColumns unreadable types", () => {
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
  ])("reports %j as unreadable and keeps the source text", (type) => {
    const result = parseColumnsWithIssues([
      { name: "c", type, extra: "", description: "" },
      { name: "ok", type: "varchar", extra: "", description: "" },
    ])
    expect(result.columns).toStrictEqual({ c: type, ok: "varchar" })
    expect(result.unreadable).toStrictEqual([{ name: "c", type }])
  })

  it("does not report readable columns", () => {
    const result = parseColumnsWithIssues([
      { name: "a", type: "array(varchar)", extra: "", description: "" },
    ])
    expect(result.unreadable).toStrictEqual([])
  })

  it.each([
    "row(a varchar, a integer)",
    'row(a varchar, "a" integer)',
    "array(row(x varchar, y integer, x double))",
    "row(r row(a varchar, a integer))",
  ])("reports %j with a repeated field name as unreadable", (type) => {
    const result = parseColumnsWithIssues([
      { name: "c", type, extra: "", description: "" },
    ])
    expect(result.columns).toStrictEqual({ c: type })
    expect(result.unreadable).toStrictEqual([{ name: "c", type }])
  })

  it("keeps field names that differ only by case", () => {
    const result = parseColumnsWithIssues([
      {
        name: "c",
        type: "row(a varchar, A integer)",
        extra: "",
        description: "",
      },
    ])
    expect(result.columns).toStrictEqual({ c: { a: "varchar", A: "integer" } })
    expect(result.unreadable).toStrictEqual([])
  })

  it("reports a type nested deeper than the parser reads", () => {
    const type = `${"array(".repeat(5000)}varchar${")".repeat(5000)}`
    const result = parseColumnsWithIssues([
      { name: "c", type, extra: "", description: "" },
    ])
    expect(result.unreadable).toStrictEqual([{ name: "c", type }])
  })
})
