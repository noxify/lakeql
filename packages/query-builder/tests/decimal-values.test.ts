import { DecimalValue } from "@lakeql/datasource"
import type { EndpointFieldNode } from "@lakeql/datasource"
import { sql } from "kysely"
import { describe, expect, it } from "vitest"

import { DECIMAL_TEXT_ALIAS_PREFIX, generateQuery } from "../src"
import type { QueryDialect, Where } from "../src"
import { testTrinoDialect } from "./test-dialect"

const fields: EndpointFieldNode[] = [
  { column: "id", name: "id", type: "Integer" },
  { column: "price", name: "price", type: "Decimal", precision: 10, scale: 2 },
  { column: "cost", name: "cost", type: "Decimal", precision: 10, scale: 2 },
]
/** A dialect with the hook: it casts to text, so the SQL shows what happened. */
const textDialect: QueryDialect = {
  ...testTrinoDialect,
  decimalToText: (column) => sql`cast(${sql.id(column)} as varchar(42))`,
}
function compile(
  options: {
    dialect?: QueryDialect
    selectFields?: string[]
    sortField?: string
    userQuery?: unknown
  } = {}
) {
  return generateQuery<Record<string, unknown>>({
    catalog: "hive",
    dialect: options.dialect ?? testTrinoDialect,
    fields,
    schema: "analytics",
    selectFields: options.selectFields ?? ["id", "price"],
    sorting: [{ direction: "asc", field: options.sortField ?? "id" }],
    table: "events",
    userQuery: (options.userQuery ?? {}) as Where,
  })
}
describe("filter values of decimals", () => {
  it("hands a DecimalValue to the dialect unchanged", () => {
    const value = DecimalValue.parse("12.50")
    const query = compile({ userQuery: { price: { eq: value } } })
    expect(query.parameters).toContain(value)
  })

  it("keeps every DecimalValue of an in list", () => {
    const values = [DecimalValue.parse("1.5"), DecimalValue.parse("-0.05")]
    const query = compile({ userQuery: { price: { in: values } } })
    expect(query.parameters).toStrictEqual(expect.arrayContaining(values))
  })
})
describe("decimal text alias", () => {
  it("selects the column as it is without the dialect hook", () => {
    const query = compile()
    expect(query.sql).not.toContain(DECIMAL_TEXT_ALIAS_PREFIX)
  })

  it("selects a selected Decimal field under the text alias only", () => {
    const query = compile({ dialect: textDialect })
    expect(query.sql).toContain(`as "${DECIMAL_TEXT_ALIAS_PREFIX}price"`)
    expect(query.sql).not.toMatch(/"price" as "price"/u)
  })

  it("adds the text alias and the raw column for a selected sort field", () => {
    const query = compile({ dialect: textDialect, sortField: "price" })
    expect(query.sql).toContain(`as "${DECIMAL_TEXT_ALIAS_PREFIX}price"`)
    expect(query.sql).toMatch(/"price" as "price"/u)
  })

  it("adds the text alias and the raw column for a sort field that is not selected", () => {
    const query = compile({
      dialect: textDialect,
      selectFields: ["id"],
      sortField: "cost",
    })
    expect(query.sql).toContain(`as "${DECIMAL_TEXT_ALIAS_PREFIX}cost"`)
    expect(query.sql).toMatch(/"cost" as "cost"/u)
    expect(query.sql).not.toContain(`${DECIMAL_TEXT_ALIAS_PREFIX}price`)
  })

  it("does not touch a Decimal field that is neither selected nor sorted", () => {
    const query = compile({ dialect: textDialect, selectFields: ["id"] })
    expect(query.sql).not.toContain("cost")
  })

  it("rejects a column whose alias is too long", () => {
    const longName = "c".repeat(120)
    expect(() =>
      generateQuery<Record<string, unknown>>({
        catalog: "hive",
        dialect: textDialect,
        fields: [
          { column: "id", name: "id", type: "Integer" },
          { column: longName, name: "long", type: "Decimal" },
        ],
        schema: "analytics",
        selectFields: ["id", "long"],
        sorting: [{ direction: "asc", field: "id" }],
        table: "events",
        userQuery: {},
      })
    ).toThrow(/too long for the text alias/u)
  })
})
