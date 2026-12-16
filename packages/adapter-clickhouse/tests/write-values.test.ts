// oxlint-disable vitest/max-expects, vitest/no-conditional-expect, eslint/no-bitwise, vitest/prefer-to-be-truthy
import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import { assert, bigInt, integer, property } from "fast-check"
import { describe, expect, it } from "vitest"

import { parseWriteType } from "../src/column-type"
import { toInsertRows } from "../src/row-values"

const MARKER = "marker-value-7731"

/** Converts one value for a column of the given ClickHouse type. */
function convertOne(type: string, value: unknown): unknown {
  const [row] = toInsertRows(
    [{ v: value }],
    [{ name: "v", type: parseWriteType(type) }]
  )
  return (row as Record<string, unknown>).v
}

function failure(type: string, value: unknown): DataSourceValidationError {
  try {
    convertOne(type, value)
  } catch (error) {
    expect(error).toBeInstanceOf(DataSourceValidationError)
    return error as DataSourceValidationError
  }
  throw new Error(`expected ${type} to reject the value`)
}

describe("integer columns", () => {
  it.each([
    ["Int8", -128, 127],
    ["UInt8", 0, 255],
    ["Int16", -32_768, 32_767],
    ["UInt16", 0, 65_535],
    ["Int32", -2_147_483_648, 2_147_483_647],
    ["UInt32", 0, 4_294_967_295],
  ] as const)("checks the range of %s", (type, min, max) => {
    expect(convertOne(type, min)).toBe(min)
    expect(convertOne(type, max)).toBe(max)
    expect(() => convertOne(type, min - 1)).toThrow(DataSourceValidationError)
    expect(() => convertOne(type, max + 1)).toThrow(DataSourceValidationError)
  })

  it("checks decimal strings against the range too", () => {
    expect(convertOne("UInt8", "255")).toBe(255)
    expect(() => convertOne("UInt8", "256")).toThrow("out of range")
    expect(() => convertOne("Int32", "3000000000")).toThrow("out of range")
    expect(() => convertOne("UInt32", "-1")).toThrow("out of range")
  })

  it("sends 64-bit values as decimal strings and checks their range", () => {
    expect(convertOne("Int64", 5)).toBe("5")
    expect(convertOne("Int64", 9_223_372_036_854_775_807n)).toBe(
      "9223372036854775807"
    )
    expect(convertOne("Int64", "-9223372036854775808")).toBe(
      "-9223372036854775808"
    )
    expect(convertOne("UInt64", "18446744073709551615")).toBe(
      "18446744073709551615"
    )
    expect(() => convertOne("Int64", "9223372036854775808")).toThrow(
      "out of range"
    )
    expect(() => convertOne("UInt64", "18446744073709551616")).toThrow(
      "out of range"
    )
    expect(() => convertOne("UInt64", -1)).toThrow("out of range")
  })

  it("rejects a 64-bit number that has lost precision", () => {
    expect(() => convertOne("Int64", 2 ** 53)).toThrow("lost precision")
    expect(() => convertOne("UInt64", 18_446_744_073_709_552_000)).toThrow(
      "lost precision"
    )
  })

  it("checks the 128 and 256 bit ranges", () => {
    expect(convertOne("Int128", (1n << 127n) - 1n)).toBe(
      ((1n << 127n) - 1n).toString()
    )
    expect(() => convertOne("Int128", 1n << 127n)).toThrow("out of range")
    expect(() => convertOne("UInt256", 1n << 256n)).toThrow("out of range")
  })

  it.each([
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "1.5",
    "",
    "1e3",
    "abc",
    true,
    {},
  ])("rejects the non-integer %j", (value) => {
    expect(() => convertOne("Int32", value)).toThrow(DataSourceValidationError)
  })

  it("normalises negative zero", () => {
    expect(convertOne("Int32", -0)).toBe(0)
  })

  it("is exact for every value of a 64-bit type: nothing is changed silently", () => {
    assert(
      property(bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n }), (value) => {
        expect(convertOne("Int64", value)).toBe(value.toString())
        expect(convertOne("Int64", value.toString())).toBe(value.toString())
      })
    )
  })

  it("accepts a value or rejects it, never alters it, for Int16", () => {
    assert(
      property(integer({ min: -100_000, max: 100_000 }), (value) => {
        const inRange = value >= -32_768 && value <= 32_767
        if (inRange) {
          expect(convertOne("Int16", value)).toBe(value)
        } else {
          expect(() => convertOne("Int16", value)).toThrow(
            DataSourceValidationError
          )
        }
      })
    )
  })
})

describe("float columns", () => {
  it("accepts finite numbers", () => {
    expect(convertOne("Float64", 1.25)).toBe(1.25)
    expect(convertOne("Float32", -3.5)).toBe(-3.5)
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, "nan", "inf", "1.5"])(
    "rejects %j",
    (value) => {
      expect(() => convertOne("Float64", value)).toThrow(
        DataSourceValidationError
      )
    }
  )

  it("rejects a bigint", () => {
    expect(() => convertOne("Float64", 1n)).toThrow(DataSourceValidationError)
  })

  it("rejects a Float32 overflow", () => {
    expect(() => convertOne("Float32", 1e39)).toThrow("out of range")
  })
})

describe("decimal columns", () => {
  it("accepts strings, numbers and bigints that fit", () => {
    expect(convertOne("Decimal(10, 2)", "12345678.90")).toBe("12345678.90")
    expect(convertOne("Decimal(10, 2)", 1.5)).toBe("1.5")
    expect(convertOne("Decimal(10, 2)", 7n)).toBe("7")
    expect(convertOne("Decimal(10, 2)", DecimalValue.parse("1.50"))).toBe(
      "1.50"
    )
  })

  it("rejects too many digits, too many fractional digits and bad text", () => {
    expect(() => convertOne("Decimal(10, 2)", "123456789.00")).toThrow(
      "out of range"
    )
    expect(() =>
      convertOne("Decimal(10, 2)", DecimalValue.parse("1.234"))
    ).toThrow(/more fractional digits/u)
    expect(() => convertOne("Decimal(10, 2)", "1.234")).toThrow(
      "fractional digits"
    )
    expect(() => convertOne("Decimal(10, 2)", "1e3")).toThrow(
      DataSourceValidationError
    )
    expect(() => convertOne("Decimal(10, 2)", 1e-7)).toThrow(
      DataSourceValidationError
    )
    expect(() => convertOne("Decimal(10, 2)", Number.NaN)).toThrow(
      DataSourceValidationError
    )
  })
})

describe("string and boolean columns", () => {
  it("accepts strings, including control characters, and nothing else", () => {
    expect(convertOne("String", "a\nb\u0000c")).toBe("a\nb\u0000c")
    expect(() => convertOne("String", 5)).toThrow(DataSourceValidationError)
    expect(() => convertOne("String", new Date())).toThrow(
      DataSourceValidationError
    )
  })

  it("limits a FixedString to its byte length", () => {
    expect(convertOne("FixedString(3)", "abc")).toBe("abc")
    expect(() => convertOne("FixedString(3)", "äbc")).toThrow("longer")
  })

  it("accepts only booleans for Bool", () => {
    expect(convertOne("Bool", true)).toBe(true)
    expect(() => convertOne("Bool", 1)).toThrow(DataSourceValidationError)
    expect(() => convertOne("Bool", "true")).toThrow(DataSourceValidationError)
  })
})

describe("date columns", () => {
  it("accepts an ISO date string and a Date at midnight UTC", () => {
    expect(convertOne("Date", "2026-07-01")).toBe("2026-07-01")
    expect(convertOne("Date", new Date("2026-07-01T00:00:00.000Z"))).toBe(
      "2026-07-01"
    )
  })

  it.each([
    ["Date", "1969-12-31"],
    ["Date", "2149-06-07"],
    ["Date32", "1899-12-31"],
    ["Date32", "2300-01-01"],
    ["Date", "2026-02-30"],
    ["Date", "2026-07-01T10:00:00Z"],
    ["Date", "01.07.2026"],
    ["Date", 20_260_701],
    ["Date", new Date("2026-07-01T10:00:00.000Z")],
    ["Date", new Date(Number.NaN)],
  ])("rejects %s value %j", (type, value) => {
    expect(() => convertOne(type, value)).toThrow(DataSourceValidationError)
  })

  it("accepts the edges of the ranges", () => {
    expect(convertOne("Date", "1970-01-01")).toBe("1970-01-01")
    expect(convertOne("Date", "2149-06-06")).toBe("2149-06-06")
    expect(convertOne("Date32", "1900-01-01")).toBe("1900-01-01")
    expect(convertOne("Date32", "2299-12-31")).toBe("2299-12-31")
  })
})

describe("date time columns", () => {
  it("sends a canonical UTC string for a Date", () => {
    expect(
      convertOne("DateTime64(3, 'UTC')", new Date("2026-07-01T10:20:30.456Z"))
    ).toBe("2026-07-01T10:20:30.456Z")
  })

  it("converts offsets to UTC and keeps fractions up to the precision", () => {
    expect(convertOne("DateTime64(3)", "2026-07-01T12:00:00+02:00")).toBe(
      "2026-07-01T10:00:00Z"
    )
    expect(convertOne("DateTime64(9)", "2026-07-01 10:00:00.123456789Z")).toBe(
      "2026-07-01T10:00:00.123456789Z"
    )
    expect(convertOne("DateTime", "2026-07-01T10:00:00.000Z")).toBe(
      "2026-07-01T10:00:00Z"
    )
  })

  it("rejects a fraction the precision cannot hold", () => {
    expect(() =>
      convertOne("DateTime64(3)", "2026-07-01T10:00:00.1234Z")
    ).toThrow("fractional second digits")
    expect(() => convertOne("DateTime", "2026-07-01T10:00:00.5Z")).toThrow(
      "fractional second digits"
    )
  })

  it.each([
    ["DateTime64(3)", 1_751_364_000_000],
    ["DateTime64(3)", 1_751_364_000],
    ["DateTime64(3)", "2026-07-01T10:00:00"],
    ["DateTime64(3)", "2026-07-01"],
    ["DateTime64(3)", "not a date"],
    ["DateTime64(3)", "2026-13-01T10:00:00Z"],
    ["DateTime64(3)", "2026-02-30T10:00:00Z"],
    ["DateTime64(3)", "2026-07-01T24:00:00Z"],
    ["DateTime64(3)", "2026-07-01T10:00:60Z"],
    ["DateTime64(3)", "2026-07-01T10:00:00+25:00"],
    ["DateTime64(3)", "1899-12-31T23:59:59Z"],
    ["DateTime64(3)", "2300-01-01T00:00:00Z"],
    ["DateTime64(3)", "0050-01-01T00:00:00Z"],
    ["DateTime", "1969-12-31T23:59:59Z"],
    ["DateTime", "2106-02-07T06:28:16Z"],
    ["DateTime64(3)", new Date(Number.NaN)],
  ])("rejects %s value %j", (type, value) => {
    expect(() => convertOne(type, value)).toThrow(DataSourceValidationError)
  })

  it("accepts the edges of the ranges", () => {
    expect(convertOne("DateTime", "1970-01-01T00:00:00Z")).toBe(
      "1970-01-01T00:00:00Z"
    )
    expect(convertOne("DateTime", "2106-02-07T06:28:15Z")).toBe(
      "2106-02-07T06:28:15Z"
    )
    expect(convertOne("DateTime64(3)", "1900-01-01T00:00:00Z")).toBe(
      "1900-01-01T00:00:00Z"
    )
    expect(convertOne("DateTime64(3)", "2299-12-31T23:59:59.999Z")).toBe(
      "2299-12-31T23:59:59.999Z"
    )
  })
})

describe("Nullable and missing values", () => {
  it("turns null and a missing value into null for a Nullable column", () => {
    const columns = [
      { name: "a", type: parseWriteType("Nullable(Int32)") },
      { name: "b", type: parseWriteType("Nullable(String)") },
    ]
    expect(toInsertRows([{ a: null }], columns)).toStrictEqual([
      { a: null, b: null },
    ])
  })

  it("rejects null and a missing value for a column that is not Nullable", () => {
    expect(failure("Int32", null).message).toContain("not Nullable")
    expect(() =>
      toInsertRows([{}], [{ name: "a", type: parseWriteType("Int32") }])
    ).toThrow("not Nullable")
  })

  it("names the row and the column, never the value", () => {
    const error = failure("Int8", 1000)
    expect(error.message).toContain("Row 1")
    expect(error.message).toContain('"v"')
    expect(error.field).toBe("v")
    expect(error.message).not.toContain("1000")
    const text = failure("Int8", `${MARKER}`)
    expect(text.message).not.toContain(MARKER)
    expect(error.value).toBeUndefined()
  })

  it("numbers rows from one", () => {
    expect(() =>
      toInsertRows(
        [{ v: 1 }, { v: 2 }, { v: "x" }],
        [{ name: "v", type: parseWriteType("Int32") }]
      )
    ).toThrow("Row 3")
  })
})

describe("records", () => {
  const columns = [
    { name: "a", type: parseWriteType("Int32") },
    { name: "b", type: parseWriteType("Nullable(String)") },
  ]

  it("rejects a field that is not a column", () => {
    expect(() => toInsertRows([{ a: 1, extra: 1 }], columns)).toThrow(
      "not columns: extra"
    )
  })

  it("rejects a record that is not an object", () => {
    expect(() => toInsertRows([5 as never], columns)).toThrow(
      "must be an object"
    )
    expect(() => toInsertRows([[] as never], columns)).toThrow(
      "must be an object"
    )
  })

  it("ignores inherited properties", () => {
    const [row] = toInsertRows(
      [{}],
      [{ name: "constructor", type: parseWriteType("Nullable(String)") }]
    )
    expect(row).toStrictEqual({ constructor: null })
  })

  it("keeps a __proto__ column as an own property", () => {
    const record = Object.fromEntries([["__proto__", 3]]) as Record<
      string,
      unknown
    >
    const [row] = toInsertRows(
      [record],
      [{ name: "__proto__", type: parseWriteType("Int32") }]
    )
    expect(Object.keys(row as object)).toStrictEqual(["__proto__"])
    expect(JSON.stringify(row)).toBe('{"__proto__":3}')
  })
})

describe("array columns", () => {
  it("checks every element and names its index", () => {
    expect(convertOne("Array(Nullable(Int32))", [1, null, 3])).toStrictEqual([
      1,
      null,
      3,
    ])
    expect(() => convertOne("Array(Int32)", [1, 2.5])).toThrow("v[1]")
    expect(() => convertOne("Array(Int32)", "1,2")).toThrow("must be an array")
    expect(() => convertOne("Array(Int32)", null)).toThrow("not Nullable")
  })
})

describe("tuple columns", () => {
  const type = "Tuple(city String, zip Nullable(Int32))"

  it("sends the fields in the order of the type", () => {
    expect(convertOne(type, { zip: 5, city: "x" })).toStrictEqual({
      city: "x",
      zip: 5,
    })
    expect(JSON.stringify(convertOne(type, { zip: 5, city: "x" }))).toBe(
      '{"city":"x","zip":5}'
    )
  })

  it("rejects a missing field, an extra field and a non-object", () => {
    expect(() => convertOne(type, { city: "x" })).toThrow("missing")
    expect(() => convertOne(type, { city: "x", zip: 1, more: 1 })).toThrow(
      "more"
    )
    expect(() => convertOne(type, ["x", 1])).toThrow("must be an object")
    expect(() => convertOne(type, null)).toThrow("not Nullable")
  })

  it("checks the fields against their types", () => {
    expect(() => convertOne(type, { city: "x", zip: "1.5" })).toThrow("v.zip")
  })

  it("accepts an unnamed tuple as a list of exactly its length", () => {
    expect(convertOne("Tuple(String, Int32)", ["a", 1])).toStrictEqual(["a", 1])
    expect(() => convertOne("Tuple(String, Int32)", ["a"])).toThrow("exactly 2")
  })

  it("converts a list of tuples", () => {
    expect(
      convertOne("Array(Tuple(a String, b Int32))", [{ a: "x", b: 1 }])
    ).toStrictEqual([{ a: "x", b: 1 }])
  })
})

describe("map columns", () => {
  it("accepts the object form", () => {
    expect(convertOne("Map(String, Int32)", { a: 1, b: 2 })).toStrictEqual({
      a: 1,
      b: 2,
    })
  })

  it("accepts the entries form and sends an object", () => {
    expect(
      convertOne("Map(String, Int32)", [
        { key: "a", value: 1 },
        { key: "b", value: 2 },
      ])
    ).toStrictEqual({ a: 1, b: 2 })
  })

  it("converts integer keys to the text the server reads", () => {
    expect(
      convertOne("Map(Int32, String)", [{ key: 7, value: "x" }])
    ).toStrictEqual({ 7: "x" })
    expect(convertOne("Map(Int32, String)", { 7: "x" })).toStrictEqual({
      7: "x",
    })
    expect(() => convertOne("Map(UInt8, String)", { 300: "x" })).toThrow(
      "out of range"
    )
  })

  it("checks the values", () => {
    expect(() => convertOne("Map(String, Int8)", { a: 1000 })).toThrow(
      "out of range"
    )
    expect(
      convertOne("Map(String, Nullable(Int8))", { a: null })
    ).toStrictEqual({ a: null })
    expect(convertOne("Map(String, Array(Int8))", { a: [1] })).toStrictEqual({
      a: [1],
    })
  })

  it("rejects a duplicate key, a malformed entry and a wrong shape", () => {
    expect(() =>
      convertOne("Map(String, Int32)", [
        { key: "a", value: 1 },
        { key: "a", value: 2 },
      ])
    ).toThrow("occurs twice")
    expect(() =>
      convertOne("Map(String, Int32)", [{ key: "a", val: 1 }])
    ).toThrow("exactly the fields")
    expect(() =>
      convertOne("Map(String, Int32)", [{ key: "a", value: 1, extra: 2 }])
    ).toThrow("exactly the fields")
    expect(() => convertOne("Map(String, Int32)", "a")).toThrow(
      "object or a list"
    )
    expect(() =>
      convertOne("Map(String, Int32)", [{ key: null, value: 1 }])
    ).toThrow("not Nullable")
  })

  it("does not put a key into an error message", () => {
    try {
      convertOne("Map(String, Int8)", [{ key: MARKER, value: 1000 }])
    } catch (error) {
      expect((error as Error).message).not.toContain(MARKER)
    }
  })

  it("keeps a __proto__ key as a key", () => {
    const [row] = toInsertRows(
      [{ m: [{ key: "__proto__", value: 1 }] }],
      [{ name: "m", type: parseWriteType("Map(String, Int32)") }]
    )
    expect(JSON.stringify(row)).toBe('{"m":{"__proto__":1}}')
  })
})

describe("unsupported types", () => {
  it("rejects a value for a type that cannot be written", () => {
    expect(() => convertOne("JSON", { a: 1 })).toThrow("cannot be written")
    expect(() => convertOne("Nullable(Point)", [1, 2])).toThrow(
      "cannot be written"
    )
  })

  it("does not reject a column that is not written", () => {
    expect(
      toInsertRows([{ a: 1 }], [{ name: "a", type: parseWriteType("Int32") }])
    ).toStrictEqual([{ a: 1 }])
  })
})
