import { FakeAdapterFactory } from "@lakeql/datasource/testing"
import { describe, expect, it } from "vitest"

import type { AdapterDefinition } from "../src/index"
import { defineConfig } from "../src/index"

describe("defineConfig own __proto__ data source", () => {
  it("keeps a data source named __proto__ as an own key", () => {
    const base = new FakeAdapterFactory()
    const adapter = {
      adapterName: "a",
      factory: {
        adapterName: "a",
        createDataSource: base.createDataSource.bind(base),
        createReadStrategy: base.createReadStrategy.bind(base),
        createWriteStrategy: base.createWriteStrategy.bind(base),
      },
      validateDataSourceConfig: () => {},
    } as unknown as AdapterDefinition<string, unknown>
    const dataSources = JSON.parse(
      '{"__proto__":{"adapter":"a","connection":{"h":1}},"ok":{"adapter":"a","connection":{}}}'
    ) as never
    const config = defineConfig({ adapters: [adapter], dataSources })
    expect(Object.keys(config.dataSources)).toStrictEqual(["__proto__", "ok"])
    expect(Object.getPrototypeOf(config.dataSources)).toBe(Object.prototype)
    expect(
      Object.getOwnPropertyDescriptor(config.dataSources, "__proto__")?.value
    ).toMatchObject({ adapter: "a" })
  })
})
