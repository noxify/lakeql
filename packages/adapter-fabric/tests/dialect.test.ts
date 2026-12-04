import { generateQuery } from "@lakeql/query-builder"
import type { Where } from "@lakeql/query-builder"
import { DummyDriver, Kysely } from "kysely"
import { describe, expect, it } from "vitest"

import { fabricDialect } from "../src/dialect"

describe("fabricDialect.toUnixTimestamp", () => {
  it("wraps the quoted column in DATEDIFF", () => {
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
      String.raw`DATEDIFF(SECOND, '1970-01-01', "Created-At")`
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

describe("fabricDialect paging without sorting", () => {
  // T-SQL rejects OFFSET ... FETCH without ORDER BY. With `sorting: []` the
  // dialect asks for a fallback order over the selected columns.
  it("orders the first page before OFFSET 0 ROWS", () => {
    const query = compilePage({ limit: 2 }, [])
    expect(query.sql).toMatch(
      /order by "Name" asc OFFSET 0 ROWS FETCH NEXT 2 ROWS ONLY/u
    )
  })

  it("orders a later page before the bound OFFSET", () => {
    const query = compilePage({ limit: 2, offset: 2 }, [])
    expect(countOffsets(query.sql)).toBe(1)
    expect(query.sql).toMatch(
      /order by "Name" asc offset @1 rows FETCH NEXT 2 ROWS ONLY/u
    )
    expect(query.parameters).toStrictEqual([2])
  })

  it("keeps a requested sort and adds no second ORDER BY", () => {
    const query = compilePage({ limit: 2 }, [
      { direction: "desc", field: "name" },
    ])
    expect(query.sql).toContain('order by "Name" desc OFFSET 0 ROWS')
    expect(query.sql).not.toContain('"Name" asc')
  })
})
