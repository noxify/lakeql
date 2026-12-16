import { describe, expect, it } from "vitest"

import { parseTrinoJson, trinoJsonReviver } from "../src/reviver"

describe(parseTrinoJson, () => {
  it("returns an integer above 2^53 as an exact bigint", () => {
    expect(
      parseTrinoJson('{"data":[[9223372036854775807,-9223372036854775808]]}')
    ).toStrictEqual({
      data: [[9_223_372_036_854_775_807n, -9_223_372_036_854_775_808n]],
    })
  })

  it("returns 2^53 and 2^53+1 as bigints and keeps 2^53-1 a number", () => {
    expect(parseTrinoJson("[9007199254740992,9007199254740993]")).toStrictEqual(
      [9_007_199_254_740_992n, 9_007_199_254_740_993n]
    )
    expect(
      parseTrinoJson("[9007199254740991,-9007199254740991]")
    ).toStrictEqual([9_007_199_254_740_991, -9_007_199_254_740_991])
  })

  it("keeps small integers, decimals and exponent forms as numbers", () => {
    expect(parseTrinoJson("[0,42,1.5,1e300,12345.678,1.0E+2]")).toStrictEqual([
      0, 42, 1.5, 1e300, 12_345.678, 100,
    ])
  })

  it("leaves strings with digits, null and booleans unchanged", () => {
    expect(
      parseTrinoJson('["18446744073709551615","1.5",null,true]')
    ).toStrictEqual(["18446744073709551615", "1.5", null, true])
  })

  it("reads integers inside nested rows, arrays and maps", () => {
    expect(
      parseTrinoJson('[[{"a":[1,9007199254740993]},{"9007199254740993":2}]]')
    ).toStrictEqual([
      [{ a: [1, 9_007_199_254_740_993n] }, { "9007199254740993": 2 }],
    ])
  })

  it("returns a double written like an integer as a bigint (the transformer rounds it for Float)", () => {
    // Trino writes a `double` that is a whole number with a point or exponent;
    // if a server did not, the text would look like an integer. This pins what
    // the reviver does then: it returns a bigint, and the response transformer
    // rounds it for a Float field.
    expect(parseTrinoJson("[9007199254740993]")).toStrictEqual([
      9_007_199_254_740_993n,
    ])
  })

  it("rejects text that is not JSON", () => {
    expect(() => parseTrinoJson("{")).toThrow(SyntaxError)
  })
})

describe(trinoJsonReviver, () => {
  it("throws a clear error for a number when context.source is missing", () => {
    expect(() => trinoJsonReviver("k", 1)).toThrow(/context\.source/u)
    expect(() => trinoJsonReviver("k", 1)).toThrow(/Node\.js 24/u)
  })

  it("does not need the source for a value that is not a number", () => {
    expect(trinoJsonReviver("k", "x")).toBe("x")
    expect(trinoJsonReviver("k", null)).toBeNull()
  })
})
