import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import ts from "typescript"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { generateEndpoint } from "@/pipeline/generate"
import type { EndpointDefinitionFormat } from "@/pipeline/schema"

/** Minimal valid endpoint definition for exercising the generation pipeline. */
function definition(
  overrides: Partial<EndpointDefinitionFormat> = {}
): EndpointDefinitionFormat {
  return {
    version: "2.0",
    tableName: "test_table",
    catalog: "my_catalog",
    schema: "my_schema",
    fields: [{ name: "id", type: "String" }],
    ...overrides,
  }
}

describe("generateEndpoint - dataSourceName plumbing", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(path.join(tmpdir(), "generate-datasource-"))
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("emits the provided dataSourceName in config.ts", async () => {
    const outputDir = path.join(testDir, "out")
    await generateEndpoint({
      definition: definition({ dataSource: "trino" }),
      outputDir,
      skipRegistry: true,
      dataSourceName: "trino",
    })

    const config = await readFile(path.join(outputDir, "config.ts"), "utf-8")
    expect(config).toContain('dataSource: "trino"')
  })

  it('falls back to "default" when dataSourceName is omitted', async () => {
    const outputDir = path.join(testDir, "out")
    await generateEndpoint({
      definition: definition(),
      outputDir,
      skipRegistry: true,
    })

    const config = await readFile(path.join(outputDir, "config.ts"), "utf-8")
    expect(config).toContain('dataSource: "default"')
  })
})

describe("generateEndpoint - sanitized schema and table names", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(path.join(tmpdir(), "generate-names-"))
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it.each([
    ["_1", "orders"],
    ["_", "_"],
    ["public", "日本"],
  ])("writes TypeScript that parses for %j.%j", async (schema, tableName) => {
    const outputDir = path.join(testDir, "out")
    await generateEndpoint({
      definition: definition({ schema, tableName }),
      outputDir,
      skipRegistry: true,
    })
    const entries = await readdir(outputDir)
    const files = entries.filter((name) => name.endsWith(".ts"))
    expect(files.length).toBeGreaterThan(0)
    const problems = await Promise.all(
      files.map(async (file) => {
        const content = await readFile(path.join(outputDir, file), "utf-8")
        const { diagnostics = [] } = ts.transpileModule(content, {
          fileName: file,
          reportDiagnostics: true,
        })
        return diagnostics.map(
          (diagnostic) =>
            `${file}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`
        )
      })
    )
    expect(problems.flat()).toStrictEqual([])
  })
})
describe("generateEndpoint - maxDecimalPrecision export", () => {
  let testDir: string
  beforeEach(async () => {
    testDir = await mkdtemp(path.join(tmpdir(), "generate-decimal-"))
  })
  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("exports the largest Decimal precision of the endpoint", async () => {
    const outputDir = path.join(testDir, "out")
    await generateEndpoint({
      definition: definition({
        fields: [
          { name: "id", type: "String" },
          {
            name: "price",
            type: "Decimal",
            options: { precision: 10, scale: 2 },
          },
          {
            name: "prices",
            type: "Array",
            items: { type: "Decimal", options: { precision: 30, scale: 4 } },
          },
        ],
      }),
      outputDir,
      skipRegistry: true,
    })
    const config = await readFile(path.join(outputDir, "config.ts"), "utf-8")
    expect(config).toContain("export const maxDecimalPrecision = 30")
  })

  it("leaves the export out for an endpoint without a Decimal field", async () => {
    const outputDir = path.join(testDir, "out")
    await generateEndpoint({
      definition: definition(),
      outputDir,
      skipRegistry: true,
    })
    const config = await readFile(path.join(outputDir, "config.ts"), "utf-8")
    expect(config).not.toContain("maxDecimalPrecision")
  })
})
