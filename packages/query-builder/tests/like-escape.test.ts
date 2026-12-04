import { describe, expect, it } from "vitest"

import { generateQuery } from "../src"
import type { Where } from "../src"
import { testTrinoDialect } from "./test-dialect"

const fields = [{ column: "name", name: "name", type: "String" as const }]

function compileLike(operator: string, value: string) {
  return generateQuery<Record<string, unknown>>({
    catalog: "hive",
    dialect: testTrinoDialect,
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
})
