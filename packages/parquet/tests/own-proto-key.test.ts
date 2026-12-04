import { describe, expect, it } from "vitest"

import type { JsonSchema } from "../src/converter"
import { transformRecord } from "../src/row-transform"

describe("transformRecord own keys", () => {
  it("keeps an own __proto__ column at the top level", () => {
    const schema = JSON.parse(
      '{"type":"object","properties":{"__proto__":{"type":"string"},"a":{"type":"integer"}}}'
    ) as JsonSchema
    const record = JSON.parse('{"__proto__":"v","a":1}') as Record<
      string,
      unknown
    >
    const result = transformRecord(record, schema)
    expect(Object.keys(result)).toStrictEqual(["__proto__", "a"])
    expect(Object.getOwnPropertyDescriptor(result, "__proto__")?.value).toBe(
      "v"
    )
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
  })

  it("keeps an own __proto__ key inside a nested object", () => {
    const schema = JSON.parse(
      '{"type":"object","properties":{"o":{"type":"object","properties":{"__proto__":{"type":"string"}}}}}'
    ) as JsonSchema
    const record = JSON.parse('{"o":{"__proto__":"v"}}') as Record<
      string,
      unknown
    >
    const nested = transformRecord(record, schema)["o"] as object
    expect(Object.keys(nested)).toStrictEqual(["__proto__"])
    expect(Object.getOwnPropertyDescriptor(nested, "__proto__")?.value).toBe(
      "v"
    )
  })

  it.each(["toString", "constructor", "valueOf", "hasOwnProperty"])(
    "reads an absent %s column as null, not the inherited member",
    (name) => {
      const schema: JsonSchema = {
        type: "object",
        properties: { [name]: { type: ["string", "null"] } },
      }
      const result = transformRecord({}, schema)
      expect(Object.getOwnPropertyDescriptor(result, name)?.value).toBeNull()
    }
  )

  it("reads an absent nested inherited-name key as null", () => {
    const schema: JsonSchema = {
      type: "object",
      properties: {
        o: {
          type: "object",
          properties: { toString: { type: ["string", "null"] } },
        },
      },
    }
    const nested = transformRecord({ o: {} }, schema)["o"] as object
    expect(
      Object.getOwnPropertyDescriptor(nested, "toString")?.value
    ).toBeNull()
  })
})
