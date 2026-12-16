import { describe, expect, it } from "vitest"

import { generateQuery } from "../src"
import type { QueryDialect, Where } from "../src"
import { testTrinoDialect } from "./test-dialect"
import { testTsqlDialect } from "./test-tsql-dialect"

const fields = [{ column: "name", name: "name", type: "String" as const }]

function compileLike(
  operator: string,
  value: string,
  dialect: QueryDialect = testTrinoDialect
) {
  return generateQuery<Record<string, unknown>>({
    catalog: "hive",
    dialect,
    fields,
    schema: "demo",
    selectFields: ["name"],
    sorting: [],
    table: "t",
    userQuery: { name: { [operator]: value } } as unknown as Where,
  })
}

describe("like operators", () => {
  it("escapes the wildcards of the value and declares the escape character", () => {
    const query = compileLike("like", String.raw`50%_a\b`)

    expect(query.sql).toContain(String.raw`"name" like $1 escape '\'`)
    expect(query.parameters).toStrictEqual([
      String.raw`%50\%\_a\\b%`,
      String.raw`%50\%\_a\\b%`,
    ])
  })

  it("keeps the wildcards around the value of the anchored operators", () => {
    expect(compileLike("startsWith", "a_").parameters[0]).toBe(String.raw`a\_%`)
    expect(compileLike("endsWith", "a_").parameters[0]).toBe(String.raw`%a\_`)
  })

  it("keeps the default escape clause for the T-SQL test dialect", () => {
    const query = compileLike("like", "a", testTsqlDialect)
    expect(query.sql).toMatch(/like \$\d+ escape '\\'/u)
  })

  it("emits no escape clause for an empty likeEscapeClause", () => {
    const query = compileLike("like", "a_", {
      ...testTrinoDialect,
      likeEscapeClause: "",
    })
    expect(query.sql).toContain(String.raw`"name" like $1`)
    expect(query.sql).not.toContain("escape")
    expect(query.parameters[0]).toBe(String.raw`%a\_%`)
  })

  it("emits a custom escape clause verbatim", () => {
    const query = compileLike("startsWith", "a", {
      ...testTrinoDialect,
      likeEscapeClause: "escape '!'",
    })
    expect(query.sql).toContain(`"name" like $1 escape '!'`)
  })
})
