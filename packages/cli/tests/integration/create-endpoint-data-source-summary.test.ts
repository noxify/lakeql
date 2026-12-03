// oxlint-disable vitest/require-mock-type-parameters
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import type { MockInstance } from "vitest"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The data source and adapter of `create-endpoint`.
 *
 * Without `--source-path` the command reads lakeql.config.ts: the data source
 * must exist, its adapter is used, and `--adapter` must match it. With
 * `--source-path` nothing is checked and the summary says so. A definition
 * without `dataSource` falls back to `"default"`, shown as a warning.
 */

let testDir: string
let dataSources: Record<string, { adapter: string }> = {}

vi.mock(import("@/config"), () => ({
  resolveSourcePath: () => Promise.resolve(testDir),
  loadConfig: async () =>
    ({
      config: { dataSources, sourcePath: "." },
      adapters: [],
    }) as never,
}))

vi.mock(import("@/commands/create-registry"), () => ({
  runConfigRegistryGeneration: vi.fn().mockResolvedValue(null),
  default: vi.fn(),
}))

vi.mock(import("@lakeql/logger/console"), () => ({
  warning: (message: string) => `WARN ${message}`,
  info: (message: string) => `INFO ${message}`,
  success: (message: string) => message,
}))

const { default: createEndpointCommandFactory } =
  await import("@/commands/create-endpoint")

const base = {
  version: "2.0",
  tableName: "orders",
  catalog: "hive",
  schema: "sales",
  fields: [{ name: "id", type: "Integer" }],
}

/** Runs the command and returns the thrown error, if any. */
async function run(definition: object, args: string[] = []) {
  const defPath = path.join(testDir, "endpoint.json")
  await writeFile(defPath, JSON.stringify(definition))
  try {
    await createEndpointCommandFactory().parseAsync(
      ["--from-file", defPath, "--skip-registry", "--force", ...args],
      { from: "user" }
    )
  } catch (error) {
    return error
  }
  return null
}

async function generatedConfig(): Promise<string> {
  return readFile(
    path.join(testDir, "schemas/custom/hive/sales/orders/config.ts"),
    "utf-8"
  )
}

describe("create-endpoint data source and adapter", () => {
  let log: MockInstance<typeof console.log>

  beforeEach(async () => {
    testDir = path.join(
      tmpdir(),
      `create-endpoint-ds-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    await mkdir(testDir, { recursive: true })
    dataSources = {}
    log = vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(testDir, { recursive: true, force: true })
  })

  function summary(key: "dataSource" | "adapter"): string[] {
    return log.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes(`${key}:`))
  }

  describe("with lakeql.config.ts", () => {
    it("takes the adapter from the data source", async () => {
      dataSources = { lakehouse: { adapter: "fabric" } }

      await expect(
        run({ ...base, dataSource: "lakehouse" })
      ).resolves.toBeNull()

      expect(summary("adapter")).toStrictEqual([
        'INFO adapter: fabric (from data source "lakehouse")',
      ])
      await expect(generatedConfig()).resolves.toContain('adapter: "fabric"')
    })

    it("accepts a matching --adapter", async () => {
      dataSources = { warehouse: { adapter: "trino" } }

      await expect(
        run({ ...base, dataSource: "warehouse" }, ["--adapter", "trino"])
      ).resolves.toBeNull()

      expect(summary("adapter")).toStrictEqual([
        'INFO adapter: trino (--adapter, matches data source "warehouse")',
      ])
    })

    it("fails on an --adapter that does not match the data source", async () => {
      dataSources = { warehouse: { adapter: "trino" } }

      await expect(
        run({ ...base, dataSource: "warehouse" }, ["--adapter", "fabric"])
      ).resolves.toMatchObject({
        code: "ENDPOINT_ADAPTER_MISMATCH",
        message:
          '--adapter "fabric" does not match data source "warehouse", which uses adapter "trino".',
      })
    })

    it("fails on a data source that is not configured, naming the configured ones", async () => {
      dataSources = { warehouse: { adapter: "trino" } }

      await expect(run({ ...base, dataSource: "lake" })).resolves.toMatchObject(
        {
          code: "ENDPOINT_UNKNOWN_DATA_SOURCE",
          details: ['Configured data sources: "warehouse"'],
        }
      )
    })

    it("fails on the default fallback when no source is named default", async () => {
      dataSources = { warehouse: { adapter: "trino" } }

      await expect(run(base)).resolves.toMatchObject({
        code: "ENDPOINT_UNKNOWN_DATA_SOURCE",
        message: 'Data source "default" is not configured in lakeql.config.ts.',
      })
      expect(summary("dataSource")).toStrictEqual([
        'WARN dataSource: default (not set in the definition; set "dataSource" to target another source)',
      ])
    })
  })

  describe("with --source-path", () => {
    it("prints a set dataSource as info and warns that the adapter is unchecked", async () => {
      await expect(
        run({ ...base, dataSource: "warehouse" }, ["--source-path", testDir])
      ).resolves.toBeNull()

      expect(summary("dataSource")).toStrictEqual([
        "INFO dataSource: warehouse",
      ])
      expect(summary("adapter")).toStrictEqual([
        "WARN adapter: trino (default; not checked, --source-path skips lakeql.config.ts)",
      ])
    })
  })
})
