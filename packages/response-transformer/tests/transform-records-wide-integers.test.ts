import type { EndpointFieldNode } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { transformRecords } from "../src/transform-records"
import type { TransformSchema } from "../src/transform-records"

const BIG = 9_223_372_036_854_775_807n

/** A one-field record schema and field map. */
function single(
  schema: TransformSchema,
  type: EndpointFieldNode["type"]
): { schema: TransformSchema; fields: EndpointFieldNode[] } {
  return {
    schema: { type: "object", properties: { v: schema } },
    fields: [{ name: "v", column: "v", type }],
  }
}

function transform(setup: ReturnType<typeof single>, value: unknown): unknown {
  const [record] = transformRecords({ records: [{ v: value }], ...setup })
  return record?.["v"]
}

const bigintField = single({ type: "integer", format: "bigint" }, "BigInt")
const uintField = single(
  { type: "integer", format: "uint", minimum: 0 } as TransformSchema,
  "UnsignedInteger"
)
const integerField = single({ type: "integer" }, "Integer")
const floatField = single({ type: "number" }, "Float")

describe("transformRecords: BigInt fields", () => {
  it.each([
    ["a bigint above 2^53", BIG, "9223372036854775807"],
    ["a bigint of 2^64-1", 2n ** 64n - 1n, "18446744073709551615"],
    ["a bigint above 2^255", 2n ** 255n, String(2n ** 255n)],
    ["a safe number at 2^31", 2 ** 31, "2147483648"],
    ["a negative bigint", -(2n ** 63n), "-9223372036854775808"],
    [
      "a digit string, as Fabric hands it over",
      "9007199254740993",
      "9007199254740993",
    ],
    ["zero", 0, "0"],
  ])("makes %s a string", (_name, value, expected) => {
    expect(transform(bigintField, value)).toBe(expected)
  })

  it("keeps null and a missing value as null", () => {
    expect(transform(bigintField, null)).toBeNull()
    expect(transform(bigintField, undefined)).toBeNull()
  })

  it.each(["abc", "1.5", "", "12abc", "1e3", true, 1.5, 2 ** 60, {}])(
    "rejects %s and names the field",
    (value) => {
      expect(() => transform(bigintField, value)).toThrow(
        /field "v" is a BigInt field/u
      )
    }
  )

  it("converts every element of a list", () => {
    const [record] = transformRecords({
      records: [{ ids: [2n ** 60n, 5, null] }],
      schema: {
        type: "object",
        properties: {
          ids: { type: "array", items: { type: "integer", format: "bigint" } },
        },
      },
      fields: [{ name: "ids", column: "ids", type: "Array" }],
    })

    expect(record).toStrictEqual({
      ids: ["1152921504606846976", "5", null],
    })
  })
})

describe("transformRecords: UnsignedInteger fields", () => {
  it.each([
    [0, 0],
    [4_294_967_295, 4_294_967_295],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    [4_294_967_295n, 4_294_967_295],
  ])("returns %s as the number %s", (value, expected) => {
    expect(transform(uintField, value)).toBe(expected)
  })

  it.each([-1, 2 ** 53, 1.5, 2n ** 53n, -1n, "5", true])(
    "rejects %s and names the field",
    (value) => {
      expect(() => transform(uintField, value)).toThrow(
        /field "v" is an UnsignedInteger field/u
      )
    }
  )
})

describe("transformRecords: Integer and Float fields", () => {
  it("passes a safe integer through", () => {
    expect(transform(integerField, 2_147_483_647)).toBe(2_147_483_647)
    expect(transform(integerField, Number.MAX_SAFE_INTEGER)).toBe(
      Number.MAX_SAFE_INTEGER
    )
  })

  it.each([2n ** 53n, 2 ** 53 + 2, 1n])(
    "rejects the unsafe value %s with a hint to pull or use BigInt",
    (value) => {
      const act = () => transform(integerField, value)

      // Any bigint is outside what the reader hands over for a safe value.
      expect(act).toThrow(/Field "v" is an Integer field/u)
      expect(act).toThrow(/lakeql pull/u)
      expect(act).toThrow(/"BigInt"/u)
    }
  )

  it("rounds a bigint in a Float field", () => {
    expect(transform(floatField, 9_007_199_254_740_993n)).toBe(
      9_007_199_254_740_992
    )
    expect(transform(floatField, 1.5)).toBe(1.5)
  })

  it("rounds an integer-looking Float value above 2^53 (Trino double without a point)", () => {
    expect(transform(floatField, 2 ** 53 + 1)).toBe(9_007_199_254_740_992)
  })

  it("names the field of a list element", () => {
    expect(() =>
      transformRecords({
        records: [{ ids: [1, 2n ** 60n] }],
        schema: {
          type: "object",
          properties: {
            ids: { type: "array", items: { type: "integer" } },
          },
        },
        fields: [{ name: "ids", column: "ids", type: "Array" }],
      })
    ).toThrow(/Field "ids"/u)
  })
})

const entriesSchema = (value: TransformSchema): TransformSchema => ({
  type: "object",
  properties: {
    m: {
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, value },
      },
    },
  },
})
const mapNode = (
  keyType: EndpointFieldNode["type"],
  valueType: EndpointFieldNode["type"]
): EndpointFieldNode[] => [
  {
    name: "m",
    column: "m",
    type: "Array",
    map: "entries",
    children: [
      { name: "key", column: "key", type: keyType },
      { name: "value", column: "value", type: valueType },
    ],
  },
]

describe("transformRecords: maps with wide integers", () => {
  it("converts BigInt values and keeps a BigInt key an exact string", () => {
    const [record] = transformRecords({
      records: [{ m: { "9007199254740993": 18_446_744_073_709_551_615n } }],
      schema: entriesSchema({ type: "integer", format: "bigint" }),
      fields: mapNode("BigInt", "BigInt"),
    })

    expect(record).toStrictEqual({
      m: [{ key: "9007199254740993", value: "18446744073709551615" }],
    })
  })

  it("converts bigint keys of an entries list", () => {
    const [record] = transformRecords({
      records: [{ m: [{ key: 2n ** 60n, value: 1 }] }],
      schema: entriesSchema({ type: "integer" }),
      fields: mapNode("BigInt", "Integer"),
    })

    expect(record).toStrictEqual({
      m: [{ key: "1152921504606846976", value: 1 }],
    })
  })

  it("reads an UnsignedInteger object key as a number", () => {
    const [record] = transformRecords({
      records: [{ m: { "4294967295": 1 } }],
      schema: entriesSchema({ type: "integer" }),
      fields: mapNode("UnsignedInteger", "Integer"),
    })

    expect(record).toStrictEqual({ m: [{ key: 4_294_967_295, value: 1 }] })
  })

  it("rejects an UnsignedInteger object key beyond 2^53-1", () => {
    expect(() =>
      transformRecords({
        records: [{ m: { "9007199254740993": 1 } }],
        schema: entriesSchema({ type: "integer" }),
        fields: mapNode("UnsignedInteger", "Integer"),
      })
    ).toThrow(/UnsignedInteger/u)
  })

  it("makes bigint values of the object form strings so JSON.stringify works", () => {
    const [record] = transformRecords({
      records: [
        {
          m: { a: 2n ** 63n, b: [1n, { c: 3n }], d: 5, e: "x" },
        },
      ],
      schema: {
        type: "object",
        properties: { m: { type: "array", items: { type: "object" } } },
      },
      fields: [{ name: "m", column: "m", type: "Array", map: "object" }],
    })

    expect(record).toStrictEqual({
      m: { a: "9223372036854775808", b: ["1", { c: "3" }], d: 5, e: "x" },
    })
    expect(() => JSON.stringify(record)).not.toThrow()
  })

  it("keeps a key beyond 2^53 of the object form exact", () => {
    const [record] = transformRecords({
      records: [{ m: { "18446744073709551615": 1n } }],
      schema: {
        type: "object",
        properties: { m: { type: "array", items: { type: "object" } } },
      },
      fields: [{ name: "m", column: "m", type: "Array", map: "object" }],
    })

    expect(record).toStrictEqual({ m: { "18446744073709551615": "1" } })
  })
})
