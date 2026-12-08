import type { TrinoClient } from "@lakeql/trino-client"
import { describe, expect, it } from "vitest"

import {
  buildCreateTableSql,
  buildDropTableSql,
  createHiveSeedConnector,
} from "../src/seed/connectors"

const hostile = "a'; DROP SCHEMA x; --"

async function schemaSql(schema: string): Promise<string> {
  const sqls: string[] = []
  const client = {
    query: (req: { sql: string }) => {
      sqls.push(req.sql)
      return Promise.resolve()
    },
  } as unknown as TrinoClient
  await createHiveSeedConnector(client).ensureSchema("hive", schema)
  return sqls[0] ?? ""
}

describe("ensureSchema", () => {
  it("quotes a schema name containing a dash", async () => {
    await expect(schemaSql("my-schema")).resolves.toContain('hive."my-schema"')
  })

  it("keeps a hostile schema name inside one identifier and one literal", async () => {
    const sql = await schemaSql(hostile)
    expect(sql).toContain(`hive."${hostile}"`)
    expect(sql).toContain(`location = 's3a://`)
    expect(sql).toContain(`/a''; DROP SCHEMA x; --'`)
  })

  it("doubles embedded double quotes in the schema identifier", async () => {
    await expect(schemaSql('a"b')).resolves.toContain('hive."a""b"')
  })
})

describe(buildCreateTableSql, () => {
  const base = {
    catalog: "hive",
    schema: "my-schema",
    table: "t-1",
    columns: [
      { name: "id", type: "BIGINT" },
      { name: 'we"ird', type: "ARRAY(VARCHAR)" },
    ],
    bucket: "b",
    s3Prefix: "my-schema/t-1/",
  }

  it("quotes table path, column names and location, leaving types raw", () => {
    const sql = buildCreateTableSql(base as never)
    expect(sql).toContain('hive."my-schema"."t-1"')
    expect(sql).toContain('"id" BIGINT')
    expect(sql).toContain('"we""ird" ARRAY(VARCHAR)')
    expect(sql).toContain("external_location = 's3a://b/my-schema/t-1/'")
  })

  it("doubles single quotes in the external location", () => {
    const sql = buildCreateTableSql({
      ...base,
      s3Prefix: `${hostile}/`,
    } as never)
    expect(sql).toContain(
      `external_location = 's3a://b/a''; DROP SCHEMA x; --/'`
    )
  })
})

describe(buildDropTableSql, () => {
  it("quotes catalog, schema and table", () => {
    expect(
      buildDropTableSql({
        catalog: "my-catalog",
        schema: "s",
        table: 'x"; DROP TABLE y; --',
      })
    ).toBe('DROP TABLE IF EXISTS "my-catalog"."s"."x""; DROP TABLE y; --"')
  })
})
