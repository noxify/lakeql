import { describe, expect, it } from "vitest"

import {
  DecimalValue,
  DataSourceValidationError,
  fitDecimal,
  parseDecimalParameters,
} from "../src/index"

describe(DecimalValue, () => {
  it.each([
    ["12.50", "12.50", 4, 2],
    ["0.05", "0.05", 2, 2],
    ["12", "12", 2, 0],
    ["-3.10", "-3.10", 3, 2],
    ["0", "0", 1, 0],
    ["007.5", "7.5", 2, 1],
    ["0000000000", "0", 1, 0],
    ["-0.00", "0.00", 2, 2],
    ["-0", "0", 1, 0],
  ])("parses %s", (input, text, precision, scale) => {
    const value = DecimalValue.parse(input)
    expect(value.text).toBe(text)
    expect(value.precision).toBe(precision)
    expect(value.scale).toBe(scale)
    expect(value.toString()).toBe(text)
    expect(JSON.stringify({ value })).toBe(JSON.stringify({ value: text }))
  })

  it.each(["", "+1", " 1", "1 ", ".5", "5.", "1e3", "1.2.3", "abc", "--1"])(
    "rejects %j",
    (input) => {
      expect(DecimalValue.tryParse(input)).toBeUndefined()
      expect(() => DecimalValue.parse(input)).toThrow(DataSourceValidationError)
    }
  )

  it("limits the canonical text to 76 digits and the raw text to 200 characters", () => {
    expect(DecimalValue.tryParse("1".repeat(76))?.precision).toBe(76)
    expect(DecimalValue.tryParse("1".repeat(77))).toBeUndefined()
    expect(DecimalValue.tryParse(`${"0".repeat(100)}1`)?.text).toBe("1")
    expect(DecimalValue.tryParse("0".repeat(201))).toBeUndefined()
  })

  it("never puts the text in the error message", () => {
    expect(() => DecimalValue.parse("12x")).toThrow(/^(?!.*12x)/u)
  })

  it("is frozen and recognized by its brand", () => {
    const value = DecimalValue.parse("1.5")
    expect(Object.isFrozen(value)).toBeTruthy()
    expect(DecimalValue.is(value)).toBeTruthy()
    expect(DecimalValue.is("1.5")).toBeFalsy()
    expect(DecimalValue.is({ text: "1.5" })).toBeFalsy()
  })

  it("does not recognize other values", () => {
    expect(DecimalValue.is(null)).toBeFalsy()
    expect(DecimalValue.is(1n)).toBeFalsy()
  })
})
describe(fitDecimal, () => {
  it("pads to the scale and returns the unscaled bigint", () => {
    expect(fitDecimal("1.5", 10, 2)).toStrictEqual({
      ok: true,
      text: "1.50",
      unscaled: 150n,
    })
    expect(fitDecimal(DecimalValue.parse("-0.05"), 5, 2)).toStrictEqual({
      ok: true,
      text: "-0.05",
      unscaled: -5n,
    })
    expect(fitDecimal(7n, 5, 2)).toStrictEqual({
      ok: true,
      text: "7.00",
      unscaled: 700n,
    })
    expect(fitDecimal("-0.00", 5, 2)).toStrictEqual({
      ok: true,
      text: "0.00",
      unscaled: 0n,
    })
    expect(fitDecimal("12", 5, 0)).toStrictEqual({
      ok: true,
      text: "12",
      unscaled: 12n,
    })
  })

  it("accepts the edge of the precision", () => {
    expect(fitDecimal("999.99", 5, 2).ok).toBeTruthy()
    expect(fitDecimal("0.99", 2, 2).ok).toBeTruthy()
  })

  it("reports the reason a value does not fit, and never rounds", () => {
    expect(fitDecimal("abc", 10, 2)).toStrictEqual({
      ok: false,
      reason: "invalid",
    })
    expect(fitDecimal("1.505", 10, 2)).toStrictEqual({
      ok: false,
      reason: "scale",
    })
    expect(fitDecimal("1000", 5, 2)).toStrictEqual({
      ok: false,
      reason: "precision",
    })
    expect(fitDecimal(1000n, 5, 2)).toStrictEqual({
      ok: false,
      reason: "precision",
    })
  })
})
describe(parseDecimalParameters, () => {
  it.each([
    ["decimal(10, 2)", { precision: 10, scale: 2 }],
    ["Decimal(10,2)", { precision: 10, scale: 2 }],
    ["decimal( 10 , 2 )", { precision: 10, scale: 2 }],
    ["Decimal(10)", { precision: 10, scale: 0 }],
    ["decimal(76, 76)", { precision: 76, scale: 76 }],
  ])("reads %s", (input, expected) => {
    expect(parseDecimalParameters(input)).toStrictEqual(expected)
  })

  it.each([
    "decimal",
    "decimal(0)",
    "decimal(77)",
    "decimal(10, 11)",
    "decimal(a, b)",
    "decimal(1, 2, 3)",
    "decimal()",
    "decimal(10, -1)",
  ])("returns undefined for %s", (input) => {
    expect(parseDecimalParameters(input)).toBeUndefined()
  })
})
