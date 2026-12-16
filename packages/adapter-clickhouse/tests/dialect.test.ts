import { DataSourceValidationError } from "@lakeql/datasource"
import { generateQuery } from "@lakeql/query-builder"
import type { Where } from "@lakeql/query-builder"
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
} from "kysely"
import { describe, expect, it } from "vitest"

import { ADAPTER_NAME } from "../src/constants"
import { clickhouseDialect } from "../src/dialect"
import { ClickHouseQueryCompiler } from "../src/query-compiler"
import { toNamedParams } from "../src/query-params"

const MARKER = "marker-value-7731"

type Direction = "ASC" | "DESC"

const fields = [
  { column: "order_id", name: "order_id", type: "Integer" as const },
  { column: "status", name: "status", type: "String" as const },
  { column: "created_at", name: "created_at", type: "DateTime" as const },
]

function compile(
  userQuery: Record<string, unknown>,
  options: {
    paging?: { limit?: number; offset?: number }
    sorting?: { field: string; direction: Direction }[]
    selectFields?: string[]
    catalog?: string
    fieldMap?: typeof fields
  } = {}
) {
  return generateQuery<Record<string, unknown>>({
    catalog: options.catalog ?? "clickhouse",
    dialect: clickhouseDialect,
    fields: options.fieldMap ?? fields,
    paging: options.paging,
    schema: "analytics",
    selectFields: options.selectFields ?? ["order_id", "status"],
    sorting: (options.sorting ?? []) as never,
    table: "analytics_sales",
    userQuery: userQuery as unknown as Where,
  })
}

describe("ClickHouse dialect", () => {
  it("exposes the adapter name and Kysely components", () => {
    expect(clickhouseDialect.adapterName).toBe(ADAPTER_NAME)
    expect(clickhouseDialect.createAdapter()).toBeInstanceOf(PostgresAdapter)
    expect(clickhouseDialect.createQueryCompiler()).toBeInstanceOf(
      ClickHouseQueryCompiler
    )
    const database = new Kysely<unknown>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d) => new PostgresIntrospector(d),
        createQueryCompiler: () => new ClickHouseQueryCompiler(),
      },
    })
    expect(clickhouseDialect.createIntrospector(database)).toBeInstanceOf(
      PostgresIntrospector
    )
  })

  it("binds string values and omits the LIKE escape clause", () => {
    expect(clickhouseDialect.bindsStringValues).toBeTruthy()
    expect(clickhouseDialect.likeEscapeClause).toBe("")
  })

  it("selects without a filter", () => {
    const query = compile({})
    expect(query.sql).toBe(
      'with "total_count" as (select count(*) as "__lakeql_total_records" from "analytics"."analytics_sales"), "records" as (select "order_id" as "order_id", "status" as "status", true as "__lakeql_record_present" from "analytics"."analytics_sales" FETCH FIRST 100 ROWS ONLY) select * from "total_count" full join "records" on 1=1'
    )
    expect(query.parameters).toStrictEqual([])
  })

  it("compiles eq with a typed placeholder in both CTEs", () => {
    const query = compile({ status: { eq: "open" } })
    expect(query.sql).toContain('"status" = {p1:String}')
    expect(query.sql).toContain('"status" = {p2:String}')
    expect(query.parameters).toStrictEqual(["open", "open"])
  })

  it("compiles in as one typed placeholder per element", () => {
    const query = compile({ status: { in: ["open", "closed"] } })
    expect(query.sql).toContain('"status" in ({p1:String}, {p2:String})')
    expect(query.sql).toContain('"status" in ({p3:String}, {p4:String})')
  })

  it("compiles like and notLike without an escape clause", () => {
    const like = compile({ status: { like: "50%_a" } })
    expect(like.sql).toContain('"status" like {p1:String}')
    expect(like.sql).not.toContain("escape")
    expect(like.parameters[0]).toBe(String.raw`%50\%\_a%`)
    const notLike = compile({ status: { notLike: "a" } })
    expect(notLike.sql).toContain('not "status" like {p1:String}')
    expect(notLike.sql).not.toContain("escape")
  })

  it("binds wildcards, backslashes and quotes instead of splicing them", () => {
    const value = String.raw`x\'"; drop table t; --`
    const query = compile({ status: { like: value } })
    expect(query.sql).not.toContain("drop table")
    expect(query.sql).not.toContain(`'"`)
    expect(query.parameters[0]).toContain("drop table")
  })

  it("compiles range filters", () => {
    const query = compile({ order_id: { gt: 1, lte: 10 } })
    expect(query.sql).toContain('"order_id" > {p1:Int64}')
    expect(query.sql).toContain('"order_id" <= {p2:Int64}')
  })

  it("sorts by several fields in both selects", () => {
    const query = compile(
      {},
      {
        sorting: [
          { field: "status", direction: "ASC" },
          { field: "order_id", direction: "DESC" },
        ],
      }
    )
    expect(query.sql).toContain('order by "status" asc, "order_id" desc FETCH')
    expect(query.sql).toContain(
      'order by "records"."status" asc, "records"."order_id" desc'
    )
  })

  it("pages without an offset using FETCH FIRST", () => {
    const query = compile({}, { paging: { limit: 10 } })
    expect(query.sql).toContain("FETCH FIRST 10 ROWS ONLY")
    expect(query.sql).not.toContain("offset")
  })

  it("pages with an offset using ROWS FETCH NEXT after the bound offset", () => {
    const query = compile({}, { paging: { limit: 10, offset: 20 } })
    expect(query.sql).toContain(
      "offset {p1:Int64} ROWS FETCH NEXT 10 ROWS ONLY"
    )
    expect(query.parameters).toStrictEqual([20])
  })

  it("compiles the empty-result CTE text with the sentinel literal", () => {
    const query = compile({ status: { eq: "none" } })
    expect(query.sql).toContain('true as "__lakeql_record_present"')
    expect(query.sql).toContain(
      'select * from "total_count" full join "records" on 1=1'
    )
  })

  it("passes control characters in a string filter value as a bound parameter", () => {
    const value = "a\0b\nc\td"
    const query = compile({ status: { eq: value } })
    expect(query.parameters[0]).toBe(value)
    expect(query.sql).not.toContain("\0")
    expect(query.sql).not.toContain("\n")
    expect(toNamedParams(query.parameters).p1).toBe(value)
  })

  it("never puts a marker value into the SQL text", () => {
    const query = compile({
      status: { eq: MARKER, like: MARKER, in: [MARKER] },
    })
    expect(query.sql).not.toContain(MARKER)
  })

  it.each([-1, 1.5, Number.NaN])("rejects limit %s", (limit) => {
    expect(() => compile({}, { paging: { limit } })).toThrow(RangeError)
  })

  it("rejects an invalid offset in the pagination fragment", () => {
    expect(() => clickhouseDialect.pagination(10, 1.5)).toThrow(RangeError)
    expect(() => clickhouseDialect.pagination(10, -1)).toThrow(RangeError)
  })

  it("rejects a catalog other than clickhouse", () => {
    expect(() => compile({}, { catalog: "hive" })).toThrow(
      DataSourceValidationError
    )
  })

  it("wraps DateTime columns in the type-neutral conversion", () => {
    const query = compile({}, { selectFields: ["created_at"] })
    expect(query.sql).toContain(
      `toFloat64(toDateTime64("created_at", 3, 'UTC')) as "created_at"`
    )
  })
})

describe("Date binding for every date column type", () => {
  const instant = new Date("2026-07-01T00:00:00.000Z")
  // Each ClickHouse date column type is a DateTime field in the field map.
  const columns = [
    ["Date", "d_date"],
    ["Date32", "d_date32"],
    ["DateTime64(3, 'UTC')", "d_dt64_utc"],
    ["DateTime64(3, 'Europe/Berlin')", "d_dt64_berlin"],
    ["DateTime('Europe/Berlin')", "d_dt_berlin"],
  ] as const

  it.each(columns)("binds the Date for a %s column", (_type, column) => {
    const fieldMap = [
      { column, name: column, type: "DateTime" as const },
    ] as unknown as typeof fields
    for (const operator of ["eq", "gte"]) {
      const query = compile(
        { [column]: { [operator]: instant } },
        { fieldMap, selectFields: [column] }
      )
      expect(query.sql).toContain(`{p1:DateTime64(3, 'UTC')}`)
      expect(query.sql).toContain(
        `toFloat64(toDateTime64("${column}", 3, 'UTC')) as "${column}"`
      )
      expect(toNamedParams(query.parameters).p1).toBe("2026-07-01 00:00:00.000")
    }
  })

  it("formats a Date with milliseconds", () => {
    const query = compile(
      { created_at: { eq: new Date("2026-07-01T12:34:56.789Z") } },
      { selectFields: ["created_at"] }
    )
    expect(toNamedParams(query.parameters).p1).toBe("2026-07-01 12:34:56.789")
  })
})
