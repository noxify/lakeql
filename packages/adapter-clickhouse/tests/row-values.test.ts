import { describe, expect, it } from "vitest"

import { ClickHouseValueError, parseClickHouseJson } from "../src/row-values"

function failure(text: string): ClickHouseValueError {
  try {
    parseClickHouseJson(text)
  } catch (error) {
    return error as ClickHouseValueError
  }
  throw new Error("expected parseClickHouseJson to throw")
}

describe(parseClickHouseJson, () => {
  it("keeps null as null for a Nullable(UInt64) column", () => {
    expect(parseClickHouseJson('{"v":null}')).toStrictEqual({ v: null })
  })

  it("accepts zero and count() results", () => {
    expect(parseClickHouseJson('{"v":0}')).toStrictEqual({ v: 0 })
    expect(parseClickHouseJson('{"n":3}')).toStrictEqual({ n: 3 })
  })

  it("rejects the UInt64 maximum and names the field", () => {
    const error = failure('{"v":18446744073709551615}')
    expect(error).toBeInstanceOf(ClickHouseValueError)
    expect(error.message).toContain('"v"')
    expect(error.message).not.toContain("18446744073709551615")
    expect(error.message).not.toContain("18446744073709552000")
  })

  it("rejects an integer just beyond 2^53", () => {
    expect(failure('{"v":9007199254740993}').message).toContain('"v"')
  })

  it("accepts the safe integer bounds", () => {
    expect(parseClickHouseJson('{"v":9007199254740991}')).toStrictEqual({
      v: 9_007_199_254_740_991,
    })
    expect(parseClickHouseJson('{"v":-9007199254740991}')).toStrictEqual({
      v: -9_007_199_254_740_991,
    })
  })

  it("rejects negative integers beyond the safe range", () => {
    expect(failure('{"v":-9007199254740993}')).toBeInstanceOf(
      ClickHouseValueError
    )
  })

  it("rejects Int128 and UInt256 sized values", () => {
    expect(
      failure('{"a":170141183460469231731687303715884105727}').message
    ).toContain('"a"')
    expect(
      failure(
        '{"b":115792089237316195423570985008687907853269984665640564039457584007913129639935}'
      ).message
    ).toContain('"b"')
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
    expect(failure('{"t":{"a":[1,18446744073709551615]}}').message).toContain(
      '"1"'
    )
    expect(failure('{"m":{"k":18446744073709551615}}').message).toContain('"k"')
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
