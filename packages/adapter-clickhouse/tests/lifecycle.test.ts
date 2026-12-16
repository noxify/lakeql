import { QueryExecutionError } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { ClickHouseDataSource } from "../src/adapter"
import { asClient, createFakeClient } from "./fake-client"

function build() {
  const client = createFakeClient()
  return { client, ds: new ClickHouseDataSource(asClient(client), "ds") }
}

describe("ClickHouseDataSource lifecycle", () => {
  it("closes the client once however often close() is called", async () => {
    const { client, ds } = build()
    await Promise.all([ds.close(), ds.close()])
    await ds.close()
    expect(client.close).toHaveBeenCalledOnce()
  })

  it("resolves close() when the client fails to close", async () => {
    const { client, ds } = build()
    client.close.mockRejectedValue(new Error("boom"))
    await expect(ds.close()).resolves.toBeUndefined()
  })

  it("rejects every operation after close()", async () => {
    const { client, ds } = build()
    await ds.close()
    const calls = [
      () => ds.query({ sql: "SELECT 1" }),
      () => ds.stream({ sql: "SELECT 1" }),
      () => ds.catalogs(),
      () => ds.schemas("clickhouse"),
      () => ds.tables("clickhouse", "analytics"),
      () => ds.views("clickhouse", "analytics"),
      () => ds.columns("clickhouse", "analytics", "orders"),
      () =>
        ds.createTable({
          catalog: "clickhouse",
          schema: "analytics",
          table: "t",
          columns: [{ name: "id", type: "INTEGER" }],
        }),
      () => ds.dropTable("clickhouse", "analytics", "t"),
    ]
    for (const call of calls) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const error = await call().catch((error_: unknown) => error_)
      expect(error).toBeInstanceOf(QueryExecutionError)
      expect((error as Error).message).toBe("DataSource is closed")
    }
    expect(client.query).not.toHaveBeenCalled()
    expect(client.command).not.toHaveBeenCalled()
  })
})
