// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/prefer-expect-resolves
// oxlint-disable vitest/prefer-mock-return-shorthand
// oxlint-disable no-await-in-loop
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"

import { printEndpointSource } from "@lakeql/endpoint/print"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Drives the real `create-endpoint` and `export` commands against definition
 * files in JSON and code form. Fixtures live under the package so that a code
 * file resolves `@lakeql/endpoint` from the CLI's own dependencies.
 */

let workDir: string
let outputRoot: string
const confirmMock = vi.fn()

vi.mock(import("@/config"), () => ({
  resolveSourcePath: () => Promise.resolve(outputRoot),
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
  warning: (message: string) => message,
  info: (message: string) => message,
  success: (message: string) => message,
}))

vi.mock(import("@topcli/prompts"), () => ({
  confirm: (...args: unknown[]) => confirmMock(...args),
}))

const { default: createEndpointCommand } =
  await import("@/commands/create-endpoint")
const { default: exportCommand } = await import("@/commands/export")

const jsonDefinition = {
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  dataSource: "warehouse",
  fields: [
    { name: "order_id", type: "String" },
    { name: "created_at", type: "DateTime" },
  ],
  mutation: {
    loadStrategy: "append",
    basePath: "order_line_items",
    partitioning: "created_at:year/created_at:month",
  },
}

const tsSource = `import { defineEndpoint } from "@lakeql/endpoint"

export default defineEndpoint({
  dataSource: "warehouse",
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
  fields: {
    order_id: { type: "String" },
    created_at: { type: "DateTime" },
  },
  mutation: {
    loadStrategy: "append",
    basePath: "order_line_items",
    partitioning: ["created_at:year", "created_at:month"],
  },
})
`

const mjsSource = `import { defineEndpoint } from "@lakeql/endpoint"

export default defineEndpoint({
  dataSource: "warehouse",
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
  fields: {
    order_id: { type: "String" },
    created_at: { type: "DateTime" },
  },
  mutation: {
    loadStrategy: "append",
    basePath: "order_line_items",
    partitioning: ["created_at:year", "created_at:month"],
  },
})
`

async function writeFixture(name: string, content: string): Promise<string> {
  const filePath = path.join(workDir, name)
  await writeFile(filePath, content)
  return filePath
}

async function writeJson(name: string, value: unknown): Promise<string> {
  return writeFixture(name, JSON.stringify(value))
}

async function runCreate(
  filePath: string,
  extraArgs: string[] = []
): Promise<unknown> {
  const command = createEndpointCommand()
  try {
    await command.parseAsync(
      [
        "--from-file",
        filePath,
        "--source-path",
        outputRoot,
        "--skip-registry",
        "--force",
        ...extraArgs,
      ],
      { from: "user" }
    )
  } catch (error) {
    return error
  }
  return undefined
}

async function runExport(
  filePath: string,
  extraArgs: string[] = []
): Promise<unknown> {
  const command = exportCommand()
  try {
    await command.parseAsync([filePath, ...extraArgs], { from: "user" })
  } catch (error) {
    return error
  }
  return undefined
}

async function readTree(dir: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  for (const entry of entries) {
    if (entry.isFile()) {
      const full = path.join(entry.parentPath, entry.name)
      result[path.relative(dir, full)] = await readFile(full, "utf-8")
    }
  }
  return result
}

function detailsOf(error: unknown): string {
  return (error as { details?: string[] }).details?.join("\n") ?? ""
}

describe("create-endpoint with code-first definition files", () => {
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    workDir = path.join(
      import.meta.dirname,
      `.tmp-code-first-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    outputRoot = path.join(workDir, "out")
    await mkdir(outputRoot, { recursive: true })
    confirmMock.mockReset()
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(workDir, { recursive: true, force: true })
  })

  describe("equivalent input forms", () => {
    it("generates identical output for .json, .ts and .mjs", async () => {
      const trees: Record<string, string>[] = []
      for (const [name, write] of [
        ["endpoint.json", () => writeJson("endpoint.json", jsonDefinition)],
        ["endpoint.ts", () => writeFixture("endpoint.ts", tsSource)],
        ["endpoint.mjs", () => writeFixture("endpoint.mjs", mjsSource)],
      ] as const) {
        outputRoot = path.join(workDir, `out-${name}`)
        await mkdir(outputRoot, { recursive: true })
        const filePath = await write()
        expect(await runCreate(filePath)).toBeUndefined()
        trees.push(await readTree(outputRoot))
      }

      expect(Object.keys(trees[0] ?? {}).length).toBeGreaterThan(0)
      expect(trees[1]).toStrictEqual(trees[0])
      expect(trees[2]).toStrictEqual(trees[0])
    })

    it("accepts a .js file that exports a plain JSON-format object", async () => {
      const filePath = await writeFixture(
        "endpoint.js",
        `export default ${JSON.stringify(jsonDefinition)}\n`
      )

      expect(await runCreate(filePath)).toBeUndefined()
      expect(Object.keys(await readTree(outputRoot)).length).toBeGreaterThan(0)
    })
  })

  describe("--adapter", () => {
    it("defaults to trino without a config and says it was not checked", async () => {
      const filePath = await writeJson("endpoint.json", jsonDefinition)

      expect(await runCreate(filePath)).toBeUndefined()

      const lines = logSpy.mock.calls.map((call: unknown[]) => String(call[0]))
      expect(lines).toContain(
        "adapter: trino (default; not checked, --source-path skips lakeql.config.ts)"
      )
      const tree = await readTree(outputRoot)
      const config = Object.entries(tree).find(([name]) =>
        name.endsWith("config.ts")
      )?.[1]
      expect(config).toContain('adapter: "trino"')
    })

    it("passes an explicit adapter to the generated config without a config", async () => {
      const filePath = await writeJson("endpoint.json", jsonDefinition)

      expect(await runCreate(filePath, ["--adapter", "fabric"])).toBeUndefined()

      const lines = logSpy.mock.calls.map((call: unknown[]) => String(call[0]))
      expect(lines).toContain(
        "adapter: fabric (--adapter; not checked, --source-path skips lakeql.config.ts)"
      )
      const tree = await readTree(outputRoot)
      const config = Object.entries(tree).find(([name]) =>
        name.endsWith("config.ts")
      )?.[1]
      expect(config).toContain('adapter: "fabric"')
    })
  })

  describe("existing error codes for old inputs", () => {
    it("reports ENDPOINT_FILE_NOT_FOUND for a missing file", async () => {
      const error = await runCreate(path.join(workDir, "missing.json"))

      expect(error).toMatchObject({ code: "ENDPOINT_FILE_NOT_FOUND" })
    })

    it("reports ENDPOINT_FILE_READ_FAILED for an unreadable file", async () => {
      const dirPath = path.join(workDir, "directory.json")
      await mkdir(dirPath)

      const error = await runCreate(dirPath)

      expect(error).toMatchObject({ code: "ENDPOINT_FILE_READ_FAILED" })
    })

    it("reports ENDPOINT_INVALID_JSON for malformed JSON", async () => {
      const filePath = await writeFixture("endpoint.json", "{ not json")

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_INVALID_JSON" })
    })

    it("reports ENDPOINT_UNSUPPORTED_VERSION for a v1 file", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        version: "1.0",
      })

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_UNSUPPORTED_VERSION" })
      expect((error as Error).message).toContain(
        `in ${filePath} is not supported`
      )
    })

    it("reports ENDPOINT_VALIDATION_FAILED with one line per schema issue", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        tableName: "1invalid",
      })

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_VALIDATION_FAILED" })
      expect(detailsOf(error)).toContain("  - tableName: ")
    })

    it("reports a top-level field named like a filter group key as a schema issue", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        fields: [...jsonDefinition.fields, { name: "Or", type: "String" }],
      })
      const error = await runCreate(filePath)
      expect(error).toMatchObject({ code: "ENDPOINT_VALIDATION_FAILED" })
      expect(detailsOf(error)).toContain(
        '  - fields.2.name: A top-level field name must not be one of "and", "or" (compared case-insensitively): the filter input uses them to group conditions.'
      )
    })

    it("reports ENDPOINT_DUPLICATE_FIELDS with the existing line format", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        fields: [
          { name: "order_id", type: "String" },
          { name: "order_id", type: "Integer" },
          { name: "created_at", type: "DateTime" },
        ],
      })

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_DUPLICATE_FIELDS" })
      expect(detailsOf(error)).toBe(
        '  - Duplicate field "order_id" at level: root'
      )
    })

    it("reports a duplicate column as ENDPOINT_DUPLICATE_FIELDS with its own line", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        fields: [
          { name: "order_line", column: "Order-Line", type: "String" },
          { name: "line", column: "order-line", type: "String" },
        ],
        mutation: false,
      })
      const error = await runCreate(filePath)
      expect(error).toMatchObject({ code: "ENDPOINT_DUPLICATE_FIELDS" })
      expect(detailsOf(error)).toBe(
        '  - Duplicate column "order-line" at level: root'
      )
    })

    it("reports ENDPOINT_RESERVED_NAME_COLLISION with the existing line format", async () => {
      const filePath = await writeJson("endpoint.json", {
        version: "2.0",
        tableName: "order_line_items",
        catalog: "hive",
        schema: "analytics_sales",
        mutation: { loadStrategy: "append", basePath: "order_line_items" },
        fields: [
          {
            name: "loaded_at",
            type: "DateTime",
            options: { autoFill: "write_timestamp" },
          },
          { name: "loaded_at_year", type: "Integer" },
        ],
      })

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_RESERVED_NAME_COLLISION" })
      expect(detailsOf(error)).toBe(
        '  - Field "loaded_at_year" collides with a reserved auto-fill companion column "loaded_at_year". Rename the field.'
      )
    })
  })

  describe("combined failures", () => {
    it("keeps the old code and groups the details by kind", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        fields: [
          { name: "order_id", type: "String" },
          { name: "order_id", type: "Integer" },
          { name: "created_at", type: "DateTime" },
        ],
        mutation: {
          loadStrategy: "append",
          basePath: "order_line_items",
          partitioning: "missing_field",
        },
      })

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_DUPLICATE_FIELDS" })
      const { details } = error as { details: string[] }
      expect(details).toHaveLength(2)
      expect(details[0]).toContain('Duplicate field "order_id"')
      expect(details[1]).toContain("mutation.partitioning")
    })
  })

  describe("errors that now surface earlier (D13)", () => {
    it("blocks a partition segment that names no field", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        mutation: {
          loadStrategy: "append",
          basePath: "order_line_items",
          partitioning: "missing_field",
        },
      })

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_VALIDATION_FAILED" })
      expect(detailsOf(error)).toContain("mutation.partitioning")
    })

    it("blocks a partition segment that names an Object field", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        fields: [
          { name: "order_id", type: "String" },
          {
            name: "address",
            type: "Object",
            fields: [{ name: "street", type: "String" }],
          },
        ],
        mutation: {
          loadStrategy: "append",
          basePath: "order_line_items",
          partitioning: "address",
        },
      })

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_VALIDATION_FAILED" })
      expect(detailsOf(error)).toContain("mutation.partitioning")
    })

    it("blocks a validation pattern that does not compile", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        fields: [
          {
            name: "order_id",
            type: "String",
            options: { validations: [{ type: "regex", pattern: "(" }] },
          },
          { name: "created_at", type: "DateTime" },
        ],
      })

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_VALIDATION_FAILED" })
      expect(detailsOf(error)).toContain("pattern")
    })
  })

  describe("code file loading", () => {
    it("hints at defineEndpoint for a code-form object exported as plain object", async () => {
      const filePath = await writeFixture(
        "endpoint.ts",
        `export default {
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  fields: { order_id: { type: "String" } },
}
`
      )

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_UNSUPPORTED_VERSION" })
      expect((error as Error).message).toContain("defineEndpoint")
    })

    it("reports a missing default export", async () => {
      const filePath = await writeFixture(
        "endpoint.mjs",
        "export const definition = {}\n"
      )

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_MISSING_DEFAULT_EXPORT" })
    })

    it("reports a non-object default export", async () => {
      const filePath = await writeFixture(
        "endpoint.mjs",
        'export default "order_line_items"\n'
      )

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_INVALID_EXPORT" })
    })

    it("validates the value defineEndpoint returned instead of letting it throw", async () => {
      const filePath = await writeFixture(
        "endpoint.ts",
        `import { defineEndpoint } from "@lakeql/endpoint"

export default defineEndpoint({
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "1invalid",
  fields: { order_id: { type: "String" } },
})
`
      )

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_VALIDATION_FAILED" })
      expect(detailsOf(error)).toContain("tableName")
    })

    it("reports other thrown errors as ENDPOINT_LOAD_FAILED and keeps the message", async () => {
      const filePath = await writeFixture(
        "endpoint.mjs",
        'throw new Error("boom from definition")\n'
      )

      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_LOAD_FAILED" })
      expect((error as Error).message).toContain("boom from definition")
    })
  })
})

const customDir = () =>
  path.join(outputRoot, "schemas/custom/hive/analytics_sales/order_line_items")

/** Runs create-endpoint without `--force`. */
async function runCreateAsking(filePath: string): Promise<unknown> {
  try {
    await createEndpointCommand().parseAsync(
      ["--from-file", filePath, "--source-path", outputRoot, "--skip-registry"],
      { from: "user" }
    )
  } catch (error) {
    return error
  }
  return undefined
}

describe("create-endpoint path rules and output folder", () => {
  beforeEach(async () => {
    workDir = path.join(
      import.meta.dirname,
      `.tmp-folder-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    outputRoot = path.join(workDir, "out")
    await mkdir(outputRoot, { recursive: true })
    confirmMock.mockReset()
    vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(workDir, { recursive: true, force: true })
  })

  describe("issue paths", () => {
    const invalidTs = `import { defineEndpoint } from "@lakeql/endpoint"
export default defineEndpoint({
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
  fields: {
    order_id: { type: "String" },
    address: {
      type: "Object",
      fields: {
        created_at: { type: "String", options: { autoFill: "write_timestamp" } },
      },
    },
  },
  mutation: { loadStrategy: "append", basePath: "order_line_items" },
})
`

    it("names the fields in the paths of a code input", async () => {
      const filePath = await writeFixture("endpoint.ts", invalidTs)
      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_VALIDATION_FAILED" })
      expect(detailsOf(error)).toContain(
        "fields.address.fields.created_at.options.autoFill"
      )
    })

    it("keeps the indexes in the paths of a JSON input", async () => {
      const filePath = await writeJson("endpoint.json", {
        ...jsonDefinition,
        fields: [
          { name: "order_id", type: "String" },
          {
            name: "address",
            type: "Object",
            fields: [
              {
                name: "created_at",
                type: "String",
                options: { autoFill: "write_timestamp" },
              },
            ],
          },
        ],
      })
      const error = await runCreate(filePath)

      expect(detailsOf(error)).toContain("fields.1.fields.0.options.autoFill")
      expect(detailsOf(error)).not.toContain("fields.address")
    })

    it("keeps the index for an invalid name", async () => {
      const filePath = await writeFixture(
        "endpoint.ts",
        `import { defineEndpoint } from "@lakeql/endpoint"
export default defineEndpoint({
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
  fields: {
    "bad-name": { type: "String" },
    order_id: { type: "String" },
  },
})
`
      )
      const error = await runCreate(filePath)

      expect(detailsOf(error)).toContain("fields.0.name")
    })

    it("keeps the index for a duplicated name and uses the name elsewhere", async () => {
      const filePath = await writeFixture(
        "endpoint.js",
        `export default ${JSON.stringify({
          ...jsonDefinition,
          fields: [
            {
              name: "order_id",
              type: "String",
              options: { validations: [{ type: "regex", pattern: "(" }] },
            },
            { name: "order_id", type: "String" },
            {
              name: "amount",
              type: "String",
              options: { validations: [{ type: "regex", pattern: "(" }] },
            },
          ],
          mutation: false,
        })}\n`
      )
      const error = await runCreate(filePath)

      expect(detailsOf(error)).toContain(
        "fields.0.options.validations.0.pattern"
      )
      expect(detailsOf(error)).toContain(
        "fields.amount.options.validations.0.pattern"
      )
    })

    it("reports duplicate columns of a code input", async () => {
      const filePath = await writeFixture(
        "endpoint.ts",
        `import { defineEndpoint } from "@lakeql/endpoint"
export default defineEndpoint({
  catalog: "hive",
  schema: "analytics_sales",
  tableName: "order_line_items",
  fields: {
    order_line: { type: "String", column: "Order-Line" },
    line: { type: "String", column: "order-line" },
  },
})
`
      )
      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_DUPLICATE_FIELDS" })
      expect(detailsOf(error)).toContain("Duplicate column")
    })
  })

  describe("output folder", () => {
    it("leaves an existing folder untouched when validation fails", async () => {
      await mkdir(customDir(), { recursive: true })
      await writeFile(path.join(customDir(), "marker.txt"), "keep")
      const filePath = await writeFixture(
        "endpoint.ts",
        tsSource
          .replace(
            '"order_line_items",\n  fields',
            '"order_line_items",\n  extra: 1,\n  fields'
          )
          .replace(
            'created_at: { type: "DateTime" }',
            'created_at: { type: "Text" }'
          )
      )
      const error = await runCreate(filePath)

      expect(error).toMatchObject({ code: "ENDPOINT_VALIDATION_FAILED" })
      expect(
        await readFile(path.join(customDir(), "marker.txt"), "utf-8")
      ).toBe("keep")
    })

    it("asks without naming a file when the input is outside the folder", async () => {
      await mkdir(customDir(), { recursive: true })
      confirmMock.mockResolvedValue(true)
      const filePath = await writeJson("endpoint.json", jsonDefinition)

      expect(await runCreateAsking(filePath)).toBeUndefined()
      expect(confirmMock).toHaveBeenCalledExactlyOnceWith(
        `Directory "${customDir()}" already exists. Overwrite?`
      )
    })

    it("names an input inside the folder and replaces it with endpoint.ts", async () => {
      await mkdir(customDir(), { recursive: true })
      const filePath = path.join(customDir(), "definition.ts")
      await writeFile(filePath, tsSource)
      confirmMock.mockResolvedValue(true)

      expect(await runCreateAsking(filePath)).toBeUndefined()
      expect(confirmMock).toHaveBeenCalledExactlyOnceWith(
        `Directory "${customDir()}" already exists and contains your input file "definition.ts". It will be replaced by a generated endpoint.ts. Overwrite?`
      )

      const tree = await readTree(customDir())

      expect(Object.keys(tree)).toContain("endpoint.ts")
      expect(Object.keys(tree)).not.toContain("definition.ts")
    })

    it("keeps the input inside the folder when the prompt is declined", async () => {
      await mkdir(customDir(), { recursive: true })
      const filePath = path.join(customDir(), "definition.ts")
      await writeFile(filePath, tsSource)
      confirmMock.mockResolvedValue(false)

      expect(await runCreateAsking(filePath)).toMatchObject({
        code: "CLI_ABORTED",
      })
      expect(await readFile(filePath, "utf-8")).toBe(tsSource)
    })

    it("does not ask when --force is given", async () => {
      await mkdir(customDir(), { recursive: true })
      const filePath = path.join(customDir(), "definition.ts")
      await writeFile(filePath, tsSource)

      expect(await runCreate(filePath)).toBeUndefined()
      expect(confirmMock).not.toHaveBeenCalled()
    })

    it("does not ask when the folder does not exist yet", async () => {
      const filePath = await writeJson("endpoint.json", jsonDefinition)

      expect(await runCreateAsking(filePath)).toBeUndefined()
      expect(confirmMock).not.toHaveBeenCalled()
    })
  })
})

describe("export command", () => {
  let stdoutSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    workDir = path.join(
      import.meta.dirname,
      `.tmp-export-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    await mkdir(workDir, { recursive: true })
    confirmMock.mockReset()
    stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true)
    vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(workDir, { recursive: true, force: true })
  })

  it("writes the same JSON to stdout for .json and .ts input", async () => {
    const jsonPath = await writeJson("endpoint.json", jsonDefinition)
    const tsPath = await writeFixture("endpoint.ts", tsSource)

    expect(await runExport(jsonPath)).toBeUndefined()
    expect(await runExport(tsPath)).toBeUndefined()

    const [fromJson, fromTs] = stdoutSpy.mock.calls.map(
      (call: unknown[]) => call[0]
    )
    expect(fromTs).toBe(fromJson)
    expect(JSON.parse(String(fromJson))).toStrictEqual(jsonDefinition)
  })

  it("writes the JSON to --out", async () => {
    const tsPath = await writeFixture("endpoint.ts", tsSource)
    const outPath = path.join(workDir, "nested", "endpoint.json")

    expect(await runExport(tsPath, ["--out", outPath])).toBeUndefined()

    expect(JSON.parse(await readFile(outPath, "utf-8"))).toStrictEqual(
      jsonDefinition
    )
    expect(stdoutSpy).not.toHaveBeenCalled()
  })

  it("asks before overwriting an existing --out file", async () => {
    const tsPath = await writeFixture("endpoint.ts", tsSource)
    const outPath = await writeFixture("existing.json", "keep")
    confirmMock.mockResolvedValue(false)

    const error = await runExport(tsPath, ["--out", outPath])

    expect(confirmMock).toHaveBeenCalledOnce()
    expect(error).toMatchObject({ code: "CLI_ABORTED" })
    expect(await readFile(outPath, "utf-8")).toBe("keep")
  })

  it("overwrites an existing --out file after the prompt is confirmed", async () => {
    const tsPath = await writeFixture("endpoint.ts", tsSource)
    const outPath = await writeFixture("existing.json", "keep")
    confirmMock.mockResolvedValue(true)

    expect(await runExport(tsPath, ["--out", outPath])).toBeUndefined()

    expect(confirmMock).toHaveBeenCalledExactlyOnceWith(
      `File "${outPath}" already exists. Overwrite?`
    )
    expect(JSON.parse(await readFile(outPath, "utf-8"))).toStrictEqual(
      jsonDefinition
    )
  })

  it("overwrites an existing --out file with --force without asking", async () => {
    const tsPath = await writeFixture("endpoint.ts", tsSource)
    const outPath = await writeFixture("existing.json", "keep")

    expect(
      await runExport(tsPath, ["--out", outPath, "--force"])
    ).toBeUndefined()

    expect(confirmMock).not.toHaveBeenCalled()
    expect(JSON.parse(await readFile(outPath, "utf-8"))).toStrictEqual(
      jsonDefinition
    )
  })

  it("fails with the issue list for an invalid definition", async () => {
    const filePath = await writeJson("endpoint.json", {
      ...jsonDefinition,
      tableName: "1invalid",
    })

    const error = await runExport(filePath)

    expect(error).toMatchObject({
      code: "ENDPOINT_VALIDATION_FAILED",
      exitCode: 1,
    })
    expect(detailsOf(error)).toContain("tableName")
    expect(stdoutSpy).not.toHaveBeenCalled()
  })

  it("exports source printed from a definition to a deep-equal definition", async () => {
    const filePath = await writeFixture(
      "printed.ts",
      printEndpointSource(jsonDefinition as never)
    )

    expect(await runExport(filePath)).toBeUndefined()

    expect(JSON.parse(String(stdoutSpy.mock.calls[0]?.[0]))).toStrictEqual(
      jsonDefinition
    )
  })
})
