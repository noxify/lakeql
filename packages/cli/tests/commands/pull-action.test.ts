import type { ColumnInfo, DataSource } from "@lakeql/datasource"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { reportSkippedTables } from "@/commands/skipped-tables"
import type { SkippedPullTable } from "@/commands/skipped-tables"
import type { GeneratePipelineResult } from "@/pipeline/generate"

import { trinoLikeTypeMapper } from "../pipeline/fixtures/type-mapper"
import { makeStubDataSource } from "../support/mock-datasource"

const mockGenerateEndpoint = vi.fn<(input: unknown) => Promise<unknown>>()

vi.mock(import("@/pipeline/generate"), () => ({
  generateEndpoint: (input: unknown) =>
    mockGenerateEndpoint(input) as Promise<GeneratePipelineResult>,
}))

const { executePull } = await import("@/commands/pull-action")

const columnsByTable: Record<string, ColumnInfo[]> = {
  good: [
    { name: "Order-Line", type: "varchar" },
    { name: "amount", type: "double" },
  ],
  collides: [
    { name: "a-b", type: "varchar" },
    { name: "a b", type: "varchar" },
  ],
  too_long: [{ name: "a".repeat(129), type: "varchar" }],
  also_good: [{ name: "id", type: "varchar" }],
  a_b: [{ name: "id", type: "varchar" }],
  aB: [{ name: "id", type: "varchar" }],
}

function makePullParams(
  tables: string[],
  skipped: SkippedPullTable[],
  columns = (table: string) => Promise.resolve(columnsByTable[table] ?? [])
) {
  return {
    dataSource: makeStubDataSource({
      typeMapper: trinoLikeTypeMapper(),
      columns: vi.fn<DataSource["columns"]>((_catalog, _schema, table) =>
        columns(table)
      ),
    }),
    dataSourceName: "default",
    catalog: "hive",
    schema: "analytics",
    tables,
    resolvedTargetPath: "/tmp/lakeql-out",
    skipRegistry: true,
    skipped,
  }
}

describe(executePull, () => {
  beforeEach(() => {
    mockGenerateEndpoint.mockReset()
    mockGenerateEndpoint.mockResolvedValue(undefined)
  })

  it("generates a table with sanitized names and the raw columns", async () => {
    const skipped: SkippedPullTable[] = []
    await executePull(makePullParams(["good"], skipped))

    expect(skipped).toStrictEqual([])
    expect(mockGenerateEndpoint).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        definition: expect.objectContaining({
          fields: [
            { name: "Order_Line", column: "Order-Line", type: "String" },
            { name: "amount", type: "Float" },
          ],
        }),
      })
    )
  })

  it("warns about a column type it cannot read and generates a String field", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    const skipped: SkippedPullTable[] = []
    await executePull(
      makePullParams(["unreadable"], skipped, () =>
        Promise.resolve([
          { name: "broken", type: "bigint)" },
          { name: "ok", type: "bigint" },
        ])
      )
    )
    const output = log.mock.calls.flat().join("\n")
    log.mockRestore()
    expect(output).toContain("hive.analytics.unreadable")
    expect(output).toContain('"broken"')
    expect(output).toContain("bigint)")
    expect(skipped).toStrictEqual([])
    expect(mockGenerateEndpoint).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        definition: expect.objectContaining({
          fields: [
            { name: "broken", type: "String" },
            { name: "ok", type: "Integer" },
          ],
        }),
      })
    )
  })

  it("parses the column types with the type mapper of the data source", async () => {
    await executePull(
      makePullParams(["nested"], [], () =>
        Promise.resolve([
          { name: "id", type: "bigint" },
          { name: "tags", type: "array(varchar)" },
          { name: "attrs", type: "map(varchar, integer)" },
        ])
      )
    )
    const [[input]] = mockGenerateEndpoint.mock.calls as [[unknown]]
    const { definition } = input as {
      definition: { fields: Record<string, unknown>[] }
    }
    expect(definition.fields).toMatchObject([
      { name: "id", type: "Integer" },
      { name: "tags", type: "Array", items: { type: "String" } },
      {
        name: "attrs",
        type: "Array",
        map: true,
        options: { mapFormat: "entries" },
      },
    ])
  })

  it("writes the resolved map format on map fields", async () => {
    await executePull({
      ...makePullParams(["m"], [], () =>
        Promise.resolve([
          { name: "id", type: "bigint" },
          { name: "attrs", type: "map(varchar, integer)" },
        ])
      ),
      mapFormat: "object",
    })
    const [[input]] = mockGenerateEndpoint.mock.calls as [[unknown]]
    const { definition } = input as {
      definition: { fields: { options?: unknown }[] }
    }
    expect(definition.fields[1]?.options).toStrictEqual({ mapFormat: "object" })
  })

  it("warns about nested arrays and generates String items", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    await executePull(
      makePullParams(["grid"], [], () =>
        Promise.resolve([
          { name: "id", type: "bigint" },
          { name: "grid", type: "array(array(varchar))" },
        ])
      )
    )
    const output = log.mock.calls.flat().join("\n")
    log.mockRestore()
    expect(output).toContain("hive.analytics.grid")
    expect(output).toContain("array of arrays")
  })

  it("records the pulled data source in the definition", async () => {
    await executePull({
      ...makePullParams(["good"], []),
      dataSourceName: "warehouse",
    })

    expect(mockGenerateEndpoint).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        dataSourceName: "warehouse",
        definition: expect.objectContaining({ dataSource: "warehouse" }),
      })
    )
  })

  it("skips a table whose columns collide and still pulls the others", async () => {
    const skipped: SkippedPullTable[] = []
    await executePull(makePullParams(["collides", "also_good"], skipped))

    expect(mockGenerateEndpoint).toHaveBeenCalledOnce()
    expect(skipped).toHaveLength(1)
    expect(skipped[0]?.table).toBe("hive.analytics.collides")
    expect(skipped[0]?.reasons.join("\n")).toContain("create-endpoint")
  })

  it("skips a table whose derived names collide with an earlier table", async () => {
    const skipped: SkippedPullTable[] = []
    await executePull(makePullParams(["a_b", "aB", "also_good"], skipped))
    expect(mockGenerateEndpoint).toHaveBeenCalledTimes(2)
    expect(skipped).toHaveLength(1)
    expect(skipped[0]?.table).toBe("hive.analytics.aB")
    expect(skipped[0]?.reasons.join("\n")).toContain('"a_b"')
    expect(skipped[0]?.reasons.join("\n")).toContain("create-endpoint")
  })

  it("skips a table with a column longer than 128 characters as a validation failure", async () => {
    const skipped: SkippedPullTable[] = []
    await executePull(makePullParams(["too_long", "also_good"], skipped))

    expect(mockGenerateEndpoint).toHaveBeenCalledOnce()
    expect(skipped.map((entry) => entry.table)).toStrictEqual([
      "hive.analytics.too_long",
    ])
    expect(skipped[0]?.reasons.join("\n")).toContain('explicit "column"')
  })

  it("lets connection errors through instead of skipping", async () => {
    const skipped: SkippedPullTable[] = []
    const params = makePullParams(["good"], skipped, () =>
      Promise.reject(new Error("connection lost"))
    )

    await expect(executePull(params)).rejects.toThrow("connection lost")
    expect(skipped).toStrictEqual([])
  })

  it("lets write errors through instead of skipping", async () => {
    mockGenerateEndpoint.mockRejectedValue(new Error("disk full"))
    const skipped: SkippedPullTable[] = []

    await expect(
      executePull(makePullParams(["good"], skipped))
    ).rejects.toThrow("disk full")
    expect(skipped).toStrictEqual([])
  })

  it("reports success only for generated tables", async () => {
    const onItemFinish = vi.fn<(item: string, success: boolean) => void>()
    await executePull({
      ...makePullParams(["good", "collides"], []),
      onItemFinish,
    })

    expect(onItemFinish.mock.calls).toStrictEqual([
      ["good", true],
      ["collides", false],
    ])
  })
})

describe(reportSkippedTables, () => {
  const skipped: SkippedPullTable[] = [
    { table: "hive.analytics.one", reasons: ["  - reason one"] },
  ]

  it("does nothing without skipped tables", () => {
    expect(() => {
      reportSkippedTables([], false)
    }).not.toThrow()
  })

  it("throws BULK_PULL_PARTIAL_FAILURE listing the tables", () => {
    expect(() => {
      reportSkippedTables(skipped, false)
    }).toThrow(
      expect.objectContaining({
        code: "BULK_PULL_PARTIAL_FAILURE",
        details: ["hive.analytics.one:\n  - reason one"],
      })
    )
  })

  it("only warns with allowSkipped", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})

    expect(() => {
      reportSkippedTables(skipped, true)
    }).not.toThrow()
    expect(log).toHaveBeenCalledOnce()

    log.mockRestore()
  })
})
