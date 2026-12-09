import { setTimeout as delay } from "node:timers/promises"

// oxlint-disable vitest/max-expects
import type { DataSource } from "@lakeql/datasource"
import type { ManagedTableDefinition } from "@lakeql/storage"
import type { Files } from "files-sdk"
import { beforeEach, describe, expect, it, vi } from "vitest"

import {
  createHiveTableManager,
  resetAutoDerivationWarning,
} from "../src/hive-table-manager"

// ─── Helpers ─────────────────────────────────────────────────────────────────

function createMockDataSource(): DataSource {
  return {
    adapter: "trino",
    capabilities: { query: true, stream: true, introspection: true, ddl: true },
    query: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]),
    stream: vi.fn<() => Promise<AsyncGenerator<unknown>>>(),
    catalogs: vi.fn<() => Promise<string[]>>(),
    schemas: vi.fn<() => Promise<string[]>>(),
    tables: vi.fn<() => Promise<string[]>>(),
    views: vi.fn<() => Promise<string[]>>(),
    columns: vi.fn<() => Promise<unknown[]>>(),
    createTable: vi.fn<() => Promise<void>>(),
    dropTable: vi.fn<() => Promise<void>>().mockResolvedValue(),
    qualifiedTableName: vi.fn<() => string>(),
    close: vi.fn<() => Promise<void>>(),
  } as unknown as DataSource
}

function createMockFiles(adapterName: string, bucket?: string): Files {
  return {
    adapter: {
      name: adapterName,
      ...(bucket === undefined ? {} : { bucket }),
    },
  } as unknown as Files
}

function createTableDefinition(
  overrides: Partial<ManagedTableDefinition> = {}
): ManagedTableDefinition {
  return {
    catalog: "hive",
    schema: "analytics",
    tableName: "events",
    externalLocation: "s3a://my-bucket/warehouse/events/latest.parquet/",
    columns: [
      { name: "id", type: { kind: "scalar", name: "VARCHAR" } },
      { name: "name", type: { kind: "scalar", name: "VARCHAR" } },
      { name: "created_at", type: { kind: "scalar", name: "TIMESTAMP(3)" } },
    ],
    ...overrides,
  }
}

function partitioned(
  overrides: Partial<ManagedTableDefinition> = {}
): ManagedTableDefinition {
  return createTableDefinition({
    externalLocation: "s3a://my-bucket/warehouse/events/all.parquet/",
    partitionColumns: [
      { name: "region", type: { kind: "scalar", name: "VARCHAR" } },
      { name: "year", type: { kind: "scalar", name: "VARCHAR" } },
    ],
    ...overrides,
  })
}
/** The SQL statements sent through `dataSource.query`, in order. */
function sentSql(dataSource: DataSource): string[] {
  return vi.mocked(dataSource.query).mock.calls.map(([p]) => p.sql)
}
// ─── Tests ───────────────────────────────────────────────────────────────────

describe(createHiveTableManager, () => {
  let mockDataSource: DataSource

  beforeEach(() => {
    vi.clearAllMocks()
    // The manager emits a one-time auto-derivation warning on first use. Mute
    // it by default so unrelated tests stay quiet; the dedicated warning tests
    // below install their own spy (after resetAutoDerivationWarning) to assert.
    vi.spyOn(console, "warn").mockImplementation(() => {})
    mockDataSource = createMockDataSource()
  })

  // ─── URI Scheme Resolution ───────────────────────────────────────────────

  describe("URI scheme resolution", () => {
    it("uses s3a:// for s3 adapter", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      expect(manager.buildExternalLocation("path/to/data/")).toBe(
        "s3a://my-bucket/path/to/data/"
      )
    })

    it("uses s3a:// for minio adapter", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("minio", "my-bucket"),
      })
      expect(manager.buildExternalLocation("warehouse/events/")).toBe(
        "s3a://my-bucket/warehouse/events/"
      )
    })

    it("uses s3a:// for r2 adapter", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("r2", "my-bucket"),
      })
      expect(manager.buildExternalLocation("data/")).toBe(
        "s3a://my-bucket/data/"
      )
    })

    it("uses s3a:// for wasabi adapter", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("wasabi", "my-bucket"),
      })
      expect(manager.buildExternalLocation("data/")).toBe(
        "s3a://my-bucket/data/"
      )
    })

    it("uses gs:// for gcs adapter", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("gcs", "analytics-bucket"),
      })
      expect(manager.buildExternalLocation("warehouse/")).toBe(
        "gs://analytics-bucket/warehouse/"
      )
    })

    it("uses abfss:// for azure adapter", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("azure", "container-name"),
      })
      expect(manager.buildExternalLocation("data/")).toBe(
        "abfss://container-name/data/"
      )
    })

    it("joins the prefix and the path with exactly one slash", () => {
      const trailing = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
        externalLocationPrefix: "s3a://b/",
      })
      expect(trailing.buildExternalLocation("a/b/")).toBe("s3a://b/a/b/")
      expect(trailing.buildExternalLocation("/a/b/")).toBe("s3a://b/a/b/")
      const bare = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
        externalLocationPrefix: "s3a://b",
      })
      expect(bare.buildExternalLocation("/a/b/")).toBe("s3a://b/a/b/")
    })

    it.each(["constructor", "__proto__", "toString"])(
      "defaults to s3a:// for the inherited member name %s",
      (name) => {
        const manager = createHiveTableManager({
          dataSource: mockDataSource,
          files: createMockFiles(name, "my-bucket"),
        })
        expect(manager.buildExternalLocation("data/")).toBe(
          "s3a://my-bucket/data/"
        )
      }
    )

    it("defaults to s3a:// for unknown adapter names", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("some-unknown-provider", "custom-bucket"),
      })
      expect(manager.buildExternalLocation("files/")).toBe(
        "s3a://custom-bucket/files/"
      )
    })

    it("resolves the scheme case-insensitively", () => {
      const gcsUpper = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("GCS", "analytics-bucket"),
      })
      expect(gcsUpper.buildExternalLocation("warehouse/")).toBe(
        "gs://analytics-bucket/warehouse/"
      )

      const azureMixed = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("Azure", "container"),
      })
      expect(azureMixed.buildExternalLocation("data/")).toBe(
        "abfss://container/data/"
      )
    })
  })

  // ─── one-time auto-derivation warning ────────────────────────────────────

  describe("auto-derivation warning", () => {
    it("warns once on auto-derivation and not again for a second manager", () => {
      resetAutoDerivationWarning()
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})

      createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "bucket-a"),
      })
      createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("gcs", "bucket-b"),
      })

      expect(warnSpy).toHaveBeenCalledOnce()
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("auto-derived external location prefix")
      )

      warnSpy.mockRestore()
    })

    it("does not warn when externalLocationPrefix is provided", () => {
      resetAutoDerivationWarning()
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})

      createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "bucket"),
        externalLocationPrefix: "hdfs://namenode:8020/datalake",
      })

      expect(warnSpy).not.toHaveBeenCalled()
      warnSpy.mockRestore()
    })
  })

  // ─── externalLocationPrefix Override ─────────────────────────────────────

  describe("externalLocationPrefix override", () => {
    it("uses externalLocationPrefix verbatim when provided", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("azure", "container"),
        externalLocationPrefix:
          "abfss://analytics@mystorageaccount.dfs.core.windows.net",
      })
      expect(manager.buildExternalLocation("warehouse/events/")).toBe(
        "abfss://analytics@mystorageaccount.dfs.core.windows.net/warehouse/events/"
      )
    })

    it("ignores adapter name and bucket when prefix is provided", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "ignored-bucket"),
        externalLocationPrefix: "hdfs://namenode:8020/datalake",
      })
      expect(manager.buildExternalLocation("path/")).toBe(
        "hdfs://namenode:8020/datalake/path/"
      )
    })

    it("does not require bucket when prefix is provided", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("azure"),
        externalLocationPrefix:
          "abfss://container@account.dfs.core.windows.net",
      })
      expect(manager.buildExternalLocation("data/")).toBe(
        "abfss://container@account.dfs.core.windows.net/data/"
      )
    })
  })

  // ─── Error: Bucket Unavailable ───────────────────────────────────────────

  describe("error when bucket unavailable", () => {
    it("throws when adapter has no bucket and no externalLocationPrefix", () => {
      expect(() =>
        createHiveTableManager({
          dataSource: mockDataSource,
          files: createMockFiles("s3"),
        })
      ).toThrow("cannot resolve bucket")
    })

    it("includes the adapter name in the error message", () => {
      expect(() =>
        createHiveTableManager({
          dataSource: mockDataSource,
          files: createMockFiles("custom-adapter"),
        })
      ).toThrow("custom-adapter")
    })

    it("suggests externalLocationPrefix in the error message", () => {
      expect(() =>
        createHiveTableManager({
          dataSource: mockDataSource,
          files: createMockFiles("azure"),
        })
      ).toThrow("externalLocationPrefix")
    })
  })

  // ─── createTable DDL ─────────────────────────────────────────────────────

  describe("createTable", () => {
    it("generates CREATE TABLE IF NOT EXISTS with quoted identifiers and PARQUET format", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.createTable(createTableDefinition())

      expect(mockDataSource.query).toHaveBeenCalledWith({
        sql: expect.stringContaining("CREATE TABLE IF NOT EXISTS"),
      })
      expect(mockDataSource.query).toHaveBeenCalledWith({
        sql: expect.stringContaining('"hive"."analytics"."events"'),
      })
      expect(mockDataSource.query).toHaveBeenCalledWith({
        sql: expect.stringContaining("format = 'PARQUET'"),
      })
    })

    it("includes all column definitions with quoted names in DDL", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.createTable(createTableDefinition())

      const [call] = vi.mocked(mockDataSource.query).mock.calls
      expect(call?.[0].sql).toContain('"id" VARCHAR')
      expect(call?.[0].sql).toContain('"name" VARCHAR')
      expect(call?.[0].sql).toContain('"created_at" TIMESTAMP')
    })

    it("includes escaped external_location in DDL", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.createTable(
        createTableDefinition({
          externalLocation: "s3a://my-bucket/warehouse/events/latest.parquet/",
        })
      )

      expect(mockDataSource.query).toHaveBeenCalledWith({
        sql: expect.stringContaining(
          "s3a://my-bucket/warehouse/events/latest.parquet/"
        ),
      })
    })

    it("quotes nested field names so a hostile name stays inside its identifier", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      const hostile = "x\" VARCHAR) WITH (external_location='x'); --"
      await manager.createTable(
        createTableDefinition({
          columns: [
            {
              name: "meta",
              type: {
                kind: "row",
                fields: [
                  { name: hostile, type: { kind: "scalar", name: "VARCHAR" } },
                ],
              },
            },
          ],
        })
      )
      const [call] = vi.mocked(mockDataSource.query).mock.calls
      expect(call?.[0].sql).toContain(
        '"meta" ROW("x"" VARCHAR) WITH (external_location=\'x\'); --" VARCHAR)'
      )
    })

    it("rejects a scalar outside the closed set before any DDL runs", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await expect(
        manager.createTable(
          createTableDefinition({
            columns: [
              {
                name: "id",
                type: {
                  kind: "scalar",
                  name: "VARCHAR) WITH (x" as unknown as "VARCHAR",
                },
              },
            ],
          })
        )
      ).rejects.toThrow("Unsupported scalar column type")
      expect(mockDataSource.query).not.toHaveBeenCalled()
    })

    it("renders composite column types (ARRAY, ROW) with quoted field names", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.createTable(
        createTableDefinition({
          columns: [
            {
              name: "tags",
              type: {
                kind: "array",
                item: { kind: "scalar", name: "VARCHAR" },
              },
            },
            {
              name: "meta",
              type: {
                kind: "row",
                fields: [
                  { name: "id", type: { kind: "scalar", name: "BIGINT" } },
                  { name: "Label", type: { kind: "scalar", name: "VARCHAR" } },
                ],
              },
            },
          ],
        })
      )
      const [call] = vi.mocked(mockDataSource.query).mock.calls
      expect(call?.[0].sql).toContain('"tags" ARRAY(VARCHAR)')
      expect(call?.[0].sql).toContain(
        '"meta" ROW("id" BIGINT, "Label" VARCHAR)'
      )
    })
  })
  // ─── dropTable ───────────────────────────────────────────────────────────

  describe("dropTable", () => {
    it("delegates to dataSource.dropTable", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.dropTable("hive", "analytics", "events")

      expect(mockDataSource.dropTable).toHaveBeenCalledWith(
        "hive",
        "analytics",
        "events"
      )
    })
  })

  // ─── recreateTable (Shadow-Table Pattern) ────────────────────────────────

  describe("recreateTable", () => {
    it("creates a shadow table, drops the original, creates the new table, then drops the shadow", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.recreateTable(createTableDefinition())

      const queryCalls = vi.mocked(mockDataSource.query).mock.calls
      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls

      // Step 0: Drop pre-existing shadow
      expect(dropCalls[0]).toStrictEqual([
        "hive",
        "analytics",
        "events__shadow",
      ])

      // Step 1: Create shadow table (CREATE TABLE without IF NOT EXISTS)
      expect(queryCalls[0]?.[0].sql).toContain('"events__shadow"')
      expect(queryCalls[0]?.[0].sql).not.toContain("IF NOT EXISTS")

      // Step 2: Drop original table
      expect(dropCalls[1]).toStrictEqual(["hive", "analytics", "events"])

      // Step 3: Create new table (strict)
      expect(queryCalls[1]?.[0].sql).toContain('"events"')
      expect(queryCalls[1]?.[0].sql).not.toContain("IF NOT EXISTS")

      // Step 4: Drop shadow (cleanup)
      expect(dropCalls[2]).toStrictEqual([
        "hive",
        "analytics",
        "events__shadow",
      ])
    })

    it("propagates DDL error when shadow table creation fails", async () => {
      vi.mocked(mockDataSource.dropTable).mockResolvedValue()
      vi.mocked(mockDataSource.query).mockRejectedValueOnce(
        new Error("Column type mismatch")
      )

      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await expect(
        manager.recreateTable(createTableDefinition())
      ).rejects.toThrow("DDL validation error")
    })

    it("includes the table name in DDL validation errors", async () => {
      vi.mocked(mockDataSource.dropTable).mockResolvedValue()
      vi.mocked(mockDataSource.query).mockRejectedValueOnce(
        new Error("Syntax error")
      )

      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await expect(
        manager.recreateTable(createTableDefinition())
      ).rejects.toThrow("hive.analytics.events")
    })

    it("cleans up shadow table if dropping the original fails", async () => {
      // Shadow drop succeeds (step 0), shadow create succeeds, original drop fails
      vi.mocked(mockDataSource.dropTable)
        .mockResolvedValueOnce() // drop pre-existing shadow
        .mockRejectedValueOnce(new Error("Permission denied")) // drop original fails

      vi.mocked(mockDataSource.query).mockResolvedValueOnce([]) // create shadow

      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await expect(
        manager.recreateTable(createTableDefinition())
      ).rejects.toThrow("could not drop original table")

      // Should attempt to clean up the shadow after failure
      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls
      expect(dropCalls[2]).toStrictEqual([
        "hive",
        "analytics",
        "events__shadow",
      ])
    })

    it("includes recovery info when final creation fails after original was dropped", async () => {
      vi.mocked(mockDataSource.dropTable)
        .mockResolvedValueOnce() // drop pre-existing shadow
        .mockResolvedValueOnce() // drop original

      vi.mocked(mockDataSource.query)
        .mockResolvedValueOnce([]) // create shadow succeeds
        .mockRejectedValueOnce(new Error("Out of resources")) // create real fails

      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await expect(
        manager.recreateTable(createTableDefinition())
      ).rejects.toThrow("Shadow table")
    })

    it("gives two retained shadow tables created in the same millisecond different names", async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date("2026-01-02T03:04:05.678Z"))
      try {
        const manager = createHiveTableManager({
          dataSource: mockDataSource,
          files: createMockFiles("s3", "my-bucket"),
          keepShadowTables: true,
        })
        await manager.recreateTable(createTableDefinition())
        await manager.recreateTable(createTableDefinition())
        const sqls = vi
          .mocked(mockDataSource.query)
          .mock.calls.map((call) => (call[0] as { sql: string }).sql)
          .filter((sql) => sql.includes("__shadow_"))
        const names = sqls.map(
          (sql) => /"(?<name>events__shadow_[^"]+)"/u.exec(sql)?.groups?.name
        )
        expect(names).toHaveLength(2)
        expect(new Set(names).size).toBe(2)
        expect(names[0]).toContain("20260102T030405678Z")
      } finally {
        vi.useRealTimers()
      }
    })

    it("retains shadow tables when keepShadowTables is true", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
        keepShadowTables: true,
      })
      await manager.recreateTable(createTableDefinition())

      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls

      // With keepShadowTables: no pre-existing shadow drop (step 0) and no final cleanup (step 4)
      // Only the original table drop happens
      expect(dropCalls).toHaveLength(1)
      expect(dropCalls[0]).toStrictEqual(["hive", "analytics", "events"])
    })

    it("per-call keepShadowTables:true overrides a false config default", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
        keepShadowTables: false,
      })
      await manager.recreateTable(createTableDefinition(), {
        keepShadowTables: true,
      })

      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls

      // Per-call true → only the original drop happens (no shadow pre-drop/cleanup)
      expect(dropCalls).toHaveLength(1)
      expect(dropCalls[0]).toStrictEqual(["hive", "analytics", "events"])
    })

    it("per-call keepShadowTables:false overrides a true config default", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
        keepShadowTables: true,
      })
      await manager.recreateTable(createTableDefinition(), {
        keepShadowTables: false,
      })

      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls

      // Per-call false → pre-existing shadow drop (step 0), original drop, and
      // final shadow cleanup (step 4) → 3 drops.
      expect(dropCalls).toHaveLength(3)
      expect(dropCalls[0]).toStrictEqual([
        "hive",
        "analytics",
        "events__shadow",
      ])
      expect(dropCalls[1]).toStrictEqual(["hive", "analytics", "events"])
      expect(dropCalls[2]).toStrictEqual([
        "hive",
        "analytics",
        "events__shadow",
      ])
    })

    it("falls back to config default when no per-call option is given", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
        keepShadowTables: true,
      })
      await manager.recreateTable(createTableDefinition(), {})

      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls
      // Config true still applies → only original drop
      expect(dropCalls).toHaveLength(1)
    })
  })

  // ─── recreateTablePair ───────────────────────────────────────────────────

  describe("recreateTablePair", () => {
    it("gives retained pair shadow tables created in the same millisecond different names", async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date("2026-01-02T03:04:05.678Z"))
      try {
        const manager = createHiveTableManager({
          dataSource: mockDataSource,
          files: createMockFiles("s3", "my-bucket"),
          keepShadowTables: true,
        })
        const latestDef = createTableDefinition({ tableName: "events_latest" })
        const allDef = createTableDefinition({ tableName: "events_all" })
        await manager.recreateTablePair(latestDef, allDef)
        await manager.recreateTablePair(latestDef, allDef)
        const names = vi
          .mocked(mockDataSource.query)
          .mock.calls.map(
            (call) =>
              /"(?<name>events_\w+__shadow_[^"]+)"/u.exec(
                (call[0] as { sql: string }).sql
              )?.groups?.name
          )
          .filter((name) => name !== undefined)
        expect(names).toHaveLength(4)
        expect(new Set(names).size).toBe(4)
        expect(names[0]).toContain("20260102T030405678Z")
      } finally {
        vi.useRealTimers()
      }
    })

    it("creates shadows for both tables, drops both originals, creates both real tables, then cleans up shadows", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      const latestDef = createTableDefinition({ tableName: "events_latest" })
      const allDef = createTableDefinition({ tableName: "events_all" })

      await manager.recreateTablePair(latestDef, allDef)

      const queryCalls = vi.mocked(mockDataSource.query).mock.calls
      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls

      // Phase 0: Drop pre-existing shadows
      expect(dropCalls[0]).toStrictEqual([
        "hive",
        "analytics",
        "events_latest__shadow",
      ])
      expect(dropCalls[1]).toStrictEqual([
        "hive",
        "analytics",
        "events_all__shadow",
      ])

      // Phase 1: Create shadow tables
      expect(queryCalls[0]?.[0].sql).toContain('"events_latest__shadow"')
      expect(queryCalls[1]?.[0].sql).toContain('"events_all__shadow"')

      // Phase 2: Drop originals (best-effort via dropTableSafe)
      expect(dropCalls[2]).toStrictEqual(["hive", "analytics", "events_latest"])
      expect(dropCalls[3]).toStrictEqual(["hive", "analytics", "events_all"])

      // Phase 3: Create real tables
      expect(queryCalls[2]?.[0].sql).toContain('"events_latest"')
      expect(queryCalls[2]?.[0].sql).not.toContain("__shadow")
      expect(queryCalls[3]?.[0].sql).toContain('"events_all"')
      expect(queryCalls[3]?.[0].sql).not.toContain("__shadow")

      // Phase 4: Drop shadows (cleanup)
      expect(dropCalls[4]).toStrictEqual([
        "hive",
        "analytics",
        "events_latest__shadow",
      ])
      expect(dropCalls[5]).toStrictEqual([
        "hive",
        "analytics",
        "events_all__shadow",
      ])
    })

    it("propagates error when latest shadow DDL fails", async () => {
      vi.mocked(mockDataSource.dropTable).mockResolvedValue()
      vi.mocked(mockDataSource.query).mockRejectedValueOnce(
        new Error("Invalid column")
      )

      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      const latestDef = createTableDefinition({ tableName: "events_latest" })
      const allDef = createTableDefinition({ tableName: "events_all" })

      await expect(
        manager.recreateTablePair(latestDef, allDef)
      ).rejects.toThrow("DDL validation error for latest table")
    })

    it("cleans up latest shadow when all shadow DDL fails", async () => {
      vi.mocked(mockDataSource.dropTable).mockResolvedValue()
      vi.mocked(mockDataSource.query)
        .mockResolvedValueOnce([]) // latest shadow succeeds
        .mockRejectedValueOnce(new Error("Type mismatch")) // all shadow fails

      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      const latestDef = createTableDefinition({ tableName: "events_latest" })
      const allDef = createTableDefinition({ tableName: "events_all" })

      await expect(
        manager.recreateTablePair(latestDef, allDef)
      ).rejects.toThrow("DDL validation error for all table")

      // Should clean up the successfully created latest shadow
      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls
      expect(dropCalls).toContainEqual([
        "hive",
        "analytics",
        "events_latest__shadow",
      ])
    })

    it("includes recovery info when final creation fails in pair recreate", async () => {
      vi.mocked(mockDataSource.dropTable).mockResolvedValue()
      vi.mocked(mockDataSource.query)
        .mockResolvedValueOnce([]) // latest shadow
        .mockResolvedValueOnce([]) // all shadow
        .mockRejectedValueOnce(new Error("Disk full")) // final creation fails

      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      const latestDef = createTableDefinition({ tableName: "events_latest" })
      const allDef = createTableDefinition({ tableName: "events_all" })

      await expect(
        manager.recreateTablePair(latestDef, allDef)
      ).rejects.toThrow("Shadow tables")
    })

    it("retains shadows when keepShadowTables is true", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
        keepShadowTables: true,
      })
      const latestDef = createTableDefinition({ tableName: "events_latest" })
      const allDef = createTableDefinition({ tableName: "events_all" })

      await manager.recreateTablePair(latestDef, allDef)

      const dropCalls = vi.mocked(mockDataSource.dropTable).mock.calls

      // With keepShadowTables: only the original table drops happen (Phase 2)
      expect(dropCalls).toHaveLength(2)
      expect(dropCalls[0]).toStrictEqual(["hive", "analytics", "events_latest"])
      expect(dropCalls[1]).toStrictEqual(["hive", "analytics", "events_all"])
    })
  })

  // ─── buildExternalLocation ───────────────────────────────────────────────

  // ─── Partitioned tables ──────────────────────────────────────────────────
  // Files in `<name>=<value>` directories are only read through partition
  // columns that the metastore knows. Without them Trino returns no rows
  // (minitrino: storage write with `partitioning: "region"`, SELECT → 0 rows).
  describe("partitioned tables", () => {
    const SYNC =
      "CALL \"hive\".system.sync_partition_metadata(schema_name => 'analytics', table_name => 'events', mode => 'ADD')"

    it("declares the partition columns after the data columns", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.createTable(partitioned())

      const [ddl] = sentSql(mockDataSource)
      expect(ddl).toMatch(
        /"created_at" TIMESTAMP\(3\),\n {2}"region" VARCHAR,\n {2}"year" VARCHAR\n\)/u
      )
      expect(ddl).toContain("partitioned_by = ARRAY['region', 'year']")
    })

    it("registers the partitions after createTable", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.createTable(partitioned())

      expect(sentSql(mockDataSource)).toHaveLength(2)
      expect(sentSql(mockDataSource)[1]).toBe(SYNC)
    })

    it("escapes partition column names in the DDL", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.createTable(
        partitioned({
          partitionColumns: [
            { name: "it's", type: { kind: "scalar", name: "VARCHAR" } },
          ],
        })
      )

      expect(sentSql(mockDataSource)[0]).toContain(
        "partitioned_by = ARRAY['it''s']"
      )
    })

    it("recreateTable registers the partitions of the real table only, after it is created", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.recreateTable(partitioned())

      const all = sentSql(mockDataSource)
      // shadow create, real create, sync
      expect(all).toHaveLength(3)
      expect(all[0]).toContain('"events__shadow"')
      expect(all[0]).toContain("partitioned_by")
      expect(all[1]).toContain('"hive"."analytics"."events"')
      expect(all[2]).toBe(SYNC)
    })

    it("recreateTablePair registers the partitions of the partitioned table only", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.recreateTablePair(
        createTableDefinition({ tableName: "events_latest" }),
        partitioned({ tableName: "events_all" })
      )

      const calls = sentSql(mockDataSource).filter((sql) =>
        sql.startsWith("CALL")
      )
      expect(calls).toStrictEqual([
        "CALL \"hive\".system.sync_partition_metadata(schema_name => 'analytics', table_name => 'events_all', mode => 'ADD')",
      ])
      expect(sentSql(mockDataSource).at(-1)).toBe(calls[0])
    })

    it("recreateTablePair drops both originals, drops both shadows and registers both partition sets in parallel", async () => {
      // Each call stays open for a tick, so calls that run in parallel overlap.
      let active = 0
      const overlaps: string[] = []
      async function track(label: string): Promise<void> {
        active += 1
        if (active > 1) {
          overlaps.push(label)
        }
        await delay(5)
        active -= 1
      }
      vi.mocked(mockDataSource.dropTable).mockImplementation(
        async (_catalog, _schema, table) => {
          await track(`drop ${table}`)
        }
      )
      vi.mocked(mockDataSource.query).mockImplementation(async ({ sql }) => {
        if (sql.startsWith("CALL")) {
          await track(sql)
        }
        return []
      })
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })

      await manager.recreateTablePair(
        partitioned({ tableName: "events_latest" }),
        partitioned({ tableName: "events_all" })
      )

      // The second call of each pair starts while the first one still runs.
      expect(overlaps).toStrictEqual([
        "drop events_all",
        "drop events_all__shadow",
        "CALL \"hive\".system.sync_partition_metadata(schema_name => 'analytics', table_name => 'events_all', mode => 'ADD')",
      ])
    })

    it("does not register partitions for an unpartitioned table", async () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      await manager.recreateTable(createTableDefinition())

      expect(
        sentSql(mockDataSource).some((sql) => sql.startsWith("CALL"))
      ).toBeFalsy()
      expect(
        sentSql(mockDataSource).some((sql) => sql.includes("partitioned_by"))
      ).toBeFalsy()
    })

    it("names the table and the call to repeat when registering the partitions fails", async () => {
      vi.mocked(mockDataSource.query).mockImplementation(async ({ sql }) => {
        if (sql.startsWith("CALL")) {
          throw new Error("metastore unavailable")
        }
        return []
      })
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })

      const error = await manager
        .recreateTable(partitioned())
        .catch((error_: unknown) => error_)

      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toBe(
        `Table "hive"."analytics"."events" was created, but its partitions could not be registered, so it returns no rows yet. The next successful write registers them, or run: ${SYNC}. Cause: metastore unavailable`
      )
      expect((error as Error).cause).toBeInstanceOf(Error)
    })
  })
  describe("buildExternalLocation", () => {
    it("concatenates prefix with path using /", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      expect(
        manager.buildExternalLocation("warehouse/events/latest.parquet/")
      ).toBe("s3a://my-bucket/warehouse/events/latest.parquet/")
    })

    it("works with empty path", () => {
      const manager = createHiveTableManager({
        dataSource: mockDataSource,
        files: createMockFiles("s3", "my-bucket"),
      })
      expect(manager.buildExternalLocation("")).toBe("s3a://my-bucket/")
    })
  })
})
