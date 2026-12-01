// oxlint-disable vitest/max-expects
// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/require-to-throw-message
// oxlint-disable eslint/max-classes-per-file
// oxlint-disable eslint/class-methods-use-this
import { mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"

import type { Listr } from "listr2"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { makeResolvedDataSource } from "../support/mock-datasource"

// --- Mocks ---

const taskOutputs: string[] = []

function setDefaultExecutePullMock() {
  mockExecutePull.mockImplementation(
    async (params?: {
      tables?: string[]
      onItemStart?: (itemName: string) => void
      onItemFinish?: (itemName: string, success: boolean) => void
    }) => {
      for (const table of params?.tables ?? []) {
        params?.onItemStart?.(table)
        params?.onItemFinish?.(table, true)
      }
      // oxlint-disable-next-line no-useless-return
      return
    }
  )
}

const mockExecutePull = vi.fn()
setDefaultExecutePullMock()

vi.mock(import("@/commands/pull-action"), () => ({
  executePull: (params?: {
    tables?: string[]
    onItemStart?: (itemName: string) => void
    onItemFinish?: (itemName: string, success: boolean) => void
  }) => mockExecutePull(params),
}))

const mockRunConfigRegistryGeneration = vi.fn().mockResolvedValue(null)
vi.mock(import("@/commands/create-registry"), () => ({
  runConfigRegistryGeneration: (...args: unknown[]) =>
    mockRunConfigRegistryGeneration(...args),
  default: vi.fn(),
}))

const mockEnv = {
  HIVE_CATALOG: "default_catalog",
  HIVE_HOST: "localhost",
  HIVE_PASSWORD: "password",
  HIVE_PORT: 8080,
  HIVE_USERNAME: "user",
  LOG_LEVEL: "warn" as const,
}

vi.mock(import("@/env"), () => ({
  getEnv: () => mockEnv,
}))

let testDir: string

vi.mock(import("@/path-utils"), () => ({
  getInvocationCwd: () => testDir,
  resolveFromInvocationCwd: (p: string) =>
    path.isAbsolute(p) ? p : path.resolve(testDir, p),
}))

// Configured data sources are set per test so single- vs multi-source behaviour
// can be exercised. Defaults to a single "default" source.
let configuredDataSources: Record<string, unknown> = { default: {} }

vi.mock(import("@/config"), () => ({
  resolveSourcePath: async (override?: string) => override ?? testDir,
  loadConfig: async () =>
    ({
      config: { dataSources: configuredDataSources, sourcePath: "." },
      adapters: [],
      // oxlint-disable-next-line typescript/no-explicit-any
    }) as any,
}))

// Pull/bulk-pull now resolve a live data source and catalog per source.
const mockResolveCatalog = vi.fn(async (_name?: string) => "default_catalog")

// Resolved data sources are cached per requested name so each source has its
// own instance (and its own `close` spy). Tests can override an entry to inject
// an invalid namePrefix.
const resolvedSourceOverrides = new Map<
  string,
  ReturnType<typeof makeResolvedDataSource>
>()
const resolvedSourceInstances = new Map<
  string,
  ReturnType<typeof makeResolvedDataSource>
>()

const mockResolveDataSource = vi.fn(async (sourceName = "default") => {
  const existing = resolvedSourceInstances.get(sourceName)
  if (existing) {
    return existing
  }
  const resolved =
    resolvedSourceOverrides.get(sourceName) ??
    makeResolvedDataSource({ name: sourceName })
  resolvedSourceInstances.set(sourceName, resolved)
  return resolved
})

vi.mock(import("@/resolve-datasource"), () => ({
  resolveDataSource: (name?: string) => mockResolveDataSource(name),
}))

vi.mock(import("@/resolve-catalog"), () => ({
  resolveCatalog: (opts?: { dataSource?: { adapter?: string } }) =>
    mockResolveCatalog(opts?.dataSource?.adapter),
}))

// Mock c12 to do a simple file import (like our previous implementation)
vi.mock(import("c12"), () => ({
  // oxlint-disable-next-line typescript/no-explicit-any
  loadConfig: async (opts: any) => {
    const { cwd, configFile, name } = opts

    // Determine the file path to load
    const filePath = configFile
      ? `${configFile}.mjs`
      : path.join(cwd, `${name}.config.mjs`)

    try {
      const fileUrl = pathToFileURL(filePath).href
      const mod = await import(fileUrl)
      return { config: mod.default }
    } catch {
      return { config: opts.defaults ?? {} }
    }
  },
}))

// Listr2 mock — run tasks synchronously without terminal rendering
interface MockTaskEntry {
  title: string
  enabled?: boolean
  task: (ctx: unknown, task: MockTask) => unknown
}

class MockTask {
  private _output = ""
  title = ""

  get output() {
    return this._output
  }

  set output(value: string) {
    this._output = value
    taskOutputs.push(value)
  }

  newListr(tasks: MockTaskEntry[], options: { concurrent?: boolean } = {}) {
    return new MockListr(tasks, options)
  }
}

class MockListr {
  private tasks: MockTaskEntry[]
  private options: { concurrent?: boolean; exitOnError?: boolean }

  constructor(
    tasks: MockTaskEntry[],
    options: { concurrent?: boolean; exitOnError?: boolean } = {}
  ) {
    this.tasks = tasks
    this.options = options
  }

  async run() {
    const enabledTasks = this.tasks.filter(
      (t) => t.enabled === undefined || t.enabled === true
    )

    if (this.options.concurrent) {
      await Promise.allSettled(
        enabledTasks.map((t) => t.task({}, new MockTask()))
      )
    } else {
      const results = await Promise.allSettled(
        enabledTasks.map(async (t) => {
          const result = t.task({}, new MockTask())
          return result instanceof MockListr ? result.run() : result
        })
      )

      // Re-throw if exitOnError and any task failed
      if (this.options.exitOnError !== false) {
        const rejected = results.find((r) => r.status === "rejected")
        if (rejected && rejected.status === "rejected") {
          throw rejected.reason
        }
      }
    }
  }
}

vi.mock(import("listr2"), () => ({
  Listr: MockListr as unknown as typeof Listr,
}))

// Must import after mocks
const { executeBulkPull } = await import("@/commands/bulk-pull")

// --- Helpers ---

async function writeConfig(entries: unknown[], fileName = "import.config.mjs") {
  const content = `export default ${JSON.stringify(entries, null, 2)}\n`
  const configPath = path.join(testDir, fileName)
  await writeFile(configPath, content, "utf-8")
  return configPath
}

// --- Tests ---

const skipOne = (params?: { skipped?: unknown[] }) => {
  params?.skipped?.push({
    table: "default_catalog.schema1.t1",
    reasons: ["  - reason"],
  })
  return Promise.resolve()
}

describe("bulk-pull (integration)", () => {
  beforeEach(async () => {
    testDir = path.join(
      tmpdir(),
      `bulk-pull-test-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    await mkdir(testDir, { recursive: true })
    mockExecutePull.mockReset()
    setDefaultExecutePullMock()
    mockRunConfigRegistryGeneration.mockClear()
    mockResolveCatalog.mockClear()
    mockResolveCatalog.mockImplementation(async () => "default_catalog")
    mockResolveDataSource.mockClear()
    resolvedSourceOverrides.clear()
    resolvedSourceInstances.clear()
    configuredDataSources = { default: {} }
    taskOutputs.length = 0
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  describe("basic execution", () => {
    it("should call executePull for each entry with tables", async () => {
      await writeConfig([
        { schema: "schema1", tables: ["table1", "table2"] },
        { schema: "schema2", tables: ["table3"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledTimes(2)

      // First call: schema1 with 2 tables
      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog: "default_catalog",
          schema: "schema1",
          tables: ["table1", "table2"],
          skipRegistry: true,
        })
      )

      // Second call: schema2 with 1 table
      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog: "default_catalog",
          schema: "schema2",
          tables: ["table3"],
          skipRegistry: true,
        })
      )
    })

    it("should call executePull separately for tables and views", async () => {
      await writeConfig([
        { schema: "schema1", tables: ["t1"], views: ["v1", "v2"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      // Should be called twice: once for tables, once for views
      expect(mockExecutePull).toHaveBeenCalledTimes(2)

      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          schema: "schema1",
          tables: ["t1"],
        })
      )

      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          schema: "schema1",
          tables: ["v1", "v2"],
        })
      )
    })

    it("should fail validation when tables and views are empty", async () => {
      await writeConfig([{ schema: "schema1", tables: [], views: [] }])

      await expect(
        executeBulkPull({
          configPath: "import.config.mjs",
          skipRegistry: true,
        })
      ).rejects.toThrow("Invalid bulk pull config")

      expect(mockExecutePull).not.toHaveBeenCalled()
    })

    it("should handle entries with only views", async () => {
      await writeConfig([{ schema: "schema1", views: ["v1", "v2"] }])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          schema: "schema1",
          tables: ["v1", "v2"],
        })
      )
    })

    it("should show compact live progress for bulk entries with more than 10 items", async () => {
      await writeConfig([
        {
          schema: "schema1",
          tables: Array.from({ length: 11 }, (_, i) => `events_${i}`),
        },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledTimes(11)
      expect(taskOutputs).toContain("Completed 0/11 | Active 0/8")
      expect(
        taskOutputs.some(
          (output) =>
            output.includes("Active 8/8") &&
            output.includes("default_catalog.schema1.events_0")
        )
      ).toBeTruthy()
      expect(taskOutputs).toContain("Completed 11/11")
    })

    it("should cap total concurrent bulk pulls across entries", async () => {
      let inFlight = 0
      let maxInFlight = 0

      mockExecutePull.mockImplementation(async () => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        // oxlint-disable-next-line promise/avoid-new no-promise-executor-return
        await new Promise((resolve) => setTimeout(resolve, 0))
        inFlight -= 1
        // oxlint-disable-next-line no-useless-return
        return
      })

      await writeConfig([
        {
          schema: "schema1",
          tables: Array.from({ length: 11 }, (_, i) => `events_a_${i}`),
        },
        {
          schema: "schema2",
          tables: Array.from({ length: 11 }, (_, i) => `events_b_${i}`),
        },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledTimes(22)
      expect(maxInFlight).toBeLessThanOrEqual(8)
    })

    it("should respect custom bulk concurrency", async () => {
      let inFlight = 0
      let maxInFlight = 0

      mockExecutePull.mockImplementation(async () => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        // oxlint-disable-next-line promise/avoid-new no-promise-executor-return
        await new Promise((resolve) => setTimeout(resolve, 0))
        inFlight -= 1
        // oxlint-disable-next-line no-useless-return
        return
      })

      await writeConfig([
        {
          schema: "schema1",
          tables: Array.from({ length: 11 }, (_, i) => `events_a_${i}`),
        },
        {
          schema: "schema2",
          tables: Array.from({ length: 11 }, (_, i) => `events_b_${i}`),
        },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        concurrency: 5,
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledTimes(22)
      expect(maxInFlight).toBeLessThanOrEqual(5)
    })
  })

  describe("catalog precedence", () => {
    // In bulk mode the per-entry `catalog` is the most specific level and wins
    // over the resolved catalog (`resolveCatalog`, which itself applies
    // CLI-flag > connection-catalog > prompt). When an entry omits `catalog`,
    // the resolved catalog is used as the fallback.
    it("uses the per-entry catalog over the resolved catalog", async () => {
      mockResolveCatalog.mockResolvedValue("resolved_catalog")
      await writeConfig([
        { schema: "schema1", catalog: "config_catalog", tables: ["t1"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        catalog: "cli_catalog",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog: "config_catalog",
        })
      )
    })

    it("falls back to the resolved catalog when the entry omits one", async () => {
      mockResolveCatalog.mockResolvedValue("resolved_catalog")
      await writeConfig([{ schema: "schema1", tables: ["t1"] }])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog: "resolved_catalog",
        })
      )
    })

    it("should allow different catalogs per entry", async () => {
      await writeConfig([
        { schema: "schema1", catalog: "catalog_a", tables: ["t1"] },
        { schema: "schema2", catalog: "catalog_b", tables: ["t2"] },
        { schema: "schema3", tables: ["t3"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledTimes(3)

      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({ catalog: "catalog_a", schema: "schema1" })
      )
      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({ catalog: "catalog_b", schema: "schema2" })
      )
      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          catalog: "default_catalog",
          schema: "schema3",
        })
      )
    })

    // Regression: `pull --bulk` with a config whose every entry carries an
    // explicit `catalog` must run fully non-interactively. The interactive
    // catalog resolver (`resolveCatalog`, which prompts "Choose a catalog")
    // must never be reached, because no entry needs the resolved fallback.
    it("never invokes the catalog resolver when every entry has an explicit catalog", async () => {
      await writeConfig([
        { schema: "schema1", catalog: "catalog_a", tables: ["t1"] },
        { schema: "schema2", catalog: "catalog_b", tables: ["t2"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockResolveCatalog).not.toHaveBeenCalled()
      expect(mockExecutePull).toHaveBeenCalledTimes(2)
    })

    it("never invokes the catalog resolver in a multi-source config where every entry has a catalog", async () => {
      configuredDataSources = { trino: {}, fabric: {} }

      await writeConfig([
        { dataSource: "trino", catalog: "hive", schema: "s1", tables: ["t1"] },
        {
          dataSource: "fabric",
          catalog: "Processed_LH",
          schema: "s2",
          tables: ["t2"],
        },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockResolveCatalog).not.toHaveBeenCalled()
      expect(mockExecutePull).toHaveBeenCalledTimes(2)
    })

    it("resolves the catalog only for a source that has an entry omitting catalog", async () => {
      configuredDataSources = { trino: {}, fabric: {} }
      mockResolveCatalog.mockResolvedValue("resolved_catalog")

      await writeConfig([
        // trino: every entry has an explicit catalog -> no resolution needed
        { dataSource: "trino", catalog: "hive", schema: "s1", tables: ["t1"] },
        // fabric: entry omits catalog -> must resolve once for fabric only
        { dataSource: "fabric", schema: "s2", tables: ["t2"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockResolveCatalog).toHaveBeenCalledOnce()
      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({ dataSourceName: "trino", catalog: "hive" })
      )
      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          dataSourceName: "fabric",
          catalog: "resolved_catalog",
        })
      )
    })
  })

  describe("registry generation", () => {
    it("should call runConfigRegistryGeneration when skipRegistry is false", async () => {
      await writeConfig([{ schema: "schema1", tables: ["t1"] }])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: false,
      })

      expect(mockRunConfigRegistryGeneration).toHaveBeenCalledOnce()
    })

    it("should NOT call runConfigRegistryGeneration when skipRegistry is true", async () => {
      await writeConfig([{ schema: "schema1", tables: ["t1"] }])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockRunConfigRegistryGeneration).not.toHaveBeenCalled()
    })

    it("should call registry with sourcePathOverride", async () => {
      await writeConfig([{ schema: "schema1", tables: ["t1"] }])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: false,
        sourcePathOverride: "/custom/path",
      })

      expect(mockRunConfigRegistryGeneration).toHaveBeenCalledWith(
        "/custom/path"
      )
    })

    it("should call registry exactly once even with multiple entries", async () => {
      await writeConfig([
        { schema: "schema1", tables: ["t1", "t2", "t3"] },
        { schema: "schema2", tables: ["t4", "t5"] },
        { schema: "schema3", views: ["v1"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: false,
      })

      expect(mockRunConfigRegistryGeneration).toHaveBeenCalledOnce()
    })
  })

  describe("source path handling", () => {
    it("should pass sourcePathOverride to executePull", async () => {
      await writeConfig([{ schema: "schema1", tables: ["t1"] }])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
        sourcePathOverride: "/custom/source",
      })

      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          sourcePathOverride: "/custom/source",
        })
      )
    })
  })

  describe("empty config handling", () => {
    it("should not call executePull when config is empty array", async () => {
      await writeConfig([])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).not.toHaveBeenCalled()
    })

    it("should not call registry when config is empty array", async () => {
      await writeConfig([])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: false,
      })

      expect(mockRunConfigRegistryGeneration).not.toHaveBeenCalled()
    })
  })

  describe("error resilience", () => {
    it("should continue other entries when one fails", async () => {
      mockExecutePull
        // oxlint-disable-next-line unicorn/no-useless-undefined
        .mockResolvedValueOnce(undefined) // schema1 succeeds
        .mockRejectedValueOnce(new Error("Connection failed")) // schema2 fails
        // oxlint-disable-next-line unicorn/no-useless-undefined
        .mockResolvedValueOnce(undefined) // schema3 succeeds

      await writeConfig([
        { schema: "schema1", tables: ["t1"] },
        { schema: "schema2", tables: ["t2"] },
        { schema: "schema3", tables: ["t3"] },
      ])

      // Should not throw because exitOnError is false on the concurrent subtask list
      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledTimes(3)
    })
  })

  describe("skipped tables", () => {
    it("pulls every entry, then fails with BULK_PULL_PARTIAL_FAILURE", async () => {
      mockExecutePull.mockImplementationOnce(skipOne)
      await writeConfig([
        { schema: "schema1", tables: ["t1"] },
        { schema: "schema2", tables: ["t2"] },
      ])
      await expect(
        executeBulkPull({
          configPath: "import.config.mjs",
          skipRegistry: true,
        })
      ).rejects.toMatchObject({ code: "BULK_PULL_PARTIAL_FAILURE" })
      expect(mockExecutePull).toHaveBeenCalledTimes(2)
    })

    it("does not fail with allowSkipped", async () => {
      mockExecutePull.mockImplementationOnce(skipOne)
      vi.spyOn(console, "log").mockImplementation(() => {})
      await writeConfig([{ schema: "schema1", tables: ["t1"] }])
      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
        allowSkipped: true,
      })
      expect(mockExecutePull).toHaveBeenCalledOnce()
    })
  })
  describe("namePrefix validation", () => {
    it("surfaces INVALID_NAME_PREFIX and fails before any pull work when the prefix is invalid", async () => {
      configuredDataSources = { trino: {} }
      resolvedSourceOverrides.set(
        "trino",
        makeResolvedDataSource({ name: "trino", namePrefix: "123" })
      )

      await writeConfig([{ schema: "schema1", tables: ["t1"] }])

      // The bad prefix must surface as the root-cause CliError, not a masked
      // connection error, and must fail fast before any network I/O or the
      // per-item pull loop.
      await expect(
        executeBulkPull({
          configPath: "import.config.mjs",
          skipRegistry: true,
        })
      ).rejects.toMatchObject({
        name: "CliError",
        code: "INVALID_NAME_PREFIX",
      })

      expect(mockResolveCatalog).not.toHaveBeenCalled()
      expect(mockExecutePull).not.toHaveBeenCalled()
    })

    it("does not reject when the prefix is valid", async () => {
      configuredDataSources = { trino: {} }
      resolvedSourceOverrides.set(
        "trino",
        makeResolvedDataSource({ name: "trino", namePrefix: "my-trino" })
      )

      await writeConfig([{ schema: "schema1", tables: ["t1"] }])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          schema: "schema1",
          tables: ["t1"],
          namePrefix: "my-trino",
        })
      )
    })

    it("closes every opened source when a later source's prefix is invalid", async () => {
      configuredDataSources = { trino: {}, fabric: {} }
      // trino resolves with a valid prefix (opened first); fabric then throws
      // INVALID_NAME_PREFIX while being opened. Both must still be closed.
      resolvedSourceOverrides.set(
        "trino",
        makeResolvedDataSource({ name: "trino", namePrefix: "ok" })
      )
      resolvedSourceOverrides.set(
        "fabric",
        makeResolvedDataSource({ name: "fabric", namePrefix: "123" })
      )

      await writeConfig([
        { dataSource: "trino", schema: "hive", tables: ["t1"] },
        { dataSource: "fabric", schema: "Processed_LH", tables: ["t2"] },
      ])

      await expect(
        executeBulkPull({
          configPath: "import.config.mjs",
          skipRegistry: true,
        })
      ).rejects.toMatchObject({
        name: "CliError",
        code: "INVALID_NAME_PREFIX",
      })

      // The run failed before any pull work, but both opened instances must be
      // closed — including fabric, whose prefix validation threw before it was
      // cached.
      expect(mockExecutePull).not.toHaveBeenCalled()
      expect(
        resolvedSourceInstances.get("trino")?.instance.close
      ).toHaveBeenCalledOnce()
      expect(
        resolvedSourceInstances.get("fabric")?.instance.close
      ).toHaveBeenCalledOnce()
    })
  })

  describe("multi-source", () => {
    it("without --source, pulls entries for both sources and closes both instances", async () => {
      configuredDataSources = { trino: {}, fabric: {} }

      await writeConfig([
        { dataSource: "trino", schema: "hive", tables: ["t1"] },
        { dataSource: "fabric", schema: "Processed_LH", tables: ["t2"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledTimes(2)
      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({ dataSourceName: "trino", schema: "hive" })
      )
      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({
          dataSourceName: "fabric",
          schema: "Processed_LH",
        })
      )

      // Both opened instances must be closed.
      const trino = resolvedSourceInstances.get("trino")
      const fabric = resolvedSourceInstances.get("fabric")
      expect(trino?.instance.close).toHaveBeenCalledOnce()
      expect(fabric?.instance.close).toHaveBeenCalledOnce()
    })

    it("with --source, filters to that source and never resolves the other", async () => {
      configuredDataSources = { trino: {}, fabric: {} }

      await writeConfig([
        { dataSource: "trino", schema: "hive", tables: ["t1"] },
        { dataSource: "fabric", schema: "Processed_LH", tables: ["t2"] },
      ])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
        sourceFlag: "trino",
      })

      expect(mockExecutePull).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ dataSourceName: "trino", schema: "hive" })
      )
      // The other source was never resolved/opened.
      expect(resolvedSourceInstances.has("fabric")).toBeFalsy()
      expect(
        resolvedSourceInstances.get("trino")?.instance.close
      ).toHaveBeenCalledOnce()
    })

    it("single-source config omitting dataSource defaults to the sole source", async () => {
      configuredDataSources = { only: {} }

      await writeConfig([{ schema: "schema1", tables: ["t1"] }])

      await executeBulkPull({
        configPath: "import.config.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ dataSourceName: "only", schema: "schema1" })
      )
    })

    it("errors clearly when a multi-source entry omits dataSource and no --source is set", async () => {
      configuredDataSources = { trino: {}, fabric: {} }

      await writeConfig([
        { dataSource: "trino", schema: "hive", tables: ["t1"] },
        { schema: "orphan", tables: ["t2"] },
      ])

      await expect(
        executeBulkPull({
          configPath: "import.config.mjs",
          skipRegistry: true,
        })
      ).rejects.toMatchObject({
        name: "CliError",
        code: "BULK_DATASOURCE_REQUIRED",
      })

      expect(mockExecutePull).not.toHaveBeenCalled()
    })

    it("errors when an entry references an unknown data source", async () => {
      configuredDataSources = { trino: {}, fabric: {} }

      await writeConfig([
        { dataSource: "nope", schema: "hive", tables: ["t1"] },
      ])

      await expect(
        executeBulkPull({
          configPath: "import.config.mjs",
          skipRegistry: true,
        })
      ).rejects.toMatchObject({
        name: "CliError",
        code: "BULK_DATASOURCE_NOT_FOUND",
      })

      expect(mockExecutePull).not.toHaveBeenCalled()
    })
  })

  describe("config file path resolution", () => {
    it("should resolve relative config path from invocation cwd", async () => {
      await writeConfig([{ schema: "schema1", tables: ["t1"] }], "custom.mjs")

      await executeBulkPull({
        configPath: "custom.mjs",
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledOnce()
    })

    it("should support absolute config paths", async () => {
      const absolutePath = path.join(testDir, "absolute.config.mjs")
      const content = `export default [{ schema: "abs_schema", tables: ["t1"] }]\n`
      await writeFile(absolutePath, content, "utf-8")

      await executeBulkPull({
        configPath: absolutePath,
        skipRegistry: true,
      })

      expect(mockExecutePull).toHaveBeenCalledWith(
        expect.objectContaining({ schema: "abs_schema" })
      )
    })

    it("should handle missing config file gracefully (returns empty config)", async () => {
      await executeBulkPull({
        configPath: "nonexistent.config.mjs",
        skipRegistry: true,
      })

      // c12 returns defaults when file is not found, resulting in empty config
      expect(mockExecutePull).not.toHaveBeenCalled()
    })
  })
})
