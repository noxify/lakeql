import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { AdapterFactory } from "@lakeql/datasource"
import { FakeAdapterFactory } from "@lakeql/datasource/testing"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { DataSourceConfigError } from "../src/errors/data-source-config-error"
import { defineConfig } from "../src/index"
import type { AdapterDefinition, CodegenDefaults } from "../src/index"
import { loadConfig } from "../src/load-config"

function adapter(
  name: string,
  codegenDefaults?: CodegenDefaults
): AdapterDefinition<string, unknown, unknown, unknown> {
  const base = new FakeAdapterFactory()
  return {
    adapterName: name,
    factory: {
      adapterName: name,
      createDataSource: base.createDataSource.bind(base),
      createReadStrategy: base.createReadStrategy.bind(base),
      createWriteStrategy: base.createWriteStrategy.bind(base),
    } as AdapterFactory,
    validateDataSourceConfig: () => {},
    ...(codegenDefaults === undefined ? {} : { codegenDefaults }),
  } as unknown as AdapterDefinition<string, unknown, unknown, unknown>
}

const object: CodegenDefaults = { mapFormat: "object" }

describe("defineConfig: codegen.mapFormat", () => {
  it("leaves codegen unset when no tier sets a format", () => {
    const config = defineConfig({
      adapters: [adapter("a")],
      dataSources: { s: { adapter: "a", connection: {} } },
    })
    expect(config.dataSources.s?.codegen).toBeUndefined()
  })

  it("uses the adapter default when nothing else is set", () => {
    const config = defineConfig({
      adapters: [adapter("a", object)],
      dataSources: { s: { adapter: "a", connection: {} } },
    })
    expect(config.dataSources.s?.codegen).toStrictEqual({ mapFormat: "object" })
  })

  it("lets the global codegen win over the adapter default", () => {
    const config = defineConfig({
      adapters: [adapter("a", object)],
      dataSources: { s: { adapter: "a", connection: {} } },
      codegen: { mapFormat: "entries" },
    })
    expect(config.dataSources.s?.codegen).toStrictEqual({
      mapFormat: "entries",
    })
    expect(config.codegen).toStrictEqual({ mapFormat: "entries" })
  })

  it("lets the data source win over the global codegen", () => {
    const config = defineConfig({
      adapters: [adapter("a", object), adapter("b")],
      dataSources: {
        own: {
          adapter: "a",
          connection: {},
          codegen: { mapFormat: "entries" },
        },
        global: { adapter: "b", connection: {} },
      },
      codegen: { mapFormat: "object" },
    })
    expect(config.dataSources.own?.codegen).toStrictEqual({
      mapFormat: "entries",
    })
    expect(config.dataSources.global?.codegen).toStrictEqual({
      mapFormat: "object",
    })
  })

  it("sets the default per adapter, not for all", () => {
    const config = defineConfig({
      adapters: [adapter("a", object), adapter("b")],
      dataSources: {
        one: { adapter: "a", connection: {} },
        two: { adapter: "b", connection: {} },
      },
    })
    expect(config.dataSources.one?.codegen?.mapFormat).toBe("object")
    expect(config.dataSources.two?.codegen).toBeUndefined()
  })

  it.each([
    ["a data source", "list"],
    ["a data source", 1],
  ])("rejects an invalid mapFormat in %s", (_where, value) => {
    expect(() =>
      defineConfig({
        adapters: [adapter("a")],
        dataSources: {
          s: {
            adapter: "a",
            connection: {},
            codegen: { mapFormat: value as never },
          },
        },
      })
    ).toThrow(DataSourceConfigError)
  })

  it("rejects an invalid global mapFormat and a codegen that is no object", () => {
    expect(() =>
      defineConfig({
        adapters: [adapter("a")],
        dataSources: { s: { adapter: "a", connection: {} } },
        codegen: { mapFormat: "list" as never },
      })
    ).toThrow(/codegen\.mapFormat must be "entries" or "object"/u)
    expect(() =>
      defineConfig({
        adapters: [adapter("a")],
        dataSources: {
          s: { adapter: "a", connection: {}, codegen: "object" as never },
        },
      })
    ).toThrow(/codegen must be an object/u)
  })
})

describe("loadConfig: codegen.mapFormat", () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lakeql-codegen-"))
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })
  async function loadWith(source: string) {
    fs.writeFileSync(
      path.join(dir, "lakeql.config.mjs"),
      `export default ${source}\n`
    )
    return loadConfig({ cwd: dir })
  }

  it("keeps the resolved format of a defineConfig entry", async () => {
    const { config } = await loadWith(
      `{ dataSources: { s: { adapter: "a", connection: {}, codegen: { mapFormat: "object" } } } }`
    )
    expect(config.dataSources.s?.codegen).toStrictEqual({ mapFormat: "object" })
  })

  it("applies the global format to a hand-written entry", async () => {
    const { config } = await loadWith(
      `{ codegen: { mapFormat: "object" }, dataSources: { s: { adapter: "a", connection: {} }, t: { adapter: "a", connection: {}, codegen: { mapFormat: "entries" } } } }`
    )
    expect(config.codegen).toStrictEqual({ mapFormat: "object" })
    expect(config.dataSources.s?.codegen).toStrictEqual({ mapFormat: "object" })
    expect(config.dataSources.t?.codegen).toStrictEqual({
      mapFormat: "entries",
    })
  })

  it("applies the adapter default of a registered definition", async () => {
    const { config } = await loadWith(
      `{ adapters: [{ adapterName: "a", factory: { adapterName: "a" }, codegenDefaults: { mapFormat: "object" } }], dataSources: { s: { adapter: "a", connection: {} } } }`
    )
    expect(config.dataSources.s?.codegen).toStrictEqual({ mapFormat: "object" })
  })

  it("leaves codegen unset without any tier", async () => {
    const { config } = await loadWith(
      `{ dataSources: { s: { adapter: "a", connection: {} } } }`
    )
    expect(config.dataSources.s?.codegen).toBeUndefined()
    expect(config.codegen).toBeUndefined()
  })

  it("rejects an invalid format in a source, globally and with no sources", async () => {
    await expect(
      loadWith(
        `{ dataSources: { s: { adapter: "a", connection: {}, codegen: { mapFormat: "x" } } } }`
      )
    ).rejects.toBeInstanceOf(DataSourceConfigError)
    await expect(
      loadWith(
        `{ codegen: { mapFormat: "x" }, dataSources: { s: { adapter: "a", connection: {} } } }`
      )
    ).rejects.toBeInstanceOf(DataSourceConfigError)
    await expect(
      loadWith(`{ codegen: { mapFormat: "x" }, dataSources: {} }`)
    ).rejects.toBeInstanceOf(DataSourceConfigError)
  })
})
