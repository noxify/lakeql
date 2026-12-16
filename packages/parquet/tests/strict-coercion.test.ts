import { DataSourceValidationError } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import type { JsonSchema } from "../src/converter"
import {
  coerceValue,
  transformRecord,
  transformRows,
} from "../src/row-transform"

const integer: JsonSchema = { type: ["integer", "null"] }
const object: JsonSchema = {
  type: ["object", "null"],
  properties: { k: { type: ["string", "null"] } },
}
const array: JsonSchema = { type: "array", items: { type: ["string", "null"] } }

describe("64-bit integer range", () => {
  it.each([
    [9_223_372_036_854_775_807n, 9_223_372_036_854_775_807n],
    [-(2n ** 63n), -(2n ** 63n)],
    ["9223372036854775807", 9_223_372_036_854_775_807n],
    ["-9223372036854775808", -(2n ** 63n)],
  ])("accepts the bound %s", (value, expected) => {
    expect(coerceValue(value, integer, ["f"])).toBe(expected)
  })

  it.each([
    2n ** 63n,
    -(2n ** 63n) - 1n,
    2n ** 64n - 1n,
    "9223372036854775808",
    "-9223372036854775809",
    `1${"0".repeat(40)}`,
  ])("rejects %s and names the column", (value) => {
    expect(() => coerceValue(value, integer, ["f"])).toThrow(
      DataSourceValidationError
    )
    expect(() => coerceValue(value, integer, ["f"])).toThrow(/column "f"/u)
  })
})

describe("integer columns", () => {
  it.each([
    [5, 5n],
    [-7, -7n],
    [0, 0n],
    [10n, 10n],
    ["12", 12n],
    ["-12", -12n],
  ])("accepts %s", (value, expected) => {
    expect(coerceValue(value, integer, ["f"])).toBe(expected)
  })

  it.each([
    "",
    " 12 ",
    "0x10",
    "1e3",
    "abc",
    "+5",
    "1.5",
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    2 ** 53,
    true,
    [],
    [5],
    {},
  ])("rejects %s with a 400 that names the column", (value) => {
    expect(() => coerceValue(value, integer, ["f"])).toThrow(
      DataSourceValidationError
    )
    expect(() => coerceValue(value, integer, ["f"])).toThrow(/"f"/u)
  })

  it("names the nested column path", () => {
    const nested: JsonSchema = {
      type: "object",
      properties: { a: { type: "object", properties: { n: integer } } },
    }
    const call = () => transformRecord({ a: { n: "x" } }, nested)
    expect(call).toThrow(/"a\.n"/u)
    expect(call).toThrow(expect.objectContaining({ field: "a.n" }))
  })
})

describe("object and array columns", () => {
  it("accepts a plain object, a null-prototype object and an array", () => {
    expect(coerceValue({ k: "v" }, object, ["o"])).toStrictEqual({ k: "v" })
    expect(
      coerceValue(Object.assign(Object.create(null), { k: "v" }), object, ["o"])
    ).toStrictEqual({ k: "v" })
    expect(coerceValue(["a"], array, ["a"])).toStrictEqual(["a"])
  })

  it.each(["abc", 5, true, [], [1], new Date(0), new Map()])(
    "rejects %s for an object column",
    (value) => {
      expect(() => coerceValue(value, object, ["o"])).toThrow(
        DataSourceValidationError
      )
      expect(() => coerceValue(value, object, ["o"])).toThrow(/"o"/u)
    }
  )

  it.each(["abc", 5, true, {}, { length: 1 }])(
    "rejects %s for an array column",
    (value) => {
      expect(() => coerceValue(value, array, ["a"])).toThrow(
        DataSourceValidationError
      )
      expect(() => coerceValue(value, array, ["a"])).toThrow(/"a"/u)
    }
  )
})

describe("row in the error", () => {
  const schema: JsonSchema = { type: "object", properties: { n: integer } }

  it("names the row index and keeps the column", () => {
    const rows = transformRows([{ n: 1 }, { n: 2 }, { n: "x" }], schema)
    expect(rows.next().done).toBeFalsy()
    expect(rows.next().done).toBeFalsy()
    expect(() => rows.next()).toThrow(/Row 2.*"n"/u)
  })
})
