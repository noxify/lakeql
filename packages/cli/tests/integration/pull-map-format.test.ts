// oxlint-disable vitest/max-expects
// oxlint-disable vitest/require-mock-type-parameters
import { readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import type { ColumnInfo, DataSource } from "@lakeql/datasource"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { trinoLikeTypeMapper } from "../pipeline/fixtures/type-mapper"
import {
  makeResolvedDataSource,
  makeStubDataSource,
} from "../support/mock-datasource"

/**
 * End-to-end coverage for the map format of `pull` / `bulk-pull`: the CLI flag
 * wins over the format the config resolved, which wins over `"entries"`.
 *
 * Unlike the command-output tests, `executePull` is NOT mocked here: the real
 * generation pipeline runs and writes files to a temp directory, so these tests
 * assert that `dsConfig.namePrefix` actually flows from a resolved data-source
 * config through the command layer into the prefixed generated names.
 */

let testDir: string

const SAMPLE_COLUMNS: ColumnInfo[] = [
  { name: "order_id", type: "varchar" },
  { name: "attrs", type: "map(varchar, integer)" },
]

// resolveDataSource is reassigned per-test so each case can supply a config
// with or without a namePrefix.
let currentResolved = makeResolvedDataSource({ name: "default" })

vi.mock(import("@/resolve-datasource"), () => ({
  resolveDataSource: () => Promise.resolve(currentResolved),
}))

vi.mock(import("@/resolve-catalog"), () => ({
  resolveCatalog: () => Promise.resolve("hive"),
}))

vi.mock(import("@/config"), () => ({
  resolveSourcePath: () => Promise.resolve(testDir),
  loadConfig: () =>
    Promise.resolve({
      // Single configured source so a bulk entry may omit `dataSource` and
      // default to it.
      config: { dataSources: { default: {} }, sourcePath: "." },
      adapters: [],
      // oxlint-disable-next-line typescript/no-explicit-any
    }) as any,
}))

const mockRunConfigRegistryGeneration = vi.fn().mockResolvedValue(null)
vi.mock(import("@/commands/create-registry"), () => ({
  runConfigRegistryGeneration: (...args: unknown[]) =>
    mockRunConfigRegistryGeneration(...args),
  default: vi.fn(),
}))

vi.mock(import("@lakeql/logger/console"), () => ({
  warning: (message: string) => message,
  info: (message: string) => message,
  success: (message: string) => message,
}))

vi.mock(import("c12"), () => ({
  // oxlint-disable-next-line typescript/no-explicit-any
  loadConfig: async (): Promise<any> => ({
    config: [{ schema: "analytics", tables: ["events"] }],
  }),
}))

const { default: pullCommandFactory } = await import("@/commands/pull")
const { executeBulkPull } = await import("@/commands/bulk-pull")

function stubWithColumns(): DataSource {
  return makeStubDataSource({
    typeMapper: trinoLikeTypeMapper(),
    columns: vi.fn(() => Promise.resolve(SAMPLE_COLUMNS)),
  })
}

async function readEndpoint(): Promise<string> {
  return readFile(
    path.join(
      testDir,
      "schemas/generated/default/hive/analytics/events/endpoint.ts"
    ),
    "utf-8"
  )
}
async function readQuerySchema(): Promise<string> {
  return readFile(
    path.join(
      testDir,
      "schemas/generated/default/hive/analytics/events/query-schema.ts"
    ),
    "utf-8"
  )
}
function resolveWith(mapFormat?: "entries" | "object"): void {
  currentResolved = makeResolvedDataSource({
    name: "default",
    dataSource: stubWithColumns(),
  })
  if (mapFormat !== undefined) {
    ;(currentResolved.config as { mapFormat?: string }).mapFormat = mapFormat
  }
}
const PULL_ARGS = [
  "--catalog",
  "hive",
  "--schema",
  "analytics",
  "--table",
  "events",
  "--skip-registry",
]
describe("pull map format (integration)", () => {
  beforeEach(() => {
    testDir = path.join(
      tmpdir(),
      `pull-map-format-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    vi.spyOn(console, "log").mockImplementation(() => {})
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(testDir, { recursive: true, force: true })
  })

  it("generates entries when nothing selects a format", async () => {
    resolveWith()
    await pullCommandFactory().parseAsync(PULL_ARGS, { from: "user" })
    await expect(readEndpoint()).resolves.toContain('mapFormat: "entries"')
    await expect(readQuerySchema()).resolves.not.toContain("JSONObject")
  })

  it("uses the format the config resolved", async () => {
    resolveWith("object")
    await pullCommandFactory().parseAsync(PULL_ARGS, { from: "user" })
    await expect(readEndpoint()).resolves.toContain('mapFormat: "object"')
    await expect(readQuerySchema()).resolves.toContain("JSONObject")
  })

  it("lets --map-format win over the config", async () => {
    resolveWith("object")
    await pullCommandFactory().parseAsync(
      [...PULL_ARGS, "--map-format", "entries"],
      { from: "user" }
    )
    await expect(readEndpoint()).resolves.toContain('mapFormat: "entries"')
  })

  it("rejects an unknown --map-format value", async () => {
    resolveWith()
    const command = pullCommandFactory().exitOverride()
    command.configureOutput({ writeErr: () => {} })
    await expect(
      command.parseAsync([...PULL_ARGS, "--map-format", "list"], {
        from: "user",
      })
    ).rejects.toThrow(/map-format/u)
  })

  it("lets the bulk flag win over the config", async () => {
    resolveWith("object")
    await executeBulkPull({
      configPath: "import.config.mjs",
      skipRegistry: true,
      mapFormatFlag: "entries",
    })
    await expect(readEndpoint()).resolves.toContain('mapFormat: "entries"')
  })

  it("uses the config format in bulk mode", async () => {
    resolveWith("object")
    await executeBulkPull({
      configPath: "import.config.mjs",
      skipRegistry: true,
    })
    await expect(readEndpoint()).resolves.toContain('mapFormat: "object"')
  })
})
