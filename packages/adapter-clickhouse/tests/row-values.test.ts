import { describe, expect, it } from "vitest"

import { parseClickHouseJson } from "../src/row-values"

describe(parseClickHouseJson, () => {
  it("keeps null as null for a Nullable(UInt64) column", () => {
    expect(parseClickHouseJson('{"v":null}')).toStrictEqual({ v: null })
  })

  it("accepts zero and count() results", () => {
    expect(parseClickHouseJson('{"v":0}')).toStrictEqual({ v: 0 })
    expect(parseClickHouseJson('{"n":3}')).toStrictEqual({ n: 3 })
  })

  it("returns the UInt64 maximum as an exact bigint", () => {
    expect(parseClickHouseJson('{"v":18446744073709551615}')).toStrictEqual({
      v: 18_446_744_073_709_551_615n,
    })
  })

  it("returns an integer just beyond 2^53 as a bigint", () => {
    expect(parseClickHouseJson('{"v":9007199254740993}')).toStrictEqual({
      v: 9_007_199_254_740_993n,
    })
    expect(parseClickHouseJson('{"v":9007199254740992}')).toStrictEqual({
      v: 9_007_199_254_740_992n,
    })
  })

  it("keeps the safe integer bounds as numbers", () => {
    expect(parseClickHouseJson('{"v":9007199254740991}')).toStrictEqual({
      v: 9_007_199_254_740_991,
    })
    expect(parseClickHouseJson('{"v":-9007199254740991}')).toStrictEqual({
      v: -9_007_199_254_740_991,
    })
  })

  it("returns negative integers beyond the safe range as bigints", () => {
    expect(parseClickHouseJson('{"v":-9007199254740993}')).toStrictEqual({
      v: -9_007_199_254_740_993n,
    })
    expect(parseClickHouseJson('{"v":-9223372036854775808}')).toStrictEqual({
      v: -9_223_372_036_854_775_808n,
    })
  })

  it("returns Int128 and UInt256 sized values as exact bigints", () => {
    expect(
      parseClickHouseJson('{"a":170141183460469231731687303715884105727}')
    ).toStrictEqual({ a: 170_141_183_460_469_231_731_687_303_715_884_105_727n })
    expect(
      parseClickHouseJson(
        '{"b":115792089237316195423570985008687907853269984665640564039457584007913129639935}'
      )
    ).toStrictEqual({ b: 2n ** 256n - 1n })
  })

  it("leaves floats, exponents and decimals untouched", () => {
    expect(
      parseClickHouseJson('{"a":1.5,"b":1e300,"c":12345.678}')
    ).toStrictEqual({
      a: 1.5,
      b: 1e300,
      c: 12_345.678,
    })
  })

  it("reaches into nested tuples, arrays and maps", () => {
    expect(
      parseClickHouseJson('{"t":{"a":1,"b":[1,2,{"c":3}]},"m":{"k":5}}')
    ).toStrictEqual({ t: { a: 1, b: [1, 2, { c: 3 }] }, m: { k: 5 } })
    expect(
      parseClickHouseJson('{"t":{"a":[1,18446744073709551615]}}')
    ).toStrictEqual({
      t: { a: [1, 18_446_744_073_709_551_615n] },
    })
    expect(
      parseClickHouseJson('{"m":{"k":18446744073709551615}}')
    ).toStrictEqual({
      m: { k: 18_446_744_073_709_551_615n },
    })
  })

  it("keeps a __proto__ key as an own property", () => {
    const parsed = parseClickHouseJson('{"__proto__":{"x":1}}') as object
    expect(Object.hasOwn(parsed, "__proto__")).toBeTruthy()
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype)
  })

  it("leaves strings containing digits untouched", () => {
    expect(
      parseClickHouseJson('{"s":"18446744073709551615","t":"9007199254740993"}')
    ).toStrictEqual({
      s: "18446744073709551615",
      t: "9007199254740993",
    })
  })
})
