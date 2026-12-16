// oxlint-disable vitest/max-expects, eslint/no-unsafe-optional-chaining
import { DataSourceValidationError } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { ClickHouseDataSource } from "../src/adapter"
import { listObjectsQuery } from "../src/metadata"
import { asClient, createFakeClient } from "./fake-client"

const MARKER = "marker-value-9081"

function build(rows: Record<string, unknown>[] = []) {
  const client = createFakeClient(rows)
  return { client, ds: new ClickHouseDataSource(asClient(client), "ds") }
}

function sentQuery(client: ReturnType<typeof createFakeClient>): {
  query: string
  query_params: Record<string, unknown>
} {
  return client.query.mock.calls[0]?.[0] as never
}

describe("ClickHouse metadata", () => {
  it("lists the single catalog without a request", async () => {
    const { client, ds } = build()
    await expect(ds.catalogs()).resolves.toStrictEqual(["clickhouse"])
    expect(client.query).not.toHaveBeenCalled()
  })

  it("returns nothing for a foreign catalog", async () => {
    const { client, ds } = build()
    await expect(ds.schemas("other")).resolves.toStrictEqual([])
    await expect(ds.tables("other", "analytics")).resolves.toStrictEqual([])
    await expect(ds.views("other", "analytics")).resolves.toStrictEqual([])
    expect(client.query).not.toHaveBeenCalled()
  })

  it("rejects columns() for a foreign catalog", async () => {
    const { client, ds } = build()
    await expect(ds.columns("other", "analytics", "orders")).rejects.toThrow(
      DataSourceValidationError
    )
    expect(client.query).not.toHaveBeenCalled()
  })

  it("lists schemas without system databases", async () => {
    const { client, ds } = build([{ name: "analytics" }, { name: "sales" }])
    await expect(ds.schemas("clickhouse")).resolves.toStrictEqual([
      "analytics",
      "sales",
    ])
    const { query } = sentQuery(client)
    expect(query).toContain("system.databases")
    expect(query).toContain(
      "NOT IN ('system','information_schema','INFORMATION_SCHEMA')"
    )
  })

  it("lists tables with the engine allowlist and hidden-table guard", async () => {
    const { client, ds } = build([{ name: "orders" }])
    await expect(ds.tables("clickhouse", MARKER)).resolves.toStrictEqual([
      "orders",
    ])
    const { query, query_params } = sentQuery(client)
    expect(query).toContain("database = {db:String}")
    expect(query).toContain("is_temporary = 0")
    expect(query).toContain("NOT startsWith(name, '.')")
    expect(query).toContain("engine LIKE '%MergeTree'")
    for (const engine of [
      "'Log'",
      "'TinyLog'",
      "'StripeLog'",
      "'Memory'",
      "'Distributed'",
      "'Merge'",
    ]) {
      expect(query).toContain(engine)
    }
    expect(query).not.toContain("'View'")
    expect(query).not.toContain(MARKER)
    expect(query_params).toStrictEqual({ db: MARKER })
  })

  it("lists views and materialized views", async () => {
    const { client, ds } = build([{ name: "recent_orders" }])
    await expect(ds.views("clickhouse", "analytics")).resolves.toStrictEqual([
      "recent_orders",
    ])
    const { query } = sentQuery(client)
    expect(query).toContain("engine IN ('View','MaterializedView')")
    expect(query).not.toContain("MergeTree")
  })

  it("keeps the allowlist in one function", () => {
    expect(listObjectsQuery("tables")).toContain("%MergeTree")
    expect(listObjectsQuery("views")).toContain("MaterializedView")
  })

  it("maps columns and filters EPHEMERAL columns in SQL", async () => {
    const { client, ds } = build([
      { name: "order_id", type: "UInt64", default_kind: "", comment: "" },
      {
        name: "total",
        type: "Float64",
        default_kind: "MATERIALIZED",
        comment: "order total",
      },
    ])
    const columns = await ds.columns("clickhouse", MARKER, `${MARKER}-t`)
    expect(columns).toStrictEqual([
      {
        name: "order_id",
        type: "UInt64",
        extra: undefined,
        description: undefined,
      },
      {
        name: "total",
        type: "Float64",
        extra: "MATERIALIZED",
        description: "order total",
      },
    ])
    const { query, query_params } = sentQuery(client)
    expect(query).toContain("default_kind != 'EPHEMERAL'")
    expect(query).toContain("ORDER BY position")
    expect(query).not.toContain(MARKER)
    expect(query_params).toStrictEqual({ db: MARKER, t: `${MARKER}-t` })
  })
})

describe("ClickHouse DDL", () => {
  const base = { catalog: "clickhouse", schema: "analytics", table: "orders" }

  it("creates a MergeTree table with mapped types", async () => {
    const { client, ds } = build()
    await ds.createTable({
      ...base,
      columns: [
        { name: "id", type: "bigint" },
        { name: "note", type: "VARCHAR" },
        { name: "created", type: "TIMESTAMP" },
        { name: "precise", type: "TIMESTAMP(6)" },
        { name: 'we"ird', type: "DATE" },
      ],
    })
    expect(client.command).toHaveBeenCalledExactlyOnceWith({
      query:
        'CREATE TABLE "analytics"."orders" ("id" Int64, "note" String, "created" DateTime64(3, \'UTC\'), "precise" DateTime64(6, \'UTC\'), "we""ird" Date) ENGINE = MergeTree ORDER BY tuple()',
    })
  })

  it("maps the closed type vocabulary", async () => {
    const { client, ds } = build()
    const types = [
      ["TEXT", "String"],
      ["STRING", "String"],
      ["INTEGER", "Int32"],
      ["INT", "Int32"],
      ["SMALLINT", "Int16"],
      ["TINYINT", "Int8"],
      ["DOUBLE", "Float64"],
      ["REAL", "Float32"],
      ["BOOLEAN", "Bool"],
    ] as const
    await ds.createTable({
      ...base,
      columns: types.map(([type], index) => ({ name: `c${index}`, type })),
    })
    const { query } = client.command.mock.calls[0]?.[0] as { query: string }
    for (const [index, [, expected]] of types.entries()) {
      expect(query).toContain(`"c${index}" ${expected}`)
    }
  })

  it.each(["MAP(INT, INT)", "TIMESTAMP(10)", "Nullable(Int32)", ""])(
    "rejects unsupported type %j",
    async (type) => {
      const { client, ds } = build()
      await expect(
        ds.createTable({ ...base, columns: [{ name: "id", type }] })
      ).rejects.toThrow("Unsupported column type")
      expect(client.command).not.toHaveBeenCalled()
    }
  )

  it("rejects zero columns and duplicate names", async () => {
    const { client, ds } = build()
    await expect(ds.createTable({ ...base, columns: [] })).rejects.toThrow(
      "at least one column"
    )
    await expect(
      ds.createTable({
        ...base,
        columns: [
          { name: "id", type: "INT" },
          { name: "id", type: "INT" },
        ],
      })
    ).rejects.toThrow("duplicate column name")
    expect(client.command).not.toHaveBeenCalled()
  })

  it("accepts names that differ only in case", async () => {
    const { client, ds } = build()
    await ds.createTable({
      ...base,
      columns: [
        { name: "Id", type: "INT" },
        { name: "id", type: "INT" },
      ],
    })
    expect(client.command).toHaveBeenCalledOnce()
  })

  it("rejects a foreign catalog", async () => {
    const { client, ds } = build()
    await expect(
      ds.createTable({
        ...base,
        catalog: "other",
        columns: [{ name: "id", type: "INT" }],
      })
    ).rejects.toThrow(DataSourceValidationError)
    await expect(ds.dropTable("other", "analytics", "orders")).rejects.toThrow(
      DataSourceValidationError
    )
    expect(client.command).not.toHaveBeenCalled()
  })

  it("drops a table if it exists", async () => {
    const { client, ds } = build()
    await ds.dropTable("clickhouse", "analytics", "orders")
    expect(client.command).toHaveBeenCalledExactlyOnceWith({
      query: 'DROP TABLE IF EXISTS "analytics"."orders"',
    })
  })

  it("classifies a failing command", async () => {
    const { client, ds } = build()
    client.command.mockRejectedValue(
      Object.assign(new Error(MARKER), {
        code: "57",
        type: "TABLE_ALREADY_EXISTS",
      })
    )
    const error = await ds
      .dropTable("clickhouse", "analytics", "orders")
      .catch((error_: unknown) => error_)
    expect((error as Error).message).toBe(
      "ClickHouse query failed: TABLE_ALREADY_EXISTS (code 57)"
    )
  })

  it("quotes the qualified table name without the catalog", () => {
    const { ds } = build()
    expect(
      ds.qualifiedTableName({
        dataSource: "ds",
        adapter: "clickhouse",
        catalog: "clickhouse",
        schema: "analytics",
        tableName: 'or"ders',
      })
    ).toBe('"analytics"."or""ders"')
    expect(() =>
      ds.qualifiedTableName({
        dataSource: "ds",
        adapter: "clickhouse",
        catalog: "other",
        schema: "analytics",
        tableName: "orders",
      })
    ).toThrow(DataSourceValidationError)
  })
})
