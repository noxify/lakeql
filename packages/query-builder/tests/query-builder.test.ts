import type { EndpointFieldNode } from "@lakeql/datasource"
import { DataSourceValidationError } from "@lakeql/datasource"
import type { CompiledQuery } from "kysely"
import { describe, expect, it } from "vitest"

import { generateQuery } from "../src"
import type { QueryDialect } from "../src"
import { testTrinoDialect } from "./test-dialect"

interface DummyTableDefinition {
  stringField: string
  numberField: number
  boolField: boolean
}

/** Field map where every API name equals its column. */
const plainFields: EndpointFieldNode[] = [
  { column: "stringField", name: "stringField", type: "String" },
  { column: "numberField", name: "numberField", type: "Integer" },
  { column: "boolField", name: "boolField", type: "Boolean" },
]

/** Field map where the API names differ from the columns. */
const renamedFields: EndpointFieldNode[] = [
  { column: "string-field", name: "stringField", type: "String" },
  { column: "nümber-field", name: "numberField", type: "Integer" },
]

/**
 * Test-only SQL normalizer.
 *
 * Interpolates positional parameters (`$1`, `$2`, …) into the SQL and
 * collapses all runs of whitespace to a single space so that the generated
 * query can be compared against a hand-formatted expected string regardless
 * of indentation. Replaces the former `formatQuery` export, which only ever
 * existed to normalize SQL in this test.
 */
function normalizeSql<T>(query: Pick<CompiledQuery<T>, "sql" | "parameters">) {
  const { parameters, sql: rawSql } = query
  let sql = rawSql
  for (const [index, param] of parameters.entries()) {
    const value = typeof param === "string" ? `'${param}'` : String(param)
    sql = sql.replaceAll(`$${index + 1}`, value)
  }
  return (
    sql
      // collapse all whitespace runs
      .replaceAll(/\s+/gu, " ")
      // normalize spacing around "=" (Kysely emits "1=1", fixtures use "1 = 1")
      .replaceAll(/\s*=\s*/gu, " = ")
      // normalize spacing just inside parentheses (sql-formatter padded them)
      .replaceAll(/\(\s*/gu, "( ")
      .replaceAll(/\s*\)/gu, " )")
      .trim()
      // Kysely lowercases keywords; the hand-formatted fixtures use uppercase.
      // Lower-case both sides so the comparison is keyword-case-insensitive.
      // Identifier casing is covered by the db/get-field-query tests.
      .toLowerCase()
  )
}

describe("Query Builder", () => {
  it("select one field without filter", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {},
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            ORDER BY
              "stringField" ASC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select one field with AND filter", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {
        and: [{ stringField: { eq: "fieldValue" } }],
      },
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
              WHERE
                "stringField" = $1
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            WHERE
                "stringField" = $1
            ORDER BY
              "stringField" ASC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select one field with multiple AND filters", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {
        and: [
          { stringField: { eq: "fieldValue" } },
          { stringField: { eq: "fieldValue2" } },
        ],
      },
    })
    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue", "fieldValue2"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
              WHERE
                (
                  "stringField" = $1
                  AND "stringField" = $2
                )
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            WHERE
              (  
                "stringField" = $1
                AND "stringField" = $2
              )
            ORDER BY
              "stringField" ASC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select one field with OR filter", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {
        or: [
          { stringField: { eq: "fieldValue" } },
          { stringField: { eq: "fieldValue2" } },
        ],
      },
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue", "fieldValue2"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
              WHERE
                (
                  "stringField" = $1
                  OR "stringField" = $2
                )
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            WHERE
              (  
                "stringField" = $1
                OR "stringField" = $2
              )
            ORDER BY
              "stringField" ASC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select one field with complex filter", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {
        and: [
          { stringField: { eq: "fieldValue" } },
          {
            or: [
              { stringField: { eq: "fieldValue2" } },
              { stringField: { eq: "fieldValue3" } },
            ],
          },
        ],
      },
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue", "fieldValue2", "fieldValue3"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
              WHERE
              (
                "stringField" = $1
                AND (
                  "stringField" = $2
                  OR "stringField" = $3
                )
              )
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            WHERE
            (
              "stringField" = $1
              AND (
                "stringField" = $2
                OR "stringField" = $3
              )
            )
            ORDER BY
              "stringField" ASC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select multiple field without filter", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField", "numberField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {},
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue", "fieldValue2", "fieldValue3"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              "numberField" AS "numberField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            ORDER BY
              "stringField" ASC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select one field multiple sortings", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [
        { direction: "asc", field: "stringField" },
        { direction: "desc", field: "numberField" },
      ],
      table: "dummy_table",
      userQuery: {},
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              "numberField" AS "numberField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            ORDER BY
              "stringField" ASC,
              "numberField" DESC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC,
          "records"."numberField" DESC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select one field with custom paging ( limit )", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      paging: {
        limit: 250,
      },
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {},
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            ORDER BY
              "stringField" ASC
            FETCH FIRST
              250 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select one field with custom paging ( limit & offset )", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      paging: {
        limit: 250,
        offset: 250,
      },
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {},
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            ORDER BY
              "stringField" ASC
            OFFSET 250
            FETCH NEXT
              250 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select one field with custom paging ( offset )", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      fields: plainFields,
      catalog: "hive",
      paging: {
        offset: 200,
      },
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery: {},
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue"],
      sql: `
        WITH
          "total_count" AS (
              SELECT
                count(*) AS "__lakeql_total_records"
              FROM
                "hive"."demo_sales"."dummy_table"
          ),
          "records" AS (
            SELECT
              "stringField" AS "stringField",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            ORDER BY
              "stringField" ASC
            OFFSET 200
            FETCH NEXT
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."stringField" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select with a field map that renames columns without filter", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField", "numberField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      fields: renamedFields,
      userQuery: {},
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue"],
      sql: `
        WITH
          "total_count" AS (
            SELECT
              count(*) AS "__lakeql_total_records"
            FROM
              "hive"."demo_sales"."dummy_table"
          ),
          "records" AS (
            SELECT
              "string-field" as "string-field",
              "nümber-field" as "nümber-field",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            ORDER BY
              "string-field" ASC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."string-field" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })

  it("select with a field map that renames columns with filter", () => {
    const query = generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField", "numberField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      fields: renamedFields,
      userQuery: {
        and: [
          {
            stringField: {
              eq: "fieldValue",
            },
          },
        ],
      },
    })

    const generatedQuery = normalizeSql(query)

    const expectedQuery = normalizeSql({
      parameters: ["fieldValue"],
      sql: `
        WITH
          "total_count" AS (
            SELECT
              count(*) AS "__lakeql_total_records"
            FROM
              "hive"."demo_sales"."dummy_table"
            WHERE
              "string-field" = 'fieldValue'
          ),
          "records" AS (
            SELECT
              "string-field" as "string-field",
              "nümber-field" as "nümber-field",
              TRUE AS "__lakeql_record_present"
            FROM
              "hive"."demo_sales"."dummy_table"
            WHERE
              "string-field" = 'fieldValue'
            ORDER BY
              "string-field" ASC
            FETCH FIRST
              100 ROWS ONLY
          )
        SELECT
          *
        FROM
          "total_count"
        FULL JOIN "records" ON 1 = 1
        ORDER BY
          "records"."string-field" ASC
        `,
    })

    expect(generatedQuery).toStrictEqual(expectedQuery)
  })
})

/** Runs `generateQuery` and returns the error it throws, if any. */
const rejected = (
  userQuery: Record<string, unknown>,
  dialect: QueryDialect = testTrinoDialect
): unknown => {
  try {
    generateQuery<DummyTableDefinition>({
      dialect,
      fields: plainFields,
      catalog: "hive",
      schema: "demo_sales",
      selectFields: ["stringField"],
      sorting: [{ direction: "asc", field: "stringField" }],
      table: "dummy_table",
      userQuery,
    })
  } catch (error) {
    return error
  }
  return undefined
}

describe("Query Builder column references", () => {
  const specialFields: EndpointFieldNode[] = [
    { column: "Order.Date", name: "order_date", type: "Date" },
    { column: "Event Time", name: "event_time", type: "DateTime" },
    { column: 'Quote"Col', name: "quote_col", type: "String" },
    { column: "Region Code", name: "region", type: "String" },
  ]
  const build = (
    props: Partial<Parameters<typeof generateQuery<DummyTableDefinition>>[0]>
  ) =>
    generateQuery<DummyTableDefinition>({
      dialect: testTrinoDialect,
      catalog: "hive",
      fields: specialFields,
      schema: "demo_sales",
      selectFields: ["region"],
      sorting: [],
      table: "dummy_table",
      userQuery: {},
      ...props,
    })

  it("quotes select, filter and sort columns as single identifiers", () => {
    const { sql } = build({
      selectFields: ["order_date", "quote_col"],
      sorting: [{ direction: "desc", field: "order_date" as never }],
      userQuery: { and: [{ region: { eq: "EU" } }] },
    })
    expect(sql).toContain(String.raw`"Order.Date" as "Order.Date"`)
    expect(sql).toContain(String.raw`"Quote""Col" as "Quote""Col"`)
    expect(sql).toContain(String.raw`order by "Order.Date" desc`)
    expect(sql).toContain(String.raw`where "Region Code" = $1`)
    expect(sql).toMatch(/1=1 order by "records"\."Order\.Date" desc$/u)
  })

  it("selects a sort field that is not selected so the outer sort can use it", () => {
    const { sql } = build({
      selectFields: ["region"],
      sorting: [{ direction: "asc", field: "event_time" as never }],
    })
    expect(sql).toContain(String.raw`to_unixtime("Event Time") as "Event Time"`)
    expect(sql).toMatch(/1=1 order by "records"\."Event Time" asc$/u)
  })

  it("selects a field that is both selected and sorted only once", () => {
    const { sql } = build({
      selectFields: ["region"],
      sorting: [{ direction: "asc", field: "region" as never }],
    })
    expect(sql.match(/"Region Code" as "Region Code"/gu)).toHaveLength(1)
  })

  it("wraps only root DateTime fields in the timestamp conversion", () => {
    const { sql } = build({ selectFields: ["event_time", "order_date"] })
    expect(sql).toContain(String.raw`to_unixtime("Event Time") as "Event Time"`)
    expect(sql).not.toContain(String.raw`to_unixtime("Order.Date")`)
  })

  it("rejects a name that is not in the field map", () => {
    expect(() => build({ selectFields: ["missing"] })).toThrow(
      'Unknown field "missing"'
    )
    expect(() =>
      build({ userQuery: { and: [{ missing: { eq: "x" } }] } })
    ).toThrow('Unknown field "missing"')
    expect(() =>
      build({ sorting: [{ direction: "asc", field: "missing" as never }] })
    ).toThrow('Unknown field "missing"')
  })

  describe("control characters in filter values", () => {
    it("rejects a string value and names the field", () => {
      const error = rejected({
        and: [{ stringField: { eq: "a\nb" } }],
      })
      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect((error as DataSourceValidationError).field).toBe("stringField")
    })

    it("rejects a string inside a list value", () => {
      const error = rejected({
        stringField: { in: ["ok", "a\u0000b"] },
      })
      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect((error as DataSourceValidationError).field).toBe("stringField")
    })

    it("accepts printable strings", () => {
      expect(rejected({ stringField: { eq: "plain ü" } })).toBeUndefined()
    })

    // A backend that binds values as parameters stores and matches such
    // strings (Fabric probe: newlines in 7 of 43 string columns, and
    // `eq` / `like` on such a value find the row).
    it("keeps control characters when the dialect binds string values", () => {
      const binding: QueryDialect = {
        ...testTrinoDialect,
        bindsStringValues: true,
      }
      expect(
        rejected({ stringField: { eq: "line1\nline2" } }, binding)
      ).toBeUndefined()
      expect(
        rejected({ stringField: { in: ["a\tb", "c\u0000d"] } }, binding)
      ).toBeUndefined()
    })
  })
})
