import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { DataSourceConfigError } from "../src/errors/data-source-config-error"
import { loadConfig } from "../src/load-config"

let dir: string

/** Writes `lakeql.config.mjs` exporting the given source text and loads it. */
async function loadWith(exportSource: string) {
  fs.writeFileSync(
    path.join(dir, "lakeql.config.mjs"),
    `export default ${exportSource}\n`
  )
  return loadConfig({ cwd: dir })
}

describe("loadConfig validates hand-written entries", () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lakeql-load-validation-"))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it("rejects pre-resolved paging that breaks default <= max", async () => {
    await expect(
      loadWith(
        `{ dataSources: { s: { adapter: "a", connection: {}, paging: { defaultPerPage: 500, maxRecordsPerPage: 100 } } } }`
      )
    ).rejects.toBeInstanceOf(DataSourceConfigError)
  })

  it("rejects pre-resolved paging with non-positive or NaN values", async () => {
    await expect(
      loadWith(
        `{ dataSources: { s: { adapter: "a", connection: {}, paging: { defaultPerPage: -5, maxRecordsPerPage: NaN } } } }`
      )
    ).rejects.toBeInstanceOf(DataSourceConfigError)
  })

  it("keeps valid pre-resolved paging", async () => {
    const { config } = await loadWith(
      `{ dataSources: { s: { adapter: "a", connection: {}, paging: { defaultPerPage: 10, maxRecordsPerPage: 20 } } } }`
    )
    expect(config.dataSources.s?.paging).toStrictEqual({
      defaultPerPage: 10,
      maxRecordsPerPage: 20,
    })
  })

  it("rejects a string per-source defaultPerPage", async () => {
    await expect(
      loadWith(
        `{ dataSources: { s: { adapter: "a", connection: {}, defaultPerPage: "50" } } }`
      )
    ).rejects.toBeInstanceOf(DataSourceConfigError)
  })

  it("wraps a null data source in DataSourceConfigError", async () => {
    await expect(
      loadWith(`{ dataSources: { s: null } }`)
    ).rejects.toBeInstanceOf(DataSourceConfigError)
  })

  it("validates global paging when there are no data sources", async () => {
    await expect(
      loadWith(`{ dataSources: {}, paging: { defaultPerPage: -5 } }`)
    ).rejects.toBeInstanceOf(DataSourceConfigError)
  })
})
