import { describe, expect, it } from "vitest"

import { generateModel } from "../src/graphql-schema"
import { generateJsonSchema } from "../src/json-schema"

describe("generateJsonSchema own __proto__ column", () => {
  it("keeps a top-level __proto__ column as an own property", () => {
    const schema = generateJsonSchema(
      JSON.parse('{"__proto__":"varchar","a":"integer"}') as never
    )
    expect(Object.keys(schema.properties ?? {})).toStrictEqual([
      "__proto__",
      "a",
    ])
    expect(Object.getPrototypeOf(schema.properties)).toBe(Object.prototype)
  })

  it("keeps a nested __proto__ column as an own property", () => {
    const schema = generateJsonSchema(
      JSON.parse('{"o":{"__proto__":"varchar"}}') as never
    )
    const nested = (
      schema.properties as Record<string, { properties: object }>
    )["o"]
    expect(Object.keys(nested?.properties ?? {})).toStrictEqual(["__proto__"])
  })
})
describe("generateModel root named __proto__", () => {
  it("keeps the root model as an own key", () => {
    const models = generateModel({
      fields: [],
      schema: { type: "object", properties: {} },
      name: "__proto__",
      models: {},
      isRoot: true,
    })
    expect(Object.keys(models)).toStrictEqual(["__proto__"])
    expect(Object.getPrototypeOf(models)).toBe(Object.prototype)
  })
})
