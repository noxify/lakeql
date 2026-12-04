import { describe, expect, it } from "vitest"

import { generateQuery } from "../src"
import type { Where } from "../src"
import { testTrinoDialect } from "./test-dialect"

const fields = [{ column: "status", name: "status", type: "String" as const }]

function compile(options: Record<string, unknown>) {
  return generateQuery<Record<string, unknown>>({
    catalog: "hive",
    dialect: testTrinoDialect,
    fields,
    schema: "demo",
    selectFields: ["status"],
    sorting: [],
    table: "t",
    userQuery: { status: options } as unknown as Where,
  })
}

describe("list operators with an empty list", () => {
  it("matches no row for an empty in list, without an invalid in ()", () => {
    const query = compile({ in: [] })

    expect(query.sql).toContain("where 1 = 0")
    expect(query.sql).not.toContain("in ()")
    expect(query.parameters).toStrictEqual([])
  })

  it("matches every row for an empty notIn list, without an invalid not in ()", () => {
    const query = compile({ notIn: [] })

    expect(query.sql).toContain("where 1 = 1")
    expect(query.sql).not.toContain("not in ()")
    expect(query.parameters).toStrictEqual([])
  })

  it("keeps the other operators of the field when the list is empty", () => {
    const query = compile({ eq: "open", in: [] })

    expect(query.sql).toContain(`("status" = $1 and 1 = 0)`)
  })
})
