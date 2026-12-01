// oxlint-disable vitest/require-mock-type-parameters
import { mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import type { MockInstance } from "vitest"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The summary of `create-endpoint` shows where the data source came from. A
 * definition without `dataSource` falls back to `"default"`, and the summary
 * prints that as a warning instead of a plain info line.
 */

let testDir: string

vi.mock(import("@/config"), () => ({
  resolveSourcePath: () => Promise.resolve(testDir),
  loadConfig: async () => ({
    config: { dataSources: {}, sourcePath: "." },
    adapters: [],
  }),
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

describe("create-endpoint data source summary", () => {
  let log: MockInstance<typeof console.log>

  beforeEach(async () => {
    testDir = path.join(
      tmpdir(),
      `create-endpoint-ds-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    await mkdir(testDir, { recursive: true })
    log = vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(testDir, { recursive: true, force: true })
  })

  async function summaryFor(definition: object): Promise<string[]> {
    const defPath = path.join(testDir, "endpoint.json")
    await writeFile(defPath, JSON.stringify(definition))
    await createEndpointCommandFactory().parseAsync(
      ["--from-file", defPath, "--source-path", testDir, "--skip-registry"],
      { from: "user" }
    )
    return log.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.includes("dataSource:"))
  }

  it("warns when the definition sets no dataSource", async () => {
    await expect(summaryFor(base)).resolves.toStrictEqual([
      'WARN dataSource: default (not set in the definition; set "dataSource" to target another source)',
    ])
  })

  it("prints a set dataSource as info", async () => {
    await expect(
      summaryFor({ ...base, dataSource: "warehouse" })
    ).resolves.toStrictEqual(["INFO dataSource: warehouse"])
  })
})
