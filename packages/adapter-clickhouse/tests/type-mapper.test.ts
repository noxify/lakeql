import type { PrimitiveType } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { clickhouseTypeMapper } from "../src/type-mapper"

describe("ClickHouse type mapper", () => {
  it.each([
    ["String", "String"],
    ["FixedString(4)", "String"],
    ["UUID", "String"],
    ["IPv4", "String"],
    ["IPv6", "String"],
    ["Enum8('a' = 1, 'b' = 2)", "String"],
    ["Enum16('x' = 1)", "String"],
    ["Int8", "Integer"],
    ["Int16", "Integer"],
    ["Int32", "Integer"],
    ["Int64", "Integer"],
    ["Int128", "Integer"],
    ["Int256", "Integer"],
    ["UInt8", "Integer"],
    ["UInt16", "Integer"],
    ["UInt32", "Integer"],
    ["UInt64", "Integer"],
    ["UInt128", "Integer"],
    ["UInt256", "Integer"],
    ["Float32", "Float"],
    ["Float64", "Float"],
    ["Decimal(18, 3)", "Float"],
    ["Decimal32(2)", "Float"],
    ["Decimal64(2)", "Float"],
    ["Decimal128(2)", "Float"],
    ["Decimal256(2)", "Float"],
    ["Bool", "Boolean"],
    ["Date", "Date"],
    ["Date32", "Date"],
    ["DateTime", "DateTime"],
    ["DateTime('Europe/Berlin')", "DateTime"],
    ["DateTime64(3, 'UTC')", "DateTime"],
    ["DateTime64(3, 'Europe/Berlin')", "DateTime"],
  ] as [string, PrimitiveType][])("maps %s to %s", (type, expected) => {
    expect(clickhouseTypeMapper.toPrimitiveType(type)).toBe(expected)
  })

  it.each([
    "Nullable(Int32)",
    "LowCardinality(String)",
    "LowCardinality(Nullable(String))",
    "Array(String)",
    "Array(Nullable(Int32))",
    "Array(Tuple(a String, b Int32))",
    "Tuple(String, UInt8)",
    "Tuple(city String, zip Int32)",
    "Map(String, UInt32)",
    "JSON",
    "AggregateFunction(sum, UInt64)",
    "SimpleAggregateFunction(max, Int32)",
    "Nullable(DateTime64(6))",
  ])("keeps the wrapper type %s as String", (type) => {
    expect(clickhouseTypeMapper.toPrimitiveType(type)).toBe("String")
  })

  it("is case-insensitive", () => {
    expect(clickhouseTypeMapper.toPrimitiveType("uint64")).toBe("Integer")
  })
})
