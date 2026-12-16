import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import {
  loadEndpointSources,
  loadSchema,
  SchemaFilesNotFoundError,
} from "../src/schema"

describe(loadSchema, () => {
  let emptyDir: string

  beforeEach(async () => {
    emptyDir = await mkdtemp(path.join(tmpdir(), "lakeql-schema-"))
  })

  afterEach(async () => {
    await rm(emptyDir, { recursive: true, force: true })
  })

  it("throws a typed SchemaFilesNotFoundError when no schema files exist", async () => {
    await expect(loadSchema({ schemaPath: emptyDir })).rejects.toBeInstanceOf(
      SchemaFilesNotFoundError
    )
  })

  it("points the user at the pull command and schemaPath option", async () => {
    // A fresh project has no generated schemas yet; the message must tell the
    // user how to produce them rather than only listing glob patterns.
    await expect(loadSchema({ schemaPath: emptyDir })).rejects.toThrow(/pull/u)
    await expect(loadSchema({ schemaPath: emptyDir })).rejects.toThrow(
      /schemaPath/u
    )
  })

  it("does not cache a rejected load", async () => {
    await expect(loadSchema({ schemaPath: emptyDir })).rejects.toBeInstanceOf(
      SchemaFilesNotFoundError
    )
    // The failure must not stick: once a schema file exists the load retries.
    await writeFile(path.join(emptyDir, "query-schema.mjs"), "export {}\n")
    await expect(loadSchema({ schemaPath: emptyDir })).resolves.toBeDefined()
  })

  it("never imports schema files under node_modules", async () => {
    const dep = path.join(emptyDir, "node_modules", "some-dep")
    const marker = path.join(emptyDir, "IMPORTED")
    await mkdir(dep, { recursive: true })
    await writeFile(
      path.join(dep, "query-schema.mjs"),
      `import { writeFileSync } from "node:fs"\nwriteFileSync(${JSON.stringify(marker)}, "x")\n`
    )
    await expect(loadSchema({ schemaPath: emptyDir })).rejects.toBeInstanceOf(
      SchemaFilesNotFoundError
    )
    await expect(access(marker)).rejects.toThrow(/ENOENT/u)
  })

  it("resolves the schema dir from baseDir when schemaPath is omitted", async () => {
    // With no schemaPath, the search must happen in the consumer's baseDir —
    // never inside the installed @lakeql/api package (which would always fail).
    await expect(loadSchema({ baseDir: emptyDir })).rejects.toMatchObject({
      name: "SchemaFilesNotFoundError",
      schemaDir: emptyDir,
    })
  })
})

describe(loadEndpointSources, () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lakeql-sources-"))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function writeModule(relative: string, source: string) {
    const file = path.join(dir, relative)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, source)
  }

  it("reads sourceConfig next to each schema file and skips folders without one", async () => {
    await writeModule("schemas/a/query-schema.mjs", "export {}\n")
    await writeModule(
      "schemas/a/config.mjs",
      'export const sourceConfig = { dataSource: "warehouse", adapter: "trino" }\n'
    )
    // Hand-written schema without a config module.
    await writeModule("schemas/b/query-schema.mjs", "export {}\n")
    // A config module without a sourceConfig export.
    await writeModule("schemas/c/query-schema.mjs", "export {}\n")
    await writeModule("schemas/c/config.mjs", "export const other = 1\n")

    const sources = await loadEndpointSources({ schemaPath: dir })

    expect(sources).toStrictEqual([
      {
        configPath: path.join(dir, "schemas/a/config.mjs"),
        dataSource: "warehouse",
        adapter: "trino",
      },
    ])
  })

  it("reads maxDecimalPrecision when it is a positive integer", async () => {
    await writeModule("schemas/a/query-schema.mjs", "export {}\n")
    await writeModule(
      "schemas/a/config.mjs",
      'export const sourceConfig = { dataSource: "w", adapter: "trino" }\nexport const maxDecimalPrecision = 38\n'
    )
    await writeModule("schemas/b/query-schema.mjs", "export {}\n")
    await writeModule(
      "schemas/b/config.mjs",
      'export const sourceConfig = { dataSource: "w", adapter: "trino" }\nexport const maxDecimalPrecision = "38"\n'
    )
    const sources = await loadEndpointSources({ schemaPath: dir })
    expect(
      sources.map((source) => source.maxDecimalPrecision).toSorted()
    ).toStrictEqual([38, undefined])
  })
})
