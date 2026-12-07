import { describe, expect, it } from "vitest"

import { createCteResponseNormalizer } from "../src/cte-normalizer"

/** Largest absolute millisecond value a JavaScript `Date` can hold. */
const MAX_DATE_MS = 8.64e15

function normalizeDate(seconds: number | null) {
  const normalizer = createCteResponseNormalizer({
    adapterName: "test",
    isPresentSentinel: (value) => value === true,
    acceptedSentinelDescription: "true",
    isPlainObject: (value) => typeof value === "object" && value !== null,
  })
  const result = normalizer.normalize<Record<string, unknown>>({
    response: [
      {
        __lakeql_total_records: 1,
        __lakeql_record_present: true,
        created: seconds,
      },
    ],
    selectFields: [],
    fields: [{ type: "DateTime", column: "created" }],
    schema: {},
  } as never)
  return result.data[0]?.created
}

describe("createCteResponseNormalizer date range", () => {
  it.each([
    [MAX_DATE_MS / 1000, MAX_DATE_MS],
    [-MAX_DATE_MS / 1000, -MAX_DATE_MS],
    [0, 0],
  ])("keeps %s seconds inside the valid date range", (seconds, ms) => {
    const value = normalizeDate(seconds)
    expect(value).toBe(ms)
    expect(Number.isNaN(new Date(value as number).getTime())).toBeFalsy()
  })

  it.each([MAX_DATE_MS / 1000 + 1, -MAX_DATE_MS / 1000 - 1, 1e300, -1e300])(
    "returns null on purpose for %s seconds outside the range",
    (seconds) => {
      expect(normalizeDate(seconds)).toBeNull()
    }
  )

  it("keeps a null date as null", () => {
    expect(normalizeDate(null)).toBeNull()
  })
})
