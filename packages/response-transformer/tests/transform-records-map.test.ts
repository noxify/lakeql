import type { EndpointFieldNode } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { transformRecords } from "../src/transform-records"
import type { TransformSchema } from "../src/transform-records"

/** The entries form: an array of `{ key, value }` objects. */
const entriesSchema = (value: TransformSchema): TransformSchema => ({
  type: "object",
  properties: {
    counts: {
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, value },
      },
    },
  },
})

const entriesNode = (
  keyType: "String" | "Integer" | "Boolean",
  value: Omit<EndpointFieldNode, "name" | "column">
): EndpointFieldNode => ({
  name: "counts",
  column: "counts",
  type: "Array",
  map: "entries",
  children: [
    { name: "key", column: "key", type: keyType },
    { name: "value", column: "value", ...value },
  ],
})

describe("transformRecords: map fields", () => {
  const schema = entriesSchema({ type: "integer" })
  const fields = [entriesNode("String", { type: "Integer" })]

  it("turns an engine object into entries in source order", () => {
    const [record] = transformRecords({
      records: [{ counts: { b: 2, a: 1 } }],
      schema,
      fields,
    })
    expect(record).toStrictEqual({
      counts: [
        { key: "b", value: 2 },
        { key: "a", value: 1 },
      ],
    })
  })

  it("keeps entries that the engine already delivers as entries", () => {
    const [record] = transformRecords({
      records: [{ counts: [{ key: "a", value: 1 }] }],
      schema,
      fields,
    })
    expect(record).toStrictEqual({ counts: [{ key: "a", value: 1 }] })
  })

  it("reads a JavaScript Map", () => {
    const [record] = transformRecords({
      records: [{ counts: new Map([["a", 1]]) }],
      schema,
      fields,
    })
    expect(record).toStrictEqual({ counts: [{ key: "a", value: 1 }] })
  })

  it("keeps null and an empty map apart", () => {
    const records = transformRecords({
      records: [{ counts: null }, { counts: {} }, {}],
      schema,
      fields,
    })
    expect(records).toStrictEqual([
      { counts: null },
      { counts: [] },
      { counts: null },
    ])
  })

  it("types an object key as a number or a boolean when the key field says so", () => {
    const [numbers] = transformRecords({
      records: [{ counts: { "1": "x", "2.5": "y", abc: "z" } }],
      schema: entriesSchema({ type: "string" }),
      fields: [entriesNode("Integer", { type: "String" })],
    })
    expect(numbers).toStrictEqual({
      counts: [
        { key: 1, value: "x" },
        { key: 2.5, value: "y" },
        { key: "abc", value: "z" },
      ],
    })
    const [booleans] = transformRecords({
      records: [{ counts: { true: 1, false: 2 } }],
      schema,
      fields: [entriesNode("Boolean", { type: "Integer" })],
    })
    expect(booleans).toStrictEqual({
      counts: [
        { key: true, value: 1 },
        { key: false, value: 2 },
      ],
    })
  })

  it("keeps a key that came as an entry untouched", () => {
    const [record] = transformRecords({
      records: [{ counts: [{ key: "1", value: "x" }] }],
      schema: entriesSchema({ type: "string" }),
      fields: [entriesNode("Integer", { type: "String" })],
    })
    expect(record).toStrictEqual({ counts: [{ key: "1", value: "x" }] })
  })

  it("transforms an array value and an object value of a map", () => {
    const valueSchema: TransformSchema = {
      type: "object",
      properties: { Total: { type: "integer" } },
    }
    const [record] = transformRecords({
      records: [{ counts: { a: { Total: 3 } } }],
      schema: entriesSchema(valueSchema),
      fields: [
        entriesNode("String", {
          type: "Object",
          children: [{ name: "total", column: "Total", type: "Integer" }],
        }),
      ],
    })
    expect(record).toStrictEqual({
      counts: [{ key: "a", value: { total: 3 } }],
    })
  })

  it("converts a map inside a map value", () => {
    const innerSchema = entriesSchema({ type: "integer" }).properties
      ?.counts as TransformSchema
    const [record] = transformRecords({
      records: [{ counts: { outer: { inner: 1 } } }],
      schema: entriesSchema(innerSchema),
      fields: [
        entriesNode("String", {
          type: "Array",
          map: "entries",
          children: [
            { name: "key", column: "key", type: "String" },
            { name: "value", column: "value", type: "Integer" },
          ],
        }),
      ],
    })
    expect(record).toStrictEqual({
      counts: [{ key: "outer", value: [{ key: "inner", value: 1 }] }],
    })
  })

  it("keeps a non-map value as it is", () => {
    const [record] = transformRecords({
      records: [{ counts: "oops" }],
      schema,
      fields,
    })
    expect(record).toStrictEqual({ counts: "oops" })
  })

  it("keeps the object form as one object, from an object or from entries", () => {
    const objectSchema: TransformSchema = {
      type: "object",
      properties: { counts: { type: "object" } },
    }
    const objectFields: EndpointFieldNode[] = [
      { name: "counts", column: "counts", type: "Array", map: "object" },
    ]
    const records = transformRecords({
      records: [
        { counts: { a: 1, b: { nested: [1, 2] } } },
        { counts: [{ key: "a", value: 1 }] },
        { counts: new Map([["a", 1]]) },
        { counts: null },
      ],
      schema: objectSchema,
      fields: objectFields,
    })
    expect(records).toStrictEqual([
      { counts: { a: 1, b: { nested: [1, 2] } } },
      { counts: { a: 1 } },
      { counts: { a: 1 } },
      { counts: null },
    ])
  })

  it("keeps a key named __proto__ as an own key in the object form", () => {
    const [record] = transformRecords({
      records: [{ counts: [{ key: "__proto__", value: 1 }] }],
      schema: { type: "object", properties: { counts: { type: "object" } } },
      fields: [
        { name: "counts", column: "counts", type: "Array", map: "object" },
      ],
    })
    const { counts } = record as { counts: object }
    expect(Object.keys(counts)).toStrictEqual(["__proto__"])
    expect(Object.getPrototypeOf(counts)).toBe(Object.prototype)
  })

  it("converts a map inside an array of objects", () => {
    const [record] = transformRecords({
      records: [{ rows: [{ m: { a: 1 } }, { m: null }] }],
      schema: {
        type: "object",
        properties: {
          rows: {
            type: "array",
            items: {
              type: "object",
              properties: {
                m: (
                  entriesSchema({ type: "integer" }).properties as Record<
                    string,
                    TransformSchema
                  >
                ).counts as TransformSchema,
              },
            },
          },
        },
      },
      fields: [
        {
          name: "rows",
          column: "rows",
          type: "Array",
          children: [
            {
              ...entriesNode("String", { type: "Integer" }),
              name: "m",
              column: "m",
            },
          ],
        },
      ],
    })
    expect(record).toStrictEqual({
      rows: [{ m: [{ key: "a", value: 1 }] }, { m: null }],
    })
  })
})
