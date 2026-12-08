import { describe, expect, it } from "vitest"

import { parseAmount } from "../src/amount"

describe(parseAmount, () => {
  it.each([-5, Number.NaN, 1.5, 0, Number.POSITIVE_INFINITY])(
    "rejects %s",
    (value) => {
      expect(() => parseAmount(value)).toThrow(
        `Invalid --amount "${value}": expected a positive integer`
      )
    }
  )

  it.each([1, 1000])("accepts %s", (value) => {
    expect(parseAmount(value)).toBe(value)
  })
})
