import { describe, expect, it } from "vitest"

import { createCteResponseNormalizer } from "../src/cte-normalizer"

describe("createCteResponseNormalizer own __proto__ column", () => {
  it("keeps a column named __proto__ as an own key", () => {
    const normalizer = createCteResponseNormalizer({
      adapterName: "test",
      isPresentSentinel: (value) => value === true,
      acceptedSentinelDescription: "true",
      isPlainObject: (value) => typeof value === "object" && value !== null,
    })
    const row = JSON.parse(
      '{"__lakeql_total_records":1,"__lakeql_record_present":true,"__proto__":{"x":1},"id":1}'
    ) as unknown
    const { data } = normalizer.normalize<Record<string, unknown>>({
      response: [row],
      selectFields: [],
      fields: [],
      schema: {},
    } as never)
    const [record] = data as [Record<string, unknown>]
    expect(Object.keys(record)).toStrictEqual(["__proto__", "id"])
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype)
  })
})
