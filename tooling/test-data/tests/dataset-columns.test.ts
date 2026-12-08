import { describe, expect, it } from "vitest"

import { complexColumns, complexJsonSchema } from "../src/datasets/complex"
import { simpleColumns, simpleJsonSchema } from "../src/datasets/simple"
import type { JsonSchema } from "../src/helpers"

/**
 * The Trino type a JSON Schema field is written as in Parquet. This is the
 * pairing verified on minitrino (Trino 479): the seeded tables read every row
 * with these types.
 */
function trinoType(schema: JsonSchema): string {
  const type = Array.isArray(schema.type)
    ? schema.type.find((t) => t !== "null")
    : schema.type
  switch (type) {
    case "string": {
      return schema.format === "date-time" ? "TIMESTAMP(3)" : "VARCHAR"
    }
    case "integer": {
      return "BIGINT"
    }
    case "number": {
      return "DOUBLE"
    }
    case "boolean": {
      return "BOOLEAN"
    }
    case "array": {
      return `ARRAY(${trinoType(schema.items ?? {})})`
    }
    case "object": {
      const fields = Object.entries(schema.properties ?? {}).map(
        ([name, field]) => `${name} ${trinoType(field)}`
      )
      return `ROW(${fields.join(", ")})`
    }
    default: {
      throw new Error(`No Trino type for JSON Schema type ${String(type)}`)
    }
  }
}

// The Trino column list and the JSON Schema that produces the Parquet file
// are written by hand. A difference between them breaks the seeded table
// only when it is read, so check them against each other here.
describe("dataset column definitions match the Parquet schema", () => {
  it.each([
    ["simple", simpleColumns, simpleJsonSchema],
    ["complex", complexColumns, complexJsonSchema],
  ] as const)("%s", (_name, columns, jsonSchema) => {
    const expected = Object.entries(jsonSchema.properties ?? {}).map(
      ([name, field]) => ({ name, type: trinoType(field) })
    )
    expect(columns).toStrictEqual(expected)
  })
})
