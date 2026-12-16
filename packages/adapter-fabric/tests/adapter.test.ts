import type { FabricClient } from "@lakeql/fabric-client"
import { describe, expect, it, vi } from "vitest"

import { FabricDataSource } from "../src/adapter"

interface CapturedQuery {
  sql: string
  parameters?: readonly unknown[]
}

/**
 * Builds a fake FabricClient whose `query` records the SQL it receives and
 * returns the supplied rows.
 */
function createFakeClient(rows: Record<string, unknown>[] = []): {
  client: FabricClient
  calls: CapturedQuery[]
} {
  const calls: CapturedQuery[] = []
  const query = vi.fn<(props: CapturedQuery) => Promise<unknown[]>>((props) => {
    calls.push(
      props.parameters === undefined
        ? { sql: props.sql }
        : { sql: props.sql, parameters: props.parameters }
    )
    return Promise.resolve(rows)
  })
  const client = {
    query,
    close: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  }
  return { client: client as unknown as FabricClient, calls }
}

describe(FabricDataSource, () => {
  describe("query()", () => {
    it("forwards bind parameters to the client unchanged", async () => {
      const { client, calls } = createFakeClient()
      const ds = new FabricDataSource(client, "fabric-source")

      await ds.query({ sql: "SELECT 1 WHERE [a] = @1", parameters: ["x"] })

      expect(calls).toStrictEqual([
        { sql: "SELECT 1 WHERE [a] = @1", parameters: ["x"] },
      ])
    })

    // Values are bound as TDS parameters, so control characters are data, not
    // SQL; Fabric accepts them and stores them (live probe on a Lakehouse).
    it("forwards a string parameter with control characters unchanged", async () => {
      const { client, calls } = createFakeClient()
      const ds = new FabricDataSource(client, "fabric-source")

      await ds.query({
        sql: "SELECT 1 WHERE [a] = @1 OR [b] = @2",
        parameters: ["line1\nline2", "a\tb\u0000c"],
      })

      expect(calls).toStrictEqual([
        {
          sql: "SELECT 1 WHERE [a] = @1 OR [b] = @2",
          parameters: ["line1\nline2", "a\tb\u0000c"],
        },
      ])
    })

    it("accepts printable strings and non-string parameters", async () => {
      const { client, calls } = createFakeClient()
      const ds = new FabricDataSource(client, "fabric-source")

      await ds.query({
        sql: "SELECT 1 WHERE [a] = @1",
        parameters: ["plain text ü", 1, null],
      })

      expect(calls).toHaveLength(1)
    })

    it("sends no parameters when the query has none", async () => {
      const { client, calls } = createFakeClient()
      const ds = new FabricDataSource(client, "fabric-source")

      await ds.query({ sql: "SELECT 1" })

      expect(calls).toStrictEqual([{ sql: "SELECT 1" }])
    })
  })

  describe("schemas()", () => {
    it("selects schema_name from the catalog's INFORMATION_SCHEMA.SCHEMATA", async () => {
      const { client, calls } = createFakeClient()
      const ds = new FabricDataSource(client, "fabric-source")

      await ds.schemas("Reporting_LH")

      expect(calls[0]?.sql).toContain(
        "[Reporting_LH].INFORMATION_SCHEMA.SCHEMATA"
      )
    })

    it("excludes system schemas via a NOT IN filter", async () => {
      const { client, calls } = createFakeClient()
      const ds = new FabricDataSource(client, "fabric-source")

      await ds.schemas("Reporting_LH")
      const { sql } = calls[0] ?? { sql: "" }

      expect(sql).toContain("schema_name NOT IN (")
      for (const name of [
        "sys",
        "INFORMATION_SCHEMA",
        "guest",
        "queryinsights",
        "_rsc",
      ]) {
        expect(sql).toContain(`'${name}'`)
      }
    })

    it("excludes db_* role schemas via a LIKE predicate", async () => {
      const { client, calls } = createFakeClient()
      const ds = new FabricDataSource(client, "fabric-source")

      await ds.schemas("Reporting_LH")

      expect(calls[0]?.sql).toContain("schema_name NOT LIKE 'db[_]%'")
    })

    it("maps schema_name from returned rows", async () => {
      const { client } = createFakeClient([
        { schema_name: "analytics" },
        { schema_name: "reporting" },
      ])
      const ds = new FabricDataSource(client, "fabric-source")

      const result = await ds.schemas("Reporting_LH")

      expect(result).toStrictEqual(["analytics", "reporting"])
    })
  })
})
describe("FabricDataSource.columns() with decimals (not checked against a real Fabric)", () => {
  it("asks for precision and scale and reports decimal(p,s)", async () => {
    const { client, calls } = createFakeClient([
      {
        COLUMN_NAME: "price",
        DATA_TYPE: "decimal",
        NUMERIC_PRECISION: 18,
        NUMERIC_SCALE: 2,
        IS_NULLABLE: "NO",
      },
      {
        COLUMN_NAME: "cash",
        DATA_TYPE: "money",
        NUMERIC_PRECISION: 19,
        NUMERIC_SCALE: 4,
        IS_NULLABLE: "YES",
      },
      {
        COLUMN_NAME: "name",
        DATA_TYPE: "nvarchar",
        NUMERIC_PRECISION: null,
        NUMERIC_SCALE: null,
        IS_NULLABLE: "YES",
      },
      {
        COLUMN_NAME: "odd",
        DATA_TYPE: "numeric",
        NUMERIC_PRECISION: null,
        NUMERIC_SCALE: null,
        IS_NULLABLE: "YES",
      },
    ])
    const ds = new FabricDataSource(client, "fabric-source")
    const columns = await ds.columns("lake", "dbo", "t")
    expect(calls[0]?.sql).toContain("NUMERIC_PRECISION, NUMERIC_SCALE")
    expect(columns.map((column) => column.type)).toStrictEqual([
      "decimal(18,2)",
      "money",
      "nvarchar",
      "numeric",
    ])
  })

  it("declares the decimal limit", () => {
    const { client } = createFakeClient()
    expect(
      new FabricDataSource(client, "fabric-source").capabilities.decimal
    ).toStrictEqual({ maxPrecision: 38 })
  })
})
