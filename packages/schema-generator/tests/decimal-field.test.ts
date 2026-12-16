import { describe, expect, it } from "vitest"

import {
  fieldDefinitionSchema,
  maxDecimalPrecision,
  validateEndpointDefinition,
} from "../src/endpoint-schema"
import type { FieldDefinition } from "../src/endpoint-schema"
import { generateJsonSchemaFromFields } from "../src/json-schema"

const mutation = { loadStrategy: "append", bucket: "b", basePath: "p/" }
const definitionOf = (fields: unknown[], withMutation = true) => ({
  version: "2.0",
  tableName: "t",
  catalog: "c",
  schema: "s",
  fields: [{ name: "id", type: "String" }, ...fields],
  ...(withMutation ? { mutation } : {}),
})
/** The messages of a failed validation. */
function messagesOf(value: unknown): string[] {
  const result = validateEndpointDefinition(value)
  return result.ok ? [] : result.issues.map((issue) => issue.message)
}
describe("Decimal field options", () => {
  it("accepts precision and scale, also on array items", () => {
    expect(
      fieldDefinitionSchema.safeParse({
        name: "price",
        type: "Decimal",
        options: { precision: 10, scale: 2 },
      }).success
    ).toBeTruthy()
    expect(
      fieldDefinitionSchema.safeParse({
        name: "prices",
        type: "Array",
        items: { type: "Decimal", options: { precision: 10, scale: 2 } },
      }).success
    ).toBeTruthy()
  })

  it("accepts a Decimal without options", () => {
    expect(
      fieldDefinitionSchema.safeParse({ name: "price", type: "Decimal" })
        .success
    ).toBeTruthy()
  })

  it.each([
    ["only precision", { precision: 10 }],
    ["only scale", { scale: 2 }],
    ["scale above precision", { precision: 2, scale: 3 }],
    ["precision 0", { precision: 0, scale: 0 }],
    ["precision above 76", { precision: 77, scale: 2 }],
    ["a fractional precision", { precision: 1.5, scale: 0 }],
  ])("rejects %s", (_name, options) => {
    expect(
      fieldDefinitionSchema.safeParse({
        name: "price",
        type: "Decimal",
        options,
      }).success
    ).toBeFalsy()
  })

  it("rejects precision and scale on other types and on other items", () => {
    expect(
      fieldDefinitionSchema.safeParse({
        name: "price",
        type: "Float",
        options: { precision: 10, scale: 2 },
      }).success
    ).toBeFalsy()
    expect(
      fieldDefinitionSchema.safeParse({
        name: "prices",
        type: "Array",
        items: { type: "Float", options: { precision: 10, scale: 2 } },
      }).success
    ).toBeFalsy()
  })

  it("rejects incomplete parameters on array items", () => {
    expect(
      fieldDefinitionSchema.safeParse({
        name: "prices",
        type: "Array",
        items: { type: "Decimal", options: { precision: 10 } },
      }).success
    ).toBeFalsy()
  })
})
describe("Decimal fields of an endpoint with a mutation", () => {
  const hint = /needs options\.precision and options\.scale/u

  it("requires the options on a read-only Decimal field", () => {
    const messages = messagesOf(
      definitionOf([
        { name: "price", type: "Decimal", options: { readOnly: true } },
      ])
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatch(hint)
  })

  it("requires the options on nested Decimal fields and array items", () => {
    const messages = messagesOf(
      definitionOf([
        {
          name: "box",
          type: "Object",
          fields: [{ name: "price", type: "Decimal" }],
        },
        { name: "prices", type: "Array", items: { type: "Decimal" } },
        {
          name: "lines",
          type: "Array",
          items: {
            type: "Object",
            fields: [{ name: "cost", type: "Decimal" }],
          },
        },
      ])
    )
    expect(messages).toHaveLength(3)
  })

  it("accepts a Decimal with options", () => {
    expect(
      validateEndpointDefinition(
        definitionOf([
          {
            name: "price",
            type: "Decimal",
            options: { precision: 10, scale: 2 },
          },
        ])
      ).ok
    ).toBeTruthy()
  })

  it("does not need the options without a mutation", () => {
    expect(
      validateEndpointDefinition(
        definitionOf([{ name: "price", type: "Decimal" }], false)
      ).ok
    ).toBeTruthy()
  })

  it("reports only the map error for a map with Decimal values", () => {
    const messages = messagesOf(
      definitionOf([
        {
          name: "prices",
          type: "Array",
          map: true,
          items: {
            type: "Object",
            fields: [
              { name: "key", type: "String" },
              { name: "value", type: "Decimal" },
            ],
          },
        },
      ])
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatch(/Maps are read-only/u)
  })
})
describe("min and max on Decimal", () => {
  it.each(["min", "max"])("rejects %s with a clear message", (type) => {
    const messages = messagesOf(
      definitionOf(
        [
          {
            name: "price",
            type: "Decimal",
            options: {
              precision: 10,
              scale: 2,
              validations: [{ type, value: 1 }],
            },
          },
        ],
        false
      )
    )
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain("Decimal fields take no min or max")
  })
})
describe("Decimal JSON Schema", () => {
  it("carries precision and scale of fields and items", () => {
    expect(
      generateJsonSchemaFromFields([
        {
          name: "price",
          type: "Decimal",
          options: { precision: 10, scale: 2 },
        },
        {
          name: "prices",
          type: "Array",
          items: { type: "Decimal", options: { precision: 5, scale: 1 } },
        },
        { name: "open", type: "Decimal" },
      ])
    ).toMatchObject({
      properties: {
        price: { type: "string", format: "decimal", precision: 10, scale: 2 },
        prices: {
          type: "array",
          items: { type: "string", format: "decimal", precision: 5, scale: 1 },
        },
        open: { type: "string", format: "decimal" },
      },
    })
  })

  it("leaves precision and scale out when the field has none", () => {
    const schema = generateJsonSchemaFromFields([
      { name: "open", type: "Decimal" },
    ])
    expect(schema.properties?.["open"]).toStrictEqual({
      type: "string",
      format: "decimal",
    })
  })
})
const decimal = (precision: number): FieldDefinition => ({
  name: "d",
  type: "Decimal",
  options: { precision, scale: 0 },
})

describe(maxDecimalPrecision, () => {
  it("is undefined without a Decimal", () => {
    expect(
      maxDecimalPrecision({ fields: [{ name: "a", type: "Float" }] })
    ).toBeUndefined()
  })

  it("finds the largest precision of fields, items, nested fields and maps", () => {
    expect(maxDecimalPrecision({ fields: [decimal(10), decimal(20)] })).toBe(20)
    expect(
      maxDecimalPrecision({
        fields: [
          {
            name: "a",
            type: "Array",
            items: { type: "Decimal", options: { precision: 30, scale: 1 } },
          },
        ],
      })
    ).toBe(30)
    expect(
      maxDecimalPrecision({
        fields: [
          { name: "o", type: "Object", fields: [decimal(5), decimal(40)] },
        ],
      })
    ).toBe(40)
    expect(
      maxDecimalPrecision({
        fields: [
          {
            name: "m",
            type: "Array",
            map: true,
            items: {
              type: "Object",
              fields: [
                { name: "key", type: "String" },
                {
                  name: "value",
                  type: "Decimal",
                  options: { precision: 50, scale: 2 },
                },
              ],
            },
          },
        ],
      })
    ).toBe(50)
  })
})
