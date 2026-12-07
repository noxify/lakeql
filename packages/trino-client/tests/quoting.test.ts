import { http, HttpResponse } from "msw/http"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import type { QueryResult } from "../src"
import { baseStats, createClient, mockUrl, State } from "./helpers"

const statements: string[] = []

const server = setupServer(
  http.post(`${mockUrl}/v1/statement`, async ({ request }) => {
    statements.push(await request.text())
    return HttpResponse.json({
      id: "q1",
      infoUri: `${mockUrl}/ui/query.html?q1`,
      columns: [],
      data: [],
      stats: { ...baseStats, state: State.FINISHED },
      warnings: [],
    } satisfies QueryResult)
  })
)

describe("identifier quoting", () => {
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }))

  afterEach(() => {
    statements.length = 0
  })

  afterAll(() => server.close())

  it("schemas() quotes the catalog", async () => {
    await createClient().schemas({ catalog: "my-catalog" })
    expect(statements).toStrictEqual(['SHOW SCHEMAS from "my-catalog"'])
  })

  it("tables() quotes the catalog and escapes the schema literal", async () => {
    await createClient().tables({ catalog: "my-catalog", schema: "it's" })
    expect(statements).toStrictEqual([
      `SELECT table_name from "my-catalog".information_schema.tables WHERE table_type = 'BASE TABLE' and table_schema='it''s'`,
    ])
  })

  it("views() quotes the catalog and escapes the schema literal", async () => {
    await createClient().views({ catalog: "my-catalog", schema: "it's" })
    expect(statements).toStrictEqual([
      `SELECT table_name from "my-catalog".information_schema.tables WHERE table_type = 'VIEW' and table_schema='it''s'`,
    ])
  })

  it("columns() quotes catalog, schema and table", async () => {
    const client = createClient()
    await client.columns({ catalog: "my-catalog", schema: "s-1", table: "t 1" })
    await client.columns({
      catalog: "c",
      schema: "s",
      table: 'a"b',
      asObject: true,
    })
    expect(statements).toStrictEqual([
      'SHOW COLUMNS from "my-catalog"."s-1"."t 1"',
      'SHOW COLUMNS from "c"."s"."a""b"',
    ])
  })

  it("dropTable() quotes catalog, schema and table", async () => {
    await createClient().dropTable({
      catalog: "my-catalog",
      schema: "s",
      table: 'x"; DROP TABLE y; --',
    })
    expect(statements).toStrictEqual([
      'DROP TABLE IF EXISTS "my-catalog"."s"."x""; DROP TABLE y; --"',
    ])
  })

  it("createTable() quotes names and column names", async () => {
    await createClient().createTable({
      catalog: "my-catalog",
      schema: "s",
      table: "t",
      columns: [
        { name: "id", type: "BIGINT" },
        { name: "first-name", type: "VARCHAR" },
        { name: 'q"x', type: "DECIMAL(10, 2)" },
      ],
      properties: { format: "PARQUET", external_location: "s3a://b/it's" },
    })
    expect(statements).toStrictEqual([
      `CREATE TABLE IF NOT EXISTS "my-catalog"."s"."t" (
  "id" BIGINT,
  "first-name" VARCHAR,
  "q""x" DECIMAL(10, 2)
)
WITH (
  format = 'PARQUET',
  external_location = 's3a://b/it''s'
)`,
    ])
  })

  it("createTable() rejects property keys that are not plain identifiers", async () => {
    await expect(
      createClient().createTable({
        catalog: "c",
        schema: "s",
        table: "t",
        columns: [{ name: "id", type: "BIGINT" }],
        properties: { "format = 'x', y": "z" },
      })
    ).rejects.toThrow(/property/iu)
    expect(statements).toStrictEqual([])
  })

  it("createTable() rejects column types that are not type expressions", async () => {
    await expect(
      createClient().createTable({
        catalog: "c",
        schema: "s",
        table: "t",
        columns: [{ name: "id", type: "BIGINT); DROP TABLE x; --" }],
      })
    ).rejects.toThrow(/type/iu)
    expect(statements).toStrictEqual([])
  })

  it("createTable() accepts parameterised and nested types", async () => {
    await createClient().createTable({
      catalog: "c",
      schema: "s",
      table: "t",
      columns: [
        { name: "a", type: "TIMESTAMP(3) WITH TIME ZONE" },
        { name: "b", type: "ARRAY(VARCHAR)" },
        { name: "c", type: "map(varchar, array(integer))" },
      ],
    })
    expect(statements).toHaveLength(1)
  })
})
