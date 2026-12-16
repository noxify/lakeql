import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import { generateQuery } from "@lakeql/query-builder"
import type { Where } from "@lakeql/query-builder"
import { DummyDriver, Kysely } from "kysely"
import { describe, expect, it } from "vitest"

import { fabricDialect } from "../src/dialect"

describe("fabricDialect.toUnixTimestamp", () => {
  // DATEDIFF_BIG alone returns bigint, which the TDS driver delivers as a
  // string; the response transformer needs a number. Dividing by 1000.0 makes
  // it a decimal, which arrives as a JS number with milliseconds (live probe:
  // 2147483648.123 for 2038-01-19T03:14:08.123, no overflow up to 9999).
  it("returns epoch seconds with milliseconds as a decimal, not a bigint", () => {
    const db = new Kysely<{ t: { id: number } }>({
      dialect: {
        createAdapter: () => fabricDialect.createAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => fabricDialect.createIntrospector(d),
        createQueryCompiler: () => fabricDialect.createQueryCompiler(),
      },
    })
    const query = db
      .selectFrom("t")
      .select(fabricDialect.toUnixTimestamp("Created-At").as("ts"))
      .compile()
    expect(query.sql).toContain(
      String.raw`DATEDIFF_BIG(MILLISECOND, '1970-01-01', "Created-At") / 1000.0`
    )
  })

  it("escapes a double quote inside the column name", () => {
    const db = new Kysely<{ t: { id: number } }>({
      dialect: {
        createAdapter: () => fabricDialect.createAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => fabricDialect.createIntrospector(d),
        createQueryCompiler: () => fabricDialect.createQueryCompiler(),
      },
    })
    const query = db
      .selectFrom("t")
      .select(fabricDialect.toUnixTimestamp('a"b').as("ts"))
      .compile()
    expect(query.sql).toContain(String.raw`"a""b"`)
  })
})

describe("fabricDialect.likePatternCharacters", () => {
  const fields = [{ column: "Name", name: "name", type: "String" as const }]

  function compileLike(value: string) {
    return generateQuery<Record<string, unknown>>({
      catalog: "lake",
      dialect: fabricDialect,
      fields,
      schema: "dbo",
      selectFields: ["name"],
      sorting: [],
      table: "t",
      userQuery: { name: { like: value } } as unknown as Where,
    })
  }

  it("declares [ next to % and _", () => {
    expect(fabricDialect.likePatternCharacters).toStrictEqual(["%", "_", "["])
  })

  it("escapes a [ in a LIKE value so that T-SQL reads it as a letter", () => {
    const query = compileLike("[a]_50%")

    expect(query.sql).toContain(String.raw`like @1 escape '\'`)
    expect(query.parameters[0]).toBe(String.raw`%\[a]\_50\%%`)
  })
})

describe("fabricDialect with control characters in a filter value", () => {
  const fields = [{ column: "Notes", name: "notes", type: "String" as const }]

  function compileEq(value: unknown) {
    return generateQuery<Record<string, unknown>>({
      catalog: "lake",
      dialect: fabricDialect,
      fields,
      schema: "dbo",
      selectFields: ["notes"],
      sorting: [{ direction: "asc", field: "notes" }],
      table: "t",
      userQuery: { notes: value } as unknown as Where,
    })
  }

  it("declares that it binds string values", () => {
    expect(fabricDialect.bindsStringValues).toBeTruthy()
  })

  // Fabric stores and matches such values; the query binds them as
  // parameters, so the SQL text never contains them.
  it("binds a newline, a tab and NUL as parameters", () => {
    const query = compileEq({ eq: "line1\nline2", in: ["a\tb", "c\u0000d"] })

    expect(query.parameters).toStrictEqual(
      expect.arrayContaining(["line1\nline2", "a\tb", "c\u0000d"])
    )
    expect([...query.sql].some((char) => char < " ")).toBeFalsy()
  })
})

function compileList(options: Record<string, unknown>) {
  return generateQuery<Record<string, unknown>>({
    catalog: "lake",
    dialect: fabricDialect,
    fields: [{ column: "Status", name: "status", type: "String" as const }],
    schema: "dbo",
    selectFields: ["status"],
    sorting: [],
    table: "t",
    userQuery: { status: options } as unknown as Where,
  })
}

describe("fabricDialect with an empty list", () => {
  it("compiles in [] and notIn [] to comparisons that T-SQL reads", () => {
    expect(compileList({ in: [] }).sql).toContain("where 1 = 0")
    expect(compileList({ notIn: [] }).sql).toContain("where 1 = 1")
  })
})

function compilePage(
  paging: { limit: number; offset?: number },
  sorting: { direction: "asc" | "desc"; field: string }[] = [
    { direction: "asc", field: "name" },
  ]
) {
  return generateQuery<Record<string, unknown>>({
    catalog: "lake",
    dialect: fabricDialect,
    fields: [{ column: "Name", name: "name", type: "String" as const }],
    paging,
    schema: "dbo",
    selectFields: ["name"],
    sorting,
    table: "t",
    userQuery: {},
  })
}

function countOffsets(sqlText: string) {
  return (sqlText.match(/\boffset\b/giu) ?? []).length
}

describe("fabricDialect paging", () => {
  it("emits a single OFFSET 0 clause on the first page", () => {
    const query = compilePage({ limit: 10 })

    expect(countOffsets(query.sql)).toBe(1)
    expect(query.sql).toContain("OFFSET 0 ROWS FETCH NEXT 10 ROWS ONLY")
  })

  it("emits a single bound OFFSET on a later page", () => {
    const query = compilePage({ limit: 10, offset: 20 })

    expect(countOffsets(query.sql)).toBe(1)
    expect(query.sql).toContain("offset @1 rows FETCH NEXT 10 ROWS ONLY")
    expect(query.parameters).toStrictEqual([20])
  })
})

describe("fabricDialect with bigint filter values", () => {
  const fields = [{ column: "Id", name: "id", type: "BigInt" as const }]
  function compileEq(value: unknown) {
    return generateQuery<Record<string, unknown>>({
      catalog: "lake",
      dialect: fabricDialect,
      fields,
      schema: "dbo",
      selectFields: ["id"],
      sorting: [{ direction: "asc", field: "id" }],
      table: "t",
      userQuery: { id: value } as unknown as Where,
    })
  }

  it.each([
    [2n ** 53n + 1n, "9007199254740993"],
    [2n ** 63n - 1n, "9223372036854775807"],
    [-(2n ** 63n), "-9223372036854775808"],
    [5n, "5"],
  ])("binds the bigint %s as the string %s with a cast", (value, text) => {
    const query = compileEq({ eq: value })

    expect(query.sql).toContain("cast(@1 as bigint)")
    expect(query.parameters).toContain(text)
    expect(query.parameters).not.toContain(value)
  })

  it("casts every element of an in list", () => {
    const query = compileEq({ in: [1n, 2n ** 62n] })

    expect(query.sql).toContain("in (cast(@1 as bigint), cast(@2 as bigint))")
    expect(query.parameters).toStrictEqual(
      expect.arrayContaining(["1", "4611686018427387904"])
    )
  })

  it("leaves a number value as a plain parameter", () => {
    const query = compileEq({ eq: 42 })

    expect(query.sql).not.toContain("cast(")
    expect(query.parameters).toContain(42)
  })

  it.each([2n ** 63n, -(2n ** 63n) - 1n])(
    "rejects the bigint %s outside the 64-bit range",
    (value) => {
      expect(() => compileEq({ eq: value })).toThrow(DataSourceValidationError)
    }
  )
})
function render(precision?: number, scale?: number) {
  const db = new Kysely<{ t: { id: number } }>({
    dialect: {
      createAdapter: () => fabricDialect.createAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (d) => fabricDialect.createIntrospector(d),
      createQueryCompiler: () => fabricDialect.createQueryCompiler(),
    },
  })
  return db
    .selectFrom("t")
    .select(
      (
        fabricDialect.decimalToText as NonNullable<
          typeof fabricDialect.decimalToText
        >
      )("Price", precision, scale).as("p")
    )
    .compile().sql
}
describe("fabricDialect.decimalToText (not checked against a real Fabric)", () => {
  it("casts a decimal to text", () => {
    expect(render(18, 2)).toContain('CAST("Price" AS varchar(42))')
    expect(render(38, 10)).toContain('CAST("Price" AS varchar(42))')
  })

  it("uses the CONVERT style for money and smallmoney, and when the shape is unknown", () => {
    expect(render(19, 4)).toContain('CONVERT(varchar(42), "Price", 2)')
    expect(render(10, 4)).toContain('CONVERT(varchar(42), "Price", 2)')
    expect(render()).toContain('CONVERT(varchar(42), "Price", 2)')
  })
})
describe("fabricDialect with decimal filter values", () => {
  const fields = [{ column: "Price", name: "price", type: "Decimal" as const }]
  function compile(value: unknown) {
    return generateQuery<Record<string, unknown>>({
      catalog: "lake",
      dialect: fabricDialect,
      fields,
      schema: "dbo",
      selectFields: ["price"],
      sorting: [{ direction: "asc", field: "price" }],
      table: "t",
      userQuery: { price: value } as unknown as Where,
    })
  }

  it.each([
    ["12.50", "decimal(4,2)"],
    ["-0.05", "decimal(2,2)"],
    ["12", "decimal(2,0)"],
    ["0", "decimal(1,0)"],
  ])("binds %s as text cast to %s", (text, type) => {
    const query = compile({ eq: DecimalValue.parse(text) })
    expect(query.sql).toContain(`cast(@1 as ${type})`)
    expect(query.parameters).toContain(text)
  })

  it("casts every element of an in list", () => {
    const query = compile({
      in: [DecimalValue.parse("1.5"), DecimalValue.parse("2")],
    })
    expect(query.sql).toContain(
      "in (cast(@1 as decimal(2,1)), cast(@2 as decimal(1,0)))"
    )
  })

  it("rejects a value above 38 digits without the value", () => {
    const value = DecimalValue.parse("9".repeat(39))
    expect(() => compile({ eq: value })).toThrow(DataSourceValidationError)
    expect(() => compile({ eq: value })).toThrow(/at most 38 digits/u)
  })
})
