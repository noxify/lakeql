import { describe, expect, it } from "vitest"

import type { FieldDefinition } from "../src/endpoint-schema"
import { deriveAutoFillColumns } from "../src/endpoint-schema"
import { generateModel } from "../src/graphql-schema"
import { generateJsonSchemaFromFields } from "../src/json-schema"

/** Generates the models of `fields` the way `generateEndpoint` does. */
function modelsOf(fields: FieldDefinition[], name = "Simple") {
  const codegenFields = [...fields, ...fields.flatMap(deriveAutoFillColumns)]
  return generateModel({
    fields: codegenFields,
    isRoot: true,
    models: {},
    name,
    schema: generateJsonSchemaFromFields(codegenFields),
  })
}

describe(generateModel, () => {
  describe("primitives", () => {
    it.each([
      [
        { name: "fieldName", type: "String" },
        {
          graphqlTplType: "'String'",
          graphqlType: "String",
          interfaceType: "string",
        },
      ],
      [
        { name: "fieldName", type: "Float" },
        {
          graphqlTplType: "'Float'",
          graphqlType: "Float",
          interfaceType: "number",
        },
      ],
      [
        { name: "fieldName", type: "Integer" },
        {
          graphqlTplType: "'Int'",
          graphqlType: "Int",
          interfaceType: "number",
        },
      ],
      [
        {
          name: "fieldName",
          type: "Decimal",
          options: { precision: 10, scale: 2 },
        },
        {
          graphqlTplType: "'Decimal'",
          graphqlType: "Decimal",
          interfaceType: "string",
        },
      ],
      [
        { name: "fieldName", type: "BigInt" },
        {
          graphqlTplType: "'BigInt'",
          graphqlType: "BigInt",
          interfaceType: "string",
        },
      ],
      [
        { name: "fieldName", type: "UnsignedInteger" },
        {
          graphqlTplType: "'UnsignedInt'",
          graphqlType: "UnsignedInt",
          interfaceType: "number",
        },
      ],
      [
        {
          name: "fieldName",
          type: "UnsignedInteger",
          options: { validations: [{ type: "max", value: 100 }] },
        },
        {
          graphqlTplType: "'UnsignedInt'",
          graphqlType: "UnsignedInt",
          interfaceType: "number",
        },
      ],
      [
        { name: "fieldName", type: "Boolean" },
        {
          graphqlTplType: "'Boolean'",
          graphqlType: "Boolean",
          interfaceType: "boolean",
        },
      ],
      [
        { name: "fieldName", type: "DateTime" },
        {
          graphqlTplType: "'DateTime'",
          graphqlType: "DateTime",
          interfaceType: "Date",
        },
      ],
      [
        { name: "fieldName", type: "Date" },
        {
          graphqlTplType: "'Date'",
          graphqlType: "Date",
          interfaceType: "Date",
        },
      ],
    ] satisfies [FieldDefinition, Record<string, string>][])(
      "%j",
      (field, expected) => {
        expect(modelsOf([field])).toStrictEqual({
          Simple: {
            fields: {
              fieldName: {
                filter: true,
                ...expected,
                interfaceName: undefined,
                isArray: false,
                name: "fieldName",
                nullable: true,
                rawFieldName: "fieldName",
              },
            },
            interfaceName: "SimpleInterface",
            modelName: "Simple",
            root: true,
          },
        })
      }
    )

    it("simple array", () => {
      expect(
        modelsOf([
          { name: "fieldName", type: "Array", items: { type: "String" } },
        ])
      ).toStrictEqual({
        Simple: {
          fields: {
            fieldName: {
              filter: false,
              graphqlTplType: "['String']",
              graphqlType: "[String]",
              interfaceName: undefined,
              interfaceType: "string[]",
              isArray: true,
              name: "fieldName",
              nullable: true,
              rawFieldName: "fieldName",
            },
          },
          interfaceName: "SimpleInterface",
          modelName: "Simple",
          root: true,
        },
      })
    })
  })

  describe("complex", () => {
    it("objects", () => {
      const models = modelsOf(
        [
          { name: "fieldName", type: "String" },
          {
            name: "objField",
            type: "Object",
            fields: [
              { name: "fieldName1", type: "String" },
              { name: "fieldName2", type: "Integer" },
            ],
          },
        ],
        "Objects"
      )

      expect(Object.keys(models)).toHaveLength(2)
      expect(models["Objects"]?.fields["objField"]).toStrictEqual({
        filter: false,
        graphqlTplType: "Objects_Objfield",
        graphqlType: "Objects_Objfield",
        interfaceName: "Objects_ObjfieldInterface",
        interfaceType: "Objects_Objfield",
        isArray: false,
        name: "objField",
        nullable: true,
        rawFieldName: "objField",
      })
      expect(models["Objects_Objfield"]).toStrictEqual({
        fields: {
          fieldName1: {
            filter: true,
            graphqlTplType: "'String'",
            graphqlType: "String",
            interfaceName: undefined,
            interfaceType: "string",
            isArray: false,
            name: "fieldName1",
            nullable: true,
            rawFieldName: "fieldName1",
          },
          fieldName2: {
            filter: true,
            graphqlTplType: "'Int'",
            graphqlType: "Int",
            interfaceName: undefined,
            interfaceType: "number",
            isArray: false,
            name: "fieldName2",
            nullable: true,
            rawFieldName: "fieldName2",
          },
        },
        interfaceName: "Objects_ObjfieldInterface",
        modelName: "Objects_Objfield",
        root: false,
      })
    })

    it("array of objects", () => {
      const models = modelsOf(
        [
          { name: "fieldName", type: "String" },
          {
            name: "objField",
            type: "Array",
            items: {
              type: "Object",
              fields: [
                { name: "fieldName1", type: "String" },
                { name: "fieldName2", type: "Integer" },
              ],
            },
          },
        ],
        "Objects"
      )

      expect(Object.keys(models)).toHaveLength(2)
      expect(models["Objects"]?.fields["objField"]).toStrictEqual({
        filter: false,
        graphqlTplType: "[Objects_Objfield]",
        graphqlType: "[Objects_Objfield]",
        interfaceName: "Objects_ObjfieldInterface[]",
        interfaceType: "Objects_Objfield[]",
        isArray: true,
        name: "objField",
        nullable: true,
        rawFieldName: "objField",
      })
      expect(
        Object.keys(models["Objects_Objfield"]?.fields ?? {})
      ).toStrictEqual(["fieldName1", "fieldName2"])
    })
  })

  describe("name and column", () => {
    it("uses the name as API name and the column as raw name at every level", () => {
      const models = modelsOf(
        [
          { name: "order_line", column: "Order-Line", type: "String" },
          {
            name: "shipping",
            column: "Shipping Info",
            type: "Object",
            fields: [
              { name: "street_name", column: "Street-Name", type: "String" },
            ],
          },
          {
            name: "items",
            type: "Array",
            items: {
              type: "Object",
              fields: [
                { name: "sku_code", column: "Sku Code", type: "String" },
              ],
            },
          },
        ],
        "Orders"
      )

      expect(Object.keys(models).toSorted()).toStrictEqual([
        "Orders",
        "Orders_Items",
        "Orders_Shipping",
      ])
      expect(models["Orders"]?.fields["order_line"]?.rawFieldName).toBe(
        "Order-Line"
      )
      expect(models["Orders"]?.fields["shipping"]?.rawFieldName).toBe(
        "Shipping Info"
      )
      expect(
        models["Orders_Shipping"]?.fields["street_name"]?.rawFieldName
      ).toBe("Street-Name")
      expect(models["Orders_Items"]?.fields["sku_code"]?.rawFieldName).toBe(
        "Sku Code"
      )
    })

    it("keeps a name exactly as written, including edge underscores", () => {
      const models = modelsOf([
        { name: "_id", type: "String" },
        { name: "value_", type: "Integer" },
        { name: "order__line", type: "String" },
      ])

      expect(Object.keys(models["Simple"]?.fields ?? {})).toStrictEqual([
        "_id",
        "value_",
        "order__line",
      ])
    })

    it("keeps definition order, also for integer-like columns", () => {
      const models = modelsOf([
        { name: "order_id", type: "Integer" },
        { name: "_2023", column: "2023", type: "Float" },
        { name: "status", type: "String" },
        { name: "_2024", column: "2024", type: "Float" },
      ])

      expect(Object.keys(models["Simple"]?.fields ?? {})).toStrictEqual([
        "order_id",
        "_2023",
        "status",
        "_2024",
      ])
    })

    it("appends auto-fill companions after the declared fields", () => {
      const models = modelsOf([
        {
          name: "loaded_at",
          column: "Loaded-At",
          type: "DateTime",
          options: { autoFill: "write_timestamp" },
        },
        { name: "status", type: "String" },
      ])

      expect(Object.keys(models["Simple"]?.fields ?? {})).toStrictEqual([
        "loaded_at",
        "status",
        "loaded_at_year",
        "loaded_at_month",
      ])
      expect(models["Simple"]?.fields["loaded_at_year"]?.rawFieldName).toBe(
        "Loaded-At_year"
      )
    })

    it("names nested models by path, so equally named objects stay separate", () => {
      const models = modelsOf(
        [
          {
            name: "address",
            type: "Object",
            fields: [{ name: "street", type: "String" }],
          },
          {
            name: "shipping",
            type: "Object",
            fields: [
              {
                name: "address",
                type: "Object",
                fields: [{ name: "zip", type: "String" }],
              },
            ],
          },
        ],
        "Orders"
      )

      expect(Object.keys(models).toSorted()).toStrictEqual([
        "Orders",
        "Orders_Address",
        "Orders_Shipping",
        "Orders_Shipping_Address",
      ])
    })

    it("names an Array item model by path inside an Object", () => {
      const models = modelsOf(
        [
          {
            name: "shipping",
            type: "Object",
            fields: [
              {
                name: "parcels",
                type: "Array",
                items: {
                  type: "Object",
                  fields: [{ name: "weight", type: "Float" }],
                },
              },
            ],
          },
        ],
        "Orders"
      )

      expect(models["Orders_Shipping"]?.fields["parcels"]?.graphqlType).toBe(
        "[Orders_Shipping_Parcels]"
      )
      expect(
        Object.keys(models["Orders_Shipping_Parcels"]?.fields ?? {})
      ).toStrictEqual(["weight"])
    })

    it("throws when two fields map onto the same type name", () => {
      // The type name capitalizes the field name (rest lower-cased), so names
      // that differ only in case collide.
      expect(() =>
        modelsOf(
          [
            {
              name: "address",
              type: "Object",
              fields: [{ name: "street", type: "String" }],
            },
            {
              name: "Address",
              type: "Object",
              fields: [{ name: "zip", type: "String" }],
            },
          ],
          "Orders"
        )
      ).toThrow('Two fields generate the GraphQL type "Orders_Address"')
    })

    it("throws when a field has no property for its column in the schema", () => {
      expect(() =>
        generateModel({
          fields: [
            { name: "order_line", column: "Order-Line", type: "String" },
          ],
          isRoot: true,
          models: {},
          name: "Simple",
          schema: generateJsonSchemaFromFields([
            { name: "order_line", type: "String" },
          ]),
        })
      ).toThrow(
        'No JSON Schema property for column "Order-Line" of field "order_line".'
      )
    })
  })
})
