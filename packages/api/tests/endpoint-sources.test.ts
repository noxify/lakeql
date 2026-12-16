import { UnknownDataSourceError } from "@lakeql/config"
import type { DataSource } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import {
  assertEndpointSources,
  EndpointSourceError,
  findEndpointSourceIssues,
} from "../src/endpoint-sources"

/** A runtime stub whose data sources map name → adapter. */
function runtimeWith(
  adapters: Record<string, string>,
  capabilities: Record<string, unknown> = {}
) {
  return {
    getDataSource(name: string): DataSource {
      const adapter = adapters[name]
      if (adapter === undefined) {
        throw new UnknownDataSourceError(name, Object.keys(adapters))
      }
      return { adapter, capabilities } as unknown as DataSource
    },
  }
}

const binding = (
  dataSource: string,
  adapter: string,
  configPath = "/app/a/config.ts"
) => ({
  configPath,
  dataSource,
  adapter,
})

describe(findEndpointSourceIssues, () => {
  it("accepts bindings that match the configured sources", () => {
    const runtime = runtimeWith({ warehouse: "trino", lake: "fabric" })

    expect(
      findEndpointSourceIssues(
        [binding("warehouse", "trino"), binding("lake", "fabric")],
        runtime
      )
    ).toStrictEqual([])
  })

  it("reports an unknown data source with the configured names", () => {
    const [issue] = findEndpointSourceIssues(
      [binding("default", "trino")],
      runtimeWith({ warehouse: "trino" })
    )

    expect(issue?.dataSource).toBe("default")
    expect(issue?.reason).toMatch(/Unknown data source "default".*"warehouse"/u)
  })

  it("reports an adapter mismatch", () => {
    const [issue] = findEndpointSourceIssues(
      [binding("warehouse", "trino")],
      runtimeWith({ warehouse: "fabric" })
    )

    expect(issue?.reason).toBe(
      'generated for adapter "trino", but data source "warehouse" uses adapter "fabric"'
    )
  })

  it("rethrows errors that are not about an unknown source", () => {
    const runtime = {
      getDataSource(): DataSource {
        throw new Error("boom")
      },
    }

    expect(() =>
      findEndpointSourceIssues([binding("warehouse", "trino")], runtime)
    ).toThrow("boom")
  })
})

const decimalBinding = (maxDecimalPrecision: number, adapter = "trino") => ({
  ...binding("warehouse", adapter),
  maxDecimalPrecision,
})
describe("decimal precision", () => {
  it("reports a precision above the adapter limit, without a value", () => {
    const [issue] = findEndpointSourceIssues(
      [decimalBinding(50)],
      runtimeWith({ warehouse: "trino" }, { decimal: { maxPrecision: 38 } })
    )
    expect(issue?.reason).toContain("Decimal precision 50")
    expect(issue?.reason).toContain("at most 38 digits")
  })

  it("accepts a precision at the limit, and 50 on ClickHouse", () => {
    expect(
      findEndpointSourceIssues(
        [decimalBinding(38)],
        runtimeWith({ warehouse: "trino" }, { decimal: { maxPrecision: 38 } })
      )
    ).toStrictEqual([])
    expect(
      findEndpointSourceIssues(
        [decimalBinding(50, "clickhouse")],
        runtimeWith(
          { warehouse: "clickhouse" },
          { decimal: { maxPrecision: 76 } }
        )
      )
    ).toStrictEqual([])
  })

  it("checks nothing without capabilities.decimal or without the export", () => {
    expect(
      findEndpointSourceIssues(
        [decimalBinding(70)],
        runtimeWith({ warehouse: "trino" })
      )
    ).toStrictEqual([])
    expect(
      findEndpointSourceIssues(
        [binding("warehouse", "trino")],
        runtimeWith({ warehouse: "trino" }, { decimal: { maxPrecision: 38 } })
      )
    ).toStrictEqual([])
  })

  it("reports only the adapter mismatch when both are wrong", () => {
    const issues = findEndpointSourceIssues(
      [decimalBinding(50)],
      runtimeWith({ warehouse: "fabric" }, { decimal: { maxPrecision: 38 } })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.reason).toContain("uses adapter")
  })
})
describe(assertEndpointSources, () => {
  it("lists every failing endpoint in one error", () => {
    const runtime = runtimeWith({ warehouse: "fabric" })
    const run = () =>
      assertEndpointSources(
        [
          binding("warehouse", "trino", "/app/a/config.ts"),
          binding("missing", "trino", "/app/b/config.ts"),
        ],
        runtime
      )

    expect(run).toThrow(EndpointSourceError)
    expect(run).toThrow(/2 generated endpoint\(s\)/u)
    expect(run).toThrow(/\/app\/a\/config\.ts/u)
    expect(run).toThrow(/\/app\/b\/config\.ts/u)
  })

  it("does nothing when every binding matches", () => {
    expect(() =>
      assertEndpointSources(
        [binding("warehouse", "trino")],
        runtimeWith({ warehouse: "trino" })
      )
    ).not.toThrow()
  })
})
