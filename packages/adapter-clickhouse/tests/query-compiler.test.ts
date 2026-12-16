import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  sql,
} from "kysely"
import { describe, expect, it } from "vitest"

import { ClickHouseQueryCompiler } from "../src/query-compiler"

const MARKER = "marker-value-7731"

function db() {
  return new Kysely<{ t: { a: unknown; b: unknown } }>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (d) => new PostgresIntrospector(d),
      createQueryCompiler: () => new ClickHouseQueryCompiler(),
    },
  })
}

function compileValue(value: unknown) {
  return db().selectFrom("t").select("a").where("a", "=", value).compile()
}

describe(ClickHouseQueryCompiler, () => {
  it.each([
    ["x", "String"],
    [5, "Int64"],
    [-5, "Int64"],
    [1.5, "Float64"],
    [true, "Bool"],
    [new Date("2026-07-01T00:00:00.000Z"), "DateTime64(3, 'UTC')"],
    [10n, "Int128"],
  ] as [unknown, string][])("types %s as %s", (value, type) => {
    const query = compileValue(value)
    expect(query.sql).toBe(`select "a" from "t" where "a" = {p1:${type}}`)
    expect(query.parameters).toStrictEqual([value])
  })

  it.each([
    ["12.50", "Decimal(4, 2)"],
    ["-0.05", "Decimal(2, 2)"],
    ["12", "Decimal(2, 0)"],
    ["0", "Decimal(1, 0)"],
    ["1.55", "Decimal(3, 2)"],
    ["1".repeat(76), "Decimal(76, 0)"],
  ])(
    "binds the decimal %s as %s, with the digits of its own text",
    (text, type) => {
      const value = DecimalValue.parse(text)
      const query = compileValue(value)
      expect(query.sql).toBe(`select "a" from "t" where "a" = {p1:${type}}`)
      expect(query.parameters).toStrictEqual([value])
    }
  )

  it.each([
    [2n ** 63n, "Int128"],
    [18_446_744_073_709_551_615n, "Int128"],
    [-(2n ** 127n), "Int128"],
    [2n ** 127n - 1n, "Int128"],
    [2n ** 127n, "Int256"],
    [-(2n ** 127n) - 1n, "Int256"],
    [2n ** 255n - 1n, "Int256"],
    [2n ** 255n, "UInt256"],
    [2n ** 256n - 1n, "UInt256"],
  ] as [bigint, string][])("binds the bigint %s as %s", (value, type) => {
    const query = compileValue(value)

    expect(query.sql).toBe(`select "a" from "t" where "a" = {p1:${type}}`)
    expect(query.parameters).toStrictEqual([value])
  })

  it.each([2n ** 256n, -(2n ** 255n) - 1n])(
    "rejects the bigint %s outside every integer type before the query",
    (value) => {
      expect(() => compileValue(value)).toThrow(DataSourceValidationError)
      expect(() => compileValue(value)).not.toThrow(String(value))
    }
  )

  it("types a number beyond the safe integer range as Float64", () => {
    expect(compileValue(2 ** 60).sql).toContain("{p1:Float64}")
  })

  it("indexes every parameter occurrence separately", () => {
    const query = db()
      .selectFrom("t")
      .select("a")
      .where("a", "=", "x")
      .where("b", ">", 2)
      .compile()
    expect(query.sql).toBe(
      `select "a" from "t" where "a" = {p1:String} and "b" > {p2:Int64}`
    )
  })

  it.each([
    null,
    undefined,
    {},
    Symbol("s"),
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])("throws a TypeError for %s without the value in the message", (value) => {
    expect(() => compileValue(value)).toThrow(TypeError)
  })

  it("throws a TypeError for an invalid Date", () => {
    expect(() => compileValue(new Date("nope"))).toThrow(TypeError)
  })

  it("does not put a bound marker into the message of a type error", () => {
    expect(() => compileValue({ marker: MARKER })).toThrow(
      /^Unsupported ClickHouse query parameter: object$/u
    )
  })

  it("doubles double quotes and backslashes in identifiers", () => {
    const query = db()
      .selectFrom("t")
      .select(sql.id(String.raw`a"b\c`).as("x"))
      .compile()
    expect(query.sql).toContain(String.raw`"a""b\\c"`)
  })

  it("never puts the value into the SQL text", () => {
    const query = compileValue(MARKER)
    expect(query.sql).not.toContain(MARKER)
    expect(query.parameters).toStrictEqual([MARKER])
  })
})
