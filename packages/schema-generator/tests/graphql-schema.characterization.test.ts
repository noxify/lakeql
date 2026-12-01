import { describe, expect, it } from "vitest"

import type { FieldDefinition } from "../src/endpoint-schema"
import { ensureUniqueFieldName, sanitizeFieldName } from "../src/field-name"
import { generateFieldDefinition, generateModel } from "../src/graphql-schema"
import { generateJsonSchemaFromFields } from "../src/json-schema"

function modelsOf(fields: FieldDefinition[], name: string) {
  return generateModel({
    fields,
    isRoot: true,
    models: {},
    name,
    schema: generateJsonSchemaFromFields(fields),
  })
}

/**
 * Characterization test pinning the schema generator's `toCapitalize`-dependent
 * output across the `lodash-es` → `es-toolkit` migration.
 *
 * `generateFieldDefinition` capitalizes the field name via `@lakeql/helpers`'s
 * `toCapitalize`, and nested model keys are built as
 * `${parent}_${toCapitalize(name)}`. `pull` derives the names with
 * `sanitizeFieldName`, which maps the German umlauts/ligatures it knows
 * (`ü`→`ue`, `ß`→`ss`, …) and replaces every remaining non-`[A-Za-z0-9_]`
 * character with `_`, so the string reaching `toCapitalize` is always ASCII.
 * The expectations below were captured from the previously installed
 * `lodash-es@4.18.1` `capitalize` and must stay identical now that
 * `toCapitalize` sources from `es-toolkit/compat` — both produce the same
 * result on ASCII input.
 *
 * The fields are built the way `pull` builds them: `name` is the sanitized
 * column, `column` the raw one. The names deliberately carry diacritics
 * (`caféField`, `naïve_obj`, `überCount`) to exercise the sanitize →
 * capitalize path end-to-end.
 */
describe("schema generator capitalize characterization (vs lodash-es@4.18.1)", () => {
  it("produces stable names for diacritic field names", () => {
    const models = modelsOf(
      [
        {
          name: sanitizeFieldName("caféField"),
          column: "caféField",
          type: "String",
        },
        {
          name: sanitizeFieldName("naïve_obj"),
          column: "naïve_obj",
          type: "Object",
          fields: [
            {
              name: sanitizeFieldName("überCount"),
              column: "überCount",
              type: "Integer",
            },
          ],
        },
      ],
      "Diacritics"
    )

    expect(models).toStrictEqual({
      Diacritics: {
        fields: {
          caf_Field: {
            filter: true,
            graphqlTplType: "'String'",
            graphqlType: "String",
            interfaceName: undefined,
            interfaceType: "string",
            isArray: false,
            name: "caf_Field",
            nullable: true,
            rawFieldName: "caféField",
          },
          na_ve_obj: {
            filter: false,
            graphqlTplType: "Diacritics_Na_ve_obj",
            graphqlType: "Diacritics_Na_ve_obj",
            interfaceName: "Diacritics_Na_ve_objInterface",
            interfaceType: "Diacritics_Na_ve_obj",
            isArray: false,
            name: "na_ve_obj",
            nullable: true,
            rawFieldName: "naïve_obj",
          },
        },
        interfaceName: "DiacriticsInterface",
        modelName: "Diacritics",
        root: true,
      },
      Diacritics_Na_ve_obj: {
        fields: {
          ueberCount: {
            filter: true,
            graphqlTplType: "'Int'",
            graphqlType: "Int",
            interfaceName: undefined,
            interfaceType: "number",
            isArray: false,
            name: "ueberCount",
            nullable: true,
            rawFieldName: "überCount",
          },
        },
        interfaceName: "Diacritics_Na_ve_objInterface",
        modelName: "Diacritics_Na_ve_obj",
        root: false,
      },
    })
  })

  it("capitalizes a diacritic field name into nested type references", () => {
    // sanitizeFieldName("caféField") === "caf_Field"; lodash capitalize → "Caf_field"
    const field = generateFieldDefinition({
      fieldDefinition: { type: "object", properties: {} },
      fieldName: "caf_Field",
      parent: "Parent",
      rawFieldName: "caféField",
    })

    expect(field.graphqlType).toBe("Parent_Caf_field")
    expect(field.interfaceName).toBe("Parent_Caf_fieldInterface")
    expect(field.nested).toBeTruthy()
  })
})

/**
 * Golden baseline of the 1.x naming rules, recorded before the 2.0 refactor.
 * `pull` keeps producing exactly these API names (D4).
 */
describe("golden baseline of API names (1.x)", () => {
  it.each([
    ["order_id", "order_id"],
    ["Order-Line", "Order_Line"],
    ["Order Date", "Order_Date"],
    ["Price (EUR)", "Price_EUR"],
    ["Street--Name(x)", "Street_Name_x"],
    ["order__line", "order_line"],
    ["_id", "id"],
    ["value_", "value"],
    ["__private__", "private"],
    ["1abc", "_1abc"],
    ["2023", "_2023"],
    ["Größe", "Groesse"],
    ["caféField", "caf_Field"],
    ["---", "field"],
    ["", "field"],
  ])("sanitizeFieldName(%j) = %j", (raw, expected) => {
    expect(sanitizeFieldName(raw)).toBe(expected)
  })

  it("rejects a collision after normalization", () => {
    const used = new Set<string>()
    ensureUniqueFieldName(sanitizeFieldName("Order-Line"), used, "Order-Line")

    expect(() =>
      ensureUniqueFieldName(sanitizeFieldName("Order Line"), used, "Order Line")
    ).toThrow('Field name collision after normalization: "Order Line"')
  })

  it("keeps integer-like columns at their definition position", () => {
    const models = modelsOf(
      [
        { name: "order_id", type: "Integer" },
        { name: "_2023", column: "2023", type: "Float" },
        { name: "status", type: "String" },
        { name: "_2024", column: "2024", type: "Float" },
      ],
      "OrderLineItems"
    )

    expect(Object.keys(models["OrderLineItems"]?.fields ?? {})).toStrictEqual([
      "order_id",
      "_2023",
      "status",
      "_2024",
    ])
  })

  it("exposes a custom name with edge underscores as written", () => {
    const models = modelsOf(
      [
        { name: "_id", type: "String" },
        { name: "value_", type: "Integer" },
      ],
      "OrderLineItems"
    )

    expect(Object.keys(models["OrderLineItems"]?.fields ?? {})).toStrictEqual([
      "_id",
      "value_",
    ])
  })

  it("reads nested names with `--` and `(` from their column", () => {
    const models = modelsOf(
      [
        {
          name: "shipping",
          type: "Object",
          fields: [
            {
              name: sanitizeFieldName("Street--Name(x)"),
              column: "Street--Name(x)",
              type: "String",
            },
          ],
        },
      ],
      "OrderLineItems"
    )

    expect(
      models["OrderLineItems_Shipping"]?.fields["Street_Name_x"]?.rawFieldName
    ).toBe("Street--Name(x)")
  })

  it("names nested models by path, so equally named objects keep their own fields", () => {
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
      "OrderLineItems"
    )

    // 1.x merged both into `OrderLineItems_Address` (only `zip` survived).
    expect(Object.keys(models).toSorted()).toStrictEqual([
      "OrderLineItems",
      "OrderLineItems_Address",
      "OrderLineItems_Shipping",
      "OrderLineItems_Shipping_Address",
    ])
    expect(
      Object.keys(models["OrderLineItems_Address"]?.fields ?? {})
    ).toStrictEqual(["street"])
    expect(
      Object.keys(models["OrderLineItems_Shipping_Address"]?.fields ?? {})
    ).toStrictEqual(["zip"])
    expect(
      models["OrderLineItems_Shipping"]?.fields["address"]?.graphqlType
    ).toBe("OrderLineItems_Shipping_Address")
  })
})
