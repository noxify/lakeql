import { describe, expect, it } from "vitest"

import { resolveEndpointAdapter } from "@/commands/create-endpoint"
import { CliError } from "@/errors"

describe(resolveEndpointAdapter, () => {
  const dataSources = { warehouse: { adapter: "trino" } }

  it("uses the adapter of a configured data source", () => {
    const result = resolveEndpointAdapter({
      dataSourceName: "warehouse",
      adapterFlag: undefined,
      dataSources,
    })
    expect(result.adapter).toBe("trino")
  })

  it.each(["constructor", "toString", "__proto__", "hasOwnProperty"])(
    "rejects the unconfigured data source name %s",
    (dataSourceName) => {
      expect(() =>
        resolveEndpointAdapter({
          dataSourceName,
          adapterFlag: undefined,
          dataSources,
        })
      ).toThrow(CliError)
    }
  )

  it("accepts an own data source named __proto__", () => {
    const own = JSON.parse('{"__proto__":{"adapter":"fabric"}}')
    const result = resolveEndpointAdapter({
      dataSourceName: "__proto__",
      adapterFlag: undefined,
      dataSources: own,
    })
    expect(result.adapter).toBe("fabric")
  })
})
