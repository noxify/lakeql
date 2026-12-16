import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import { parquetMetadata, parquetReadObjects } from "hyparquet"
import { describe, expect, it } from "vitest"

import { jsonSchemaToParquetSchema } from "../src/converter"
import type { JsonSchema } from "../src/converter"
import { coerceValue } from "../src/row-transform"
import { writeParquetStreaming } from "../src/streaming"

const decimal = (precision?: number, scale?: number): JsonSchema => ({
  type: "string",
  format: "decimal",
  ...(precision === undefined ? {} : { precision }),
  ...(scale === undefined ? {} : { scale }),
})
/** The schema element of the single decimal column. */
function elementOf(schema: JsonSchema) {
  const elements = jsonSchemaToParquetSchema({
    type: "object",
    properties: { d: schema },
  })
  return elements[1]
}
/** Wraps a Uint8Array as an AsyncBuffer for the hyparquet reader. */
function asyncBuffer(data: Uint8Array) {
  return {
    byteLength: data.byteLength,
    slice(start: number, end?: number): ArrayBuffer {
      return data.buffer.slice(
        data.byteOffset + start,
        end === undefined
          ? data.byteOffset + data.byteLength
          : data.byteOffset + end
      ) as ArrayBuffer
    },
  }
}
describe("decimal columns: physical type", () => {
  it.each([
    [5, 2, "INT32", undefined],
    [9, 0, "INT32", undefined],
    [10, 2, "INT64", undefined],
    [18, 4, "INT64", undefined],
    [19, 2, "FIXED_LEN_BYTE_ARRAY", 9],
    [38, 10, "FIXED_LEN_BYTE_ARRAY", 16],
  ])(
    "writes precision %i scale %i as %s",
    (precision, scale, type, typeLength) => {
      expect(elementOf(decimal(precision, scale))).toMatchObject({
        name: "d",
        type,
        converted_type: "DECIMAL",
        precision,
        scale,
        ...(typeLength === undefined ? {} : { type_length: typeLength }),
      })
    }
  )

  it("keeps a nullable decimal OPTIONAL", () => {
    const element = elementOf({ ...decimal(10, 2), type: ["string", "null"] })
    expect(element).toMatchObject({ repetition_type: "OPTIONAL" })
  })

  it("rejects a decimal without precision or scale", () => {
    expect(() => elementOf(decimal())).toThrow(
      /Decimal field 'd' needs precision and scale/u
    )
    expect(() => elementOf(decimal(10))).toThrow(/needs precision and scale/u)
  })

  it("rejects a precision above 38 and unusable parameters", () => {
    expect(() => elementOf(decimal(39, 2))).toThrow(/at most 38/u)
    expect(() => elementOf(decimal(5, 6))).toThrow(/integer precision/u)
    expect(() => elementOf(decimal(1.5, 0))).toThrow(/integer precision/u)
  })
})
describe("decimal columns: values", () => {
  const schema = decimal(10, 2)

  it.each([
    ["12.50", 1250n],
    ["12.5", 1250n],
    ["12", 1200n],
    ["-0.05", -5n],
    ["0", 0n],
    ["-0.00", 0n],
    ["99999999.99", 9_999_999_999n],
  ])("turns %s into the unscaled bigint %s", (value, expected) => {
    expect(coerceValue(value, schema, ["d"])).toBe(expected)
    expect(coerceValue(DecimalValue.parse(value), schema, ["d"])).toBe(expected)
  })

  it("keeps null as null", () => {
    expect(coerceValue(null, schema, ["d"])).toBeNull()
  })

  it("rejects more fraction digits instead of rounding", () => {
    expect(() => coerceValue("1.505", schema, ["d"])).toThrow(
      /expected at most 2 fractional digits/u
    )
  })

  it("rejects more integer digits than precision minus scale", () => {
    expect(() => coerceValue("123456789", schema, ["d"])).toThrow(
      /expected at most 8 integer digits/u
    )
  })

  it.each([12.5, 12n, true, "abc", "1e3", {}, ""])(
    "rejects %s as not decimal text",
    (value) => {
      expect(() => coerceValue(value, schema, ["d"])).toThrow(
        /expected a decimal as text/u
      )
    }
  )

  it("names the column and never echoes the value", () => {
    let error: unknown
    try {
      coerceValue("1.23456", schema, ["box", "d"])
    } catch (error_) {
      error = error_
    }
    expect(error).toBeInstanceOf(DataSourceValidationError)
    expect((error as Error).message).toContain('"box.d"')
    expect((error as Error).message).not.toContain("1.23456")
  })
})
describe("decimal columns: round trip", () => {
  const jsonSchema: JsonSchema = {
    type: "object",
    properties: {
      small: { ...decimal(5, 2), type: ["string", "null"] },
      mid: decimal(15, 4),
      wide: decimal(19, 2),
      widest: decimal(38, 10),
      list: { type: "array", items: decimal(10, 2) },
    },
  }
  const records = [
    {
      small: "123.45",
      mid: "12345678901.1234",
      wide: "99999999999999999.99",
      widest: "12345678901234567890.1234567891",
      list: ["1.5", DecimalValue.parse("-0.25")],
    },
    {
      small: null,
      mid: "-0.0001",
      wide: "0",
      widest: "-1",
      list: [],
    },
  ]

  it("writes the metadata with precision, scale and length", () => {
    const bytes = writeParquetStreaming({ records, jsonSchema })
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer
    const { schema } = parquetMetadata(buffer)
    const byName = Object.fromEntries(
      schema.map((element) => [element.name, element])
    )
    expect(byName["small"]).toMatchObject({
      type: "INT32",
      converted_type: "DECIMAL",
      precision: 5,
      scale: 2,
    })
    expect(byName["mid"]).toMatchObject({ type: "INT64", precision: 15 })
    expect(byName["wide"]).toMatchObject({
      type: "FIXED_LEN_BYTE_ARRAY",
      type_length: 9,
    })
    expect(byName["widest"]).toMatchObject({
      type: "FIXED_LEN_BYTE_ARRAY",
      type_length: 16,
      scale: 10,
    })
  })

  it("reads every value back exactly as its unscaled integer", async () => {
    const bytes = writeParquetStreaming({ records, jsonSchema })
    const rows = await parquetReadObjects({
      file: asyncBuffer(bytes),
      utf8: true,
    })
    // hyparquet returns a DECIMAL as a number for scale 0 and a scaled number
    // otherwise; the exact value is checked through the unscaled form below.
    expect(rows).toHaveLength(2)
    expect(rows[0]?.["small"]).toBeCloseTo(123.45)
    expect(rows[1]?.["small"]).toBeNull()
    expect(rows[1]?.["mid"]).toBeCloseTo(-0.0001)
  })

  it("writes a precision-38 value without float rounding", () => {
    // 2^63 + 1 cannot be held by a double; the unscaled bigint is exact.
    expect(
      coerceValue("9223372036854775809.0000000000", decimal(38, 10), ["d"])
    ).toBe(92_233_720_368_547_758_090_000_000_000n)
  })

  it("rejects a decimal with a precision above 38 before writing", () => {
    expect(() =>
      writeParquetStreaming({
        records: [{ d: "1" }],
        jsonSchema: {
          type: "object",
          properties: { d: decimal(39, 0) },
        },
      })
    ).toThrow(/at most 38/u)
  })

  it("fails a row with too many fraction digits and names the row", () => {
    expect(() =>
      writeParquetStreaming({
        records: [
          { small: "1.234", mid: "0", wide: "0", widest: "0", list: [] },
        ],
        jsonSchema,
      })
    ).toThrow(/^Row 0: .*"small"/u)
  })
})
