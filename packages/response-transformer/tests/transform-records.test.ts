import type { EndpointFieldNode } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { transformRecords } from "../src/transform-records"
import type { TransformSchema } from "../src/transform-records"

/**
 * Derives a field map where every API name equals its column from a schema.
 */
function identityFields(schema: TransformSchema): EndpointFieldNode[] {
  return Object.entries(schema.properties ?? {}).map(([column, property]) => {
    const nested = property.type === "array" ? property.items : property
    const children =
      nested?.type === "object" ? identityFields(nested) : undefined
    return {
      column,
      name: column,
      type: property.type === "object" ? "Object" : "String",
      ...(children === undefined ? {} : { children }),
    }
  })
}

describe(transformRecords, () => {
  describe("scalar fields", () => {
    it("copies scalar values through unchanged", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          name: { type: "string" },
          age: { type: "number" },
          active: { type: "boolean" },
        },
      }

      const result = transformRecords({
        records: [{ name: "Alice", age: 30, active: true }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ name: "Alice", age: 30, active: true }])
    })

    it("normalizes null and undefined scalar values to null", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          a: { type: "string" },
          b: { type: "string" },
          c: { type: "string" },
        },
      }

      const result = transformRecords({
        records: [{ a: null, b: undefined, c: "x" }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ a: null, b: null, c: "x" }])
    })

    it("normalizes fields missing from the record to null", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          present: { type: "string" },
          absent: { type: "number" },
        },
      }

      const result = transformRecords({
        records: [{ present: "here" }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ present: "here", absent: null }])
    })

    it("preserves numeric zero, boolean false, and empty string", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          count: { type: "number" },
          flag: { type: "boolean" },
          label: { type: "string" },
        },
      }

      const result = transformRecords({
        records: [{ count: 0, flag: false, label: "" }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ count: 0, flag: false, label: "" }])
    })
  })

  describe("unknown fields", () => {
    it("skips fields present on the record but absent from the schema", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          keep: { type: "string" },
        },
      }

      const result = transformRecords({
        records: [{ keep: "yes", drop: "no", extra: 42 }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ keep: "yes" }])
    })
  })

  describe("nested objects", () => {
    it("transforms nested object fields recursively", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          id: { type: "number" },
          address: {
            type: "object",
            properties: {
              city: { type: "string" },
              zip: { type: "string" },
            },
          },
        },
      }

      const result = transformRecords({
        records: [
          {
            id: 1,
            address: { city: "Berlin", zip: "10115", ignored: "x" },
          },
        ],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([
        { id: 1, address: { city: "Berlin", zip: "10115" } },
      ])
    })

    it("normalizes a null object field to null", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          nested: {
            type: "object",
            properties: { x: { type: "string" } },
          },
        },
      }

      const result = transformRecords({
        records: [{ nested: null }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ nested: null }])
    })
  })

  describe("arrays", () => {
    it("passes arrays of scalars through unchanged", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          tags: { type: "array", items: { type: "string" } },
        },
      }

      const result = transformRecords({
        records: [{ tags: ["a", "b", "c"] }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ tags: ["a", "b", "c"] }])
    })

    it("transforms arrays of objects element-by-element", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sku: { type: "string" },
                qty: { type: "number" },
              },
            },
          },
        },
      }

      const result = transformRecords({
        records: [
          {
            items: [
              { sku: "A", qty: 2, ignored: true },
              { sku: "B", qty: 5 },
            ],
          },
        ],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([
        {
          items: [
            { sku: "A", qty: 2 },
            { sku: "B", qty: 5 },
          ],
        },
      ])
    })

    it("handles an empty array", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: { type: "object", properties: { x: { type: "string" } } },
          },
        },
      }

      const result = transformRecords({
        records: [{ items: [] }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ items: [] }])
    })
  })

  describe("raw complex values", () => {
    it("preserves a raw object value when the schema type is scalar", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          payload: { type: "string" },
        },
      }

      const raw = { nested: { deep: [1, 2, 3] } }
      const result = transformRecords({
        records: [{ payload: raw }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ payload: raw }])
    })
  })

  describe("field map (column -> API name)", () => {
    it("renames top-level fields", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: { "User-Name": { type: "string" } },
      }
      const result = transformRecords({
        records: [{ "User-Name": "Alice" }],
        schema,
        fields: [{ column: "User-Name", name: "user_name", type: "String" }],
      })
      expect(result).toStrictEqual([{ user_name: "Alice" }])
    })

    it("renames nested object fields through the children", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          addr: {
            type: "object",
            properties: { "Zip Code": { type: "string" } },
          },
        },
      }
      const result = transformRecords({
        records: [{ addr: { "Zip Code": "10115" } }],
        schema,
        fields: [
          {
            children: [
              { column: "Zip Code", name: "zip_code", type: "String" },
            ],
            column: "addr",
            name: "address",
            type: "Object",
          },
        ],
      })
      expect(result).toStrictEqual([{ address: { zip_code: "10115" } }])
    })

    it("renames fields inside array items and passes scalar arrays through", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          rows: {
            type: "array",
            items: {
              type: "object",
              properties: { "Field A": { type: "string" } },
            },
          },
          tags: { type: "array", items: { type: "string" } },
        },
      }
      const result = transformRecords({
        records: [
          { rows: [{ "Field A": "x" }, { "Field A": "y" }], tags: ["a"] },
        ],
        schema,
        fields: [
          {
            children: [{ column: "Field A", name: "field_a", type: "String" }],
            column: "rows",
            name: "rows",
            type: "Array",
          },
          { column: "tags", name: "tags", type: "Array" },
        ],
      })
      expect(result).toStrictEqual([
        { rows: [{ field_a: "x" }, { field_a: "y" }], tags: ["a"] },
      ])
    })

    it("reads nested values delivered in lower case", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: {
          Shipping: {
            type: "object",
            properties: { "Street Name": { type: "string" } },
          },
        },
      }
      const result = transformRecords({
        records: [{ Shipping: { "street name": "Main Street" } }],
        schema,
        fields: [
          {
            children: [
              { column: "Street Name", name: "street_name", type: "String" },
            ],
            column: "Shipping",
            name: "shipping",
            type: "Object",
          },
        ],
      })
      expect(result).toStrictEqual([
        { shipping: { street_name: "Main Street" } },
      ])
    })

    it("skips schema properties that have no node in the map", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: { kept: { type: "string" }, extra: { type: "string" } },
      }
      const result = transformRecords({
        records: [{ kept: "v", extra: "w" }],
        schema,
        fields: [{ column: "kept", name: "kept", type: "String" }],
      })
      expect(result).toStrictEqual([{ kept: "v" }])
    })
  })

  describe("multiple records", () => {
    it("transforms every record in the input array", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: { n: { type: "number" } },
      }

      const result = transformRecords({
        records: [{ n: 1 }, { n: 2 }, { n: 3 }],
        schema,
        fields: identityFields(schema),
      })

      expect(result).toStrictEqual([{ n: 1 }, { n: 2 }, { n: 3 }])
    })

    it("returns an empty array for empty input", () => {
      const schema: TransformSchema = {
        type: "object",
        properties: { n: { type: "number" } },
      }

      const result = transformRecords({ records: [], schema, fields: [] })

      expect(result).toStrictEqual([])
    })
  })

  describe("values that are not plain objects", () => {
    it("keeps a Date, a Map and a class instance where the schema expects an object", () => {
      class Point {
        x = 1
      }
      const created = new Date(0)
      const tags = new Map([["a", 1]])
      const point = new Point()
      const schema: TransformSchema = {
        type: "object",
        properties: {
          created: { type: "object", properties: { a: { type: "string" } } },
          tags: { type: "object", properties: { a: { type: "string" } } },
          point: { type: "object", properties: { a: { type: "string" } } },
        },
      }

      const result = transformRecords({
        records: [{ created, tags, point }],
        schema,
        fields: [
          { column: "created", name: "created", type: "Object", children: [] },
          { column: "tags", name: "tags", type: "Object", children: [] },
          { column: "point", name: "point", type: "Object", children: [] },
        ],
      })

      expect(result[0]?.["created"]).toBe(created)
      expect(result[0]?.["tags"]).toBe(tags)
      expect(result[0]?.["point"]).toBe(point)
    })
  })

  describe("keys that differ only in case", () => {
    const schema: TransformSchema = {
      type: "object",
      properties: { name: { type: "string" } },
    }
    const fields = [{ column: "name", name: "n", type: "String" as const }]

    it("throws when no key matches exactly and several differ only in case", () => {
      expect(() =>
        transformRecords({ records: [{ NAME: 1, Name: 2 }], schema, fields })
      ).toThrow(
        'Malformed adapter response: column "name" matches several keys that differ only in case: "NAME", "Name"'
      )
    })

    it("prefers the exact key over keys that differ only in case", () => {
      expect(
        transformRecords({
          records: [{ NAME: 1, name: 2, Name: 3 }],
          schema,
          fields,
        })
      ).toStrictEqual([{ n: 2 }])
    })
  })
})
