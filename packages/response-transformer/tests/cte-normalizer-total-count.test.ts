import { describe, expect, it } from "vitest"

import { createCteResponseNormalizer } from "../src/cte-normalizer"

function normalize(totalCount: number) {
  const normalizer = createCteResponseNormalizer({
    adapterName: "test",
    isPresentSentinel: (value) => value === true,
    acceptedSentinelDescription: "true",
    isPlainObject: (value) => typeof value === "object" && value !== null,
  })
  return normalizer.normalize<Record<string, unknown>>({
    response: [
      {
        __lakeql_total_records: totalCount,
        __lakeql_record_present: true,
        id: 1,
      },
    ],
    selectFields: [],
    fields: [],
    schema: {},
  } as never)
}
describe("createCteResponseNormalizer totalCount", () => {
  it("accepts a safe integer", () => {
    expect(normalize(Number.MAX_SAFE_INTEGER).totalCount).toBe(
      Number.MAX_SAFE_INTEGER
    )
  })

  it.each([2 ** 53, 2 ** 53 + 2, 1e300])("rejects unsafe count %s", (n) => {
    expect(() => normalize(n)).toThrow(RangeError)
  })
})
