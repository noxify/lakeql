import { describe, expect, it } from "vitest"

import {
  endpointDefinitionSchema,
  fieldDefinitionSchema,
  validateEndpointDefinition,
} from "../src/endpoint-schema"
import type { FieldDefinition } from "../src/endpoint-schema"
import { generateModel } from "../src/graphql-schema"
import { generateJsonSchemaFromFields } from "../src/json-schema"

const entryItems: FieldDefinition["items"] = {
  type: "Object",
  fields: [
    { name: "key", type: "String" },
    { name: "value", type: "Integer" },
  ],
}

const mapField = (
  options?: { mapFormat?: "entries" | "object" },
  overrides: Partial<FieldDefinition> = {}
): FieldDefinition => ({
  name: "counts",
  type: "Array",
  map: true,
  items: entryItems,
  ...(options === undefined ? {} : { options }),
  ...overrides,
})

const definitionOf = (fields: FieldDefinition[], mutation?: unknown) => ({
  version: "2.0",
  tableName: "t",
  catalog: "c",
  schema: "s",
  fields: [{ name: "id", type: "String" }, ...fields],
  ...(mutation === undefined ? {} : { mutation }),
})

describe("map fields: schema", () => {
  it("accepts a map with either format and with none", () => {
    for (const options of [
      undefined,
      { mapFormat: "entries" as const },
      { mapFormat: "object" as const },
    ]) {
      expect(
        fieldDefinitionSchema.safeParse(mapField(options)).success
      ).toBeTruthy()
    }
  })

  it("rejects an unknown mapFormat", () => {
    const result = fieldDefinitionSchema.safeParse(
      mapField({ mapFormat: "list" as never })
    )
    expect(result.success).toBeFalsy()
  })

  it("rejects mapFormat on a field that is not a map", () => {
    const result = fieldDefinitionSchema.safeParse({
      name: "tags",
      type: "Array",
      items: { type: "String" },
      options: { mapFormat: "object" },
    })
    expect(result.success).toBeFalsy()
    expect(JSON.stringify(result)).toContain("only valid on a map field")
  })

  it.each([
    ["items that are not objects", { items: { type: "String" } }],
    [
      "other field names",
      {
        items: {
          type: "Object",
          fields: [
            { name: "k", type: "String" },
            { name: "v", type: "Integer" },
          ],
        },
      },
    ],
    [
      "a different field order",
      {
        items: {
          type: "Object",
          fields: [
            { name: "value", type: "Integer" },
            { name: "key", type: "String" },
          ],
        },
      },
    ],
    [
      "a third field",
      {
        items: {
          type: "Object",
          fields: [
            { name: "key", type: "String" },
            { name: "value", type: "Integer" },
            { name: "extra", type: "Integer" },
          ],
        },
      },
    ],
  ] as [string, Partial<FieldDefinition>][])(
    "rejects a map with %s",
    (_label, overrides) => {
      const result = fieldDefinitionSchema.safeParse(
        mapField(undefined, overrides)
      )
      expect(result.success).toBeFalsy()
      expect(JSON.stringify(result)).toContain("exactly the fields")
    }
  )

  it("rejects map on a field that is not an array", () => {
    expect(
      fieldDefinitionSchema.safeParse({ name: "a", type: "String", map: true })
        .success
    ).toBeFalsy()
  })

  it("accepts nested maps as a map value", () => {
    const nested = mapField(undefined, {
      items: {
        type: "Object",
        fields: [
          { name: "key", type: "String" },
          mapField(undefined, { name: "value" }),
        ],
      },
    })
    expect(fieldDefinitionSchema.safeParse(nested).success).toBeTruthy()
  })

  it("accepts a map in a read-only endpoint", () => {
    expect(
      validateEndpointDefinition(definitionOf([mapField()], false))
    ).toMatchObject({ ok: true })
  })

  it("rejects a map when a mutation is enabled, also nested", () => {
    const mutation = {
      loadStrategy: "append",
      writeMethod: "insert",
      partitioning: false,
    }
    const root = endpointDefinitionSchema.safeParse(
      definitionOf([mapField()], mutation)
    )
    expect(root.success).toBeFalsy()
    expect(JSON.stringify(root)).toContain("read-only")
    const nested = endpointDefinitionSchema.safeParse(
      definitionOf(
        [
          {
            name: "o",
            type: "Object",
            fields: [mapField(undefined, { name: "inner" })],
          },
        ],
        mutation
      )
    )
    expect(nested.success).toBeFalsy()
  })
})

describe("map fields: JSON Schema and GraphQL models", () => {
  it("describes the entries form as an array of key/value objects", () => {
    const schema = generateJsonSchemaFromFields([mapField()])
    expect(schema.properties?.counts).toStrictEqual({
      type: "array",
      items: {
        type: "object",
        properties: { key: { type: "string" }, value: { type: "integer" } },
        additionalProperties: false,
      },
    })
  })

  it("describes the object form as one open object", () => {
    const schema = generateJsonSchemaFromFields([
      mapField({ mapFormat: "object" }),
    ])
    expect(schema.properties?.counts).toStrictEqual({
      type: "object",
      additionalProperties: true,
    })
  })

  it("generates an entry model for the entries form", () => {
    const fields = [mapField({ mapFormat: "entries" })]
    const models = generateModel({
      fields,
      isRoot: true,
      models: {},
      name: "Root",
      schema: generateJsonSchemaFromFields(fields),
    })
    expect(models.Root?.fields.counts).toMatchObject({
      graphqlType: "[Root_Counts]",
      isArray: true,
    })
    expect(Object.keys(models.Root_Counts?.fields ?? {})).toStrictEqual([
      "key",
      "value",
    ])
  })

  it("exposes the object form as the JSONObject scalar", () => {
    const fields = [mapField({ mapFormat: "object" })]
    const models = generateModel({
      fields,
      isRoot: true,
      models: {},
      name: "Root",
      schema: generateJsonSchemaFromFields(fields),
    })
    expect(models.Root?.fields.counts).toMatchObject({
      graphqlTplType: "'JSONObject'",
      graphqlType: "JSONObject",
      interfaceType: "Record<string, unknown>",
      filter: false,
      isArray: false,
    })
    expect(Object.keys(models)).toStrictEqual(["Root"])
  })
})
