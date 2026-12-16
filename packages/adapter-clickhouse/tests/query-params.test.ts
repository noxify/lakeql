import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import {
  MAX_PARAMETER_BYTES,
  MAX_QUERY_PARAMETERS,
  toNamedParams,
} from "../src/query-params"

const MARKER = "marker-value-7731"

function messageOf(run: () => unknown): string {
  try {
    run()
  } catch (error) {
    return (error as Error).message
  }
  return ""
}

describe(toNamedParams, () => {
  it("returns an empty object without parameters", () => {
    expect(toNamedParams(undefined)).toStrictEqual({})
    expect(toNamedParams([])).toStrictEqual({})
  })

  it("maps the 1-based position n to p<n>", () => {
    expect(toNamedParams(["a", 2, true])).toStrictEqual({
      p1: "a",
      p2: 2,
      p3: true,
    })
  })

  it("sends a DecimalValue as its text", () => {
    expect(
      toNamedParams([DecimalValue.parse("12.50"), DecimalValue.parse("-0.05")])
    ).toStrictEqual({ p1: "12.50", p2: "-0.05" })
  })

  it("formats a Date as UTC with milliseconds", () => {
    expect(toNamedParams([new Date("2026-07-01T12:34:56.789Z")]).p1).toBe(
      "2026-07-01 12:34:56.789"
    )
    expect(toNamedParams([new Date("2026-07-01T00:00:00.000Z")]).p1).toBe(
      "2026-07-01 00:00:00.000"
    )
  })

  it("formats the epoch and pre-1970 dates", () => {
    expect(toNamedParams([new Date(0)]).p1).toBe("1970-01-01 00:00:00.000")
    expect(toNamedParams([new Date("1969-12-31T23:59:59.001Z")]).p1).toBe(
      "1969-12-31 23:59:59.001"
    )
    expect(toNamedParams([new Date("1850-03-04T05:06:07.008Z")]).p1).toBe(
      "1850-03-04 05:06:07.008"
    )
  })

  it("rejects an invalid Date with a TypeError", () => {
    expect(() => toNamedParams([new Date("nope")])).toThrow(TypeError)
  })

  it("sends a bigint as a decimal string", () => {
    expect(toNamedParams([12_345_678_901_234_567_890n]).p1).toBe(
      "12345678901234567890"
    )
  })

  it("rejects an unsupported value type with a TypeError", () => {
    expect(() => toNamedParams([null])).toThrow(TypeError)
    expect(() => toNamedParams([{}])).toThrow(TypeError)
  })

  it("accepts the maximum parameter count and rejects one more", () => {
    expect(
      Object.keys(
        toNamedParams(Array.from({ length: MAX_QUERY_PARAMETERS }, () => "a"))
      )
    ).toHaveLength(998)
    expect(() =>
      toNamedParams(Array.from({ length: MAX_QUERY_PARAMETERS + 1 }, () => "a"))
    ).toThrow(DataSourceValidationError)
    expect(() => toNamedParams(Array.from({ length: 999 }, () => "a"))).toThrow(
      /998/u
    )
  })

  it("accepts a value at the byte limit and rejects one byte more", () => {
    expect(() => toNamedParams(["a".repeat(MAX_PARAMETER_BYTES)])).not.toThrow()
    expect(() => toNamedParams(["a".repeat(MAX_PARAMETER_BYTES + 1)])).toThrow(
      DataSourceValidationError
    )
  })

  it("counts bytes, not characters", () => {
    // 3 bytes per character: 43_691 characters exceed 131072 bytes.
    const value = "€".repeat(43_691)
    expect(value.length).toBeLessThan(MAX_PARAMETER_BYTES)
    expect(() => toNamedParams([value])).toThrow(DataSourceValidationError)
    expect(() => toNamedParams(["€".repeat(43_690)])).not.toThrow()
  })

  it("names the limit and the 1-based index but never the value", () => {
    const message = messageOf(
      toNamedParams.bind(null, [
        "ok",
        `${MARKER}${"a".repeat(MAX_PARAMETER_BYTES)}`,
      ])
    )
    expect(message).toContain("parameter 2")
    expect(message).toContain(String(MAX_PARAMETER_BYTES))
    expect(message).not.toContain(MARKER)
  })
})
