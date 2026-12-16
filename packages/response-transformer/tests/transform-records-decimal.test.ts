import type { EndpointFieldNode } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { createCteResponseNormalizer } from "../src/cte-normalizer"
import { transformRecords } from "../src/transform-records"
import type { TransformSchema } from "../src/transform-records"
/** A decimal schema with the scale. */
const decimal = (scale?: number): TransformSchema => ({
  type: "string",
  format: "decimal",
  ...(scale === undefined ? {} : { precision: 10, scale }),
})
/** A one-field record schema and field map. */
function single(schema: TransformSchema, type: EndpointFieldNode["type"]) {
  return {
    schema: { type: "object", properties: { v: schema } } as TransformSchema,
    fields: [{ name: "v", column: "v", type }] satisfies EndpointFieldNode[],
  }
}
function transform(setup: ReturnType<typeof single>, value: unknown): unknown {
  const [record] = transformRecords({ records: [{ v: value }], ...setup })
  return record?.["v"]
}
const decimalField = single(decimal(2), "Decimal")
describe("transformRecords: Decimal fields", () => {
  it.each([
    ["1.5", "1.50"],
    ["0", "0.00"],
    ["100", "100.00"],
    ["12.50", "12.50"],
    ["-0.1", "-0.10"],
    ["12345678901234567.89", "12345678901234567.89"],
  ])("fills %s up to the scale: %s", (value, expected) => {
    expect(transform(decimalField, value)).toBe(expected)
  })

  it("keeps the text when the scale is unknown", () => {
    expect(transform(single(decimal(), "Decimal"), "1.5")).toBe("1.5")
  })

  it("pads to scale 0 as the integer text", () => {
    expect(transform(single(decimal(0), "Decimal"), "7")).toBe("7")
  })

  it("keeps null and a missing value as null", () => {
    expect(transform(decimalField, null)).toBeNull()
    expect(transform(decimalField, undefined)).toBeNull()
  })

  it("rejects more fraction digits than the scale", () => {
    expect(() => transform(decimalField, "1.505")).toThrow(RangeError)
  })

  it.each([12.5, 12n, "abc", "1e3", "", true, {}])(
    "rejects %s and names the field",
    (value) => {
      expect(() => transform(decimalField, value)).toThrow(
        /field "v" is a Decimal field/u
      )
    }
  )

  it("never puts the value in the message", () => {
    expect(() => transform(decimalField, "1.2345678")).toThrow(
      /^(?!.*1\.2345678)/u
    )
  })
})
describe("transformRecords: decimal text in other fields", () => {
  const floatField = single({ type: "number" }, "Float")
  const integerField = single({ type: "integer" }, "Integer")

  it("makes decimal text in a Float field a number", () => {
    expect(transform(floatField, "12.50")).toBe(12.5)
    expect(transform(floatField, "-3")).toBe(-3)
  })

  it("leaves a number and other text in a Float field", () => {
    expect(transform(floatField, 1.5)).toBe(1.5)
    expect(transform(floatField, "abc")).toBe("abc")
  })

  it("rejects decimal text with a fraction in an Integer field", () => {
    expect(() => transform(integerField, "12.50")).toThrow(
      /Integer field but the value is a decimal text/u
    )
  })

  it("keeps integer text in an Integer field", () => {
    expect(transform(integerField, "12")).toBe("12")
    expect(transform(integerField, 12)).toBe(12)
  })
})
describe("transformRecords: Decimal arrays and maps", () => {
  it("fills up the items of an array", () => {
    const setup = {
      schema: {
        type: "object",
        properties: { v: { type: "array", items: decimal(2) } },
      } as TransformSchema,
      fields: [
        { name: "v", column: "v", type: "Array" },
      ] satisfies EndpointFieldNode[],
    }
    expect(transform(setup, ["1.5", "0", null])).toStrictEqual([
      "1.50",
      "0.00",
      null,
    ])
    expect(() => transform(setup, [1.5])).toThrow(TypeError)
  })

  const mapSchema: TransformSchema = {
    type: "object",
    properties: {
      prices: {
        type: "array",
        items: {
          type: "object",
          properties: { key: decimal(1), value: decimal(2) },
        },
      },
    },
  }
  const entriesNode: EndpointFieldNode = {
    name: "prices",
    column: "prices",
    type: "Array",
    map: "entries",
    children: [
      { name: "key", column: "key", type: "Decimal", precision: 5, scale: 1 },
      {
        name: "value",
        column: "value",
        type: "Decimal",
        precision: 10,
        scale: 2,
      },
    ],
  }

  it("fills up the values of an entries map and keeps an object key as text", () => {
    const [record] = transformRecords({
      records: [{ prices: { "1.5": "2.5", "4.5": "0" } }],
      schema: mapSchema,
      fields: [entriesNode],
    })
    expect(record).toStrictEqual({
      prices: [
        { key: "1.5", value: "2.50" },
        { key: "4.5", value: "0.00" },
      ],
    })
  })

  it("fills up the keys of an entries list", () => {
    const [record] = transformRecords({
      records: [{ prices: [{ key: "1", value: "2" }] }],
      schema: mapSchema,
      fields: [entriesNode],
    })
    expect(record).toStrictEqual({ prices: [{ key: "1.0", value: "2.00" }] })
  })

  it("passes the object form through without padding", () => {
    const [record] = transformRecords({
      records: [{ prices: { a: "1.5" } }],
      schema: { type: "object", properties: { prices: { type: "object" } } },
      fields: [
        { name: "prices", column: "prices", type: "Array", map: "object" },
      ],
    })
    expect(record).toStrictEqual({ prices: { a: "1.5" } })
  })
})
describe("createCteResponseNormalizer: text alias", () => {
  const normalizer = createCteResponseNormalizer({
    adapterName: "test",
    isPresentSentinel: (value) => value === true,
    acceptedSentinelDescription: "true",
    isPlainObject: (value) => typeof value === "object" && value !== null,
    textAliasPrefix: "__lakeql_d_",
  })
  const normalize = (row: Record<string, unknown>) =>
    normalizer.normalize<Record<string, unknown>>({
      response: [
        { __lakeql_total_records: 1, __lakeql_record_present: true, ...row },
      ],
      selectFields: [],
      fields: [],
      schema: {},
    } as never).data[0]

  it("renames the alias back and lets the text replace the raw column", () => {
    expect(normalize({ id: 1, __lakeql_d_price: "12.50" })).toStrictEqual({
      id: 1,
      price: "12.50",
    })
    expect(
      normalize({ price: 12.5, __lakeql_d_price: "12.50", id: 1 })
    ).toStrictEqual({ id: 1, price: "12.50" })
  })

  it("lets a sort on a field that is not selected reach the transformer as text", () => {
    const row = normalize({ id: 1, price: 12.5, __lakeql_d_price: "12.5" })
    const [record] = transformRecords({
      records: [row as Record<string, unknown>],
      schema: {
        type: "object",
        properties: { id: { type: "integer" }, price: decimal(2) },
      },
      fields: [
        { name: "id", column: "id", type: "Integer" },
        { name: "price", column: "price", type: "Decimal" },
      ],
    })
    expect(record).toStrictEqual({ id: 1, price: "12.50" })
  })

  it("leaves keys alone without a prefix", () => {
    const plain = createCteResponseNormalizer({
      adapterName: "test",
      isPresentSentinel: (value) => value === true,
      acceptedSentinelDescription: "true",
      isPlainObject: (value) => typeof value === "object" && value !== null,
    })
    const { data } = plain.normalize<Record<string, unknown>>({
      response: [
        {
          __lakeql_total_records: 1,
          __lakeql_record_present: true,
          __lakeql_d_price: "1",
        },
      ],
      selectFields: [],
      fields: [],
      schema: {},
    } as never)
    expect(data[0]).toStrictEqual({ __lakeql_d_price: "1" })
  })
})
