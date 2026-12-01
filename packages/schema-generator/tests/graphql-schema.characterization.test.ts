import type { JSONSchema7 } from "json-schema"
import { describe, expect, it } from "vitest"

import {
  generateFieldDefinition,
  generateModel,
  sanitizeFieldName,
} from "../src/graphql-schema"

/**
 * Characterization test pinning the schema generator's `toCapitalize`-dependent
 * output across the `lodash-es` → `es-toolkit` migration.
 *
 * `generateFieldDefinition` capitalizes the sanitized field name via
 * `@lakeql/helpers`'s `toCapitalize`, and nested model keys are built as
 * `${parent}_${toCapitalize(name)}`. `sanitizeFieldName` first maps the German
 * umlauts/ligatures it knows (`ü`→`ue`, `ß`→`ss`, …) and then replaces every
 * remaining non-`[A-Za-z0-9_]` character with `_`, so the string reaching
 * `toCapitalize` is always ASCII. The expectations below were captured from the
 * previously installed `lodash-es@4.18.1` `capitalize` and must stay identical
 * now that `toCapitalize` sources from `es-toolkit/compat` — both produce the
 * same result on ASCII input.
 *
 * Field names deliberately carry diacritics (`caféField`, `naïve_obj`,
 * `überCount`) to exercise the sanitize → capitalize path end-to-end.
 */
describe("schema generator capitalize characterization (vs lodash-es@4.18.1)", () => {
  it("produces stable names for diacritic field names", () => {
    const jsonSchema: JSONSchema7 = {
      properties: {
        caféField: { type: "string" },
        naïve_obj: {
          properties: { überCount: { type: "integer" } },
          type: "object",
        },
      },
      type: "object",
    }

    const models = generateModel({
      isRoot: true,
      models: {},
      name: "Diacritics",
      source: jsonSchema,
    })

    expect(models).toStrictEqual({
      Diacritics: {
        dateTimeFields: [],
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
            transformed: true,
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
            transformed: true,
          },
        },
        interfaceName: "DiacriticsInterface",
        modelName: "Diacritics",
        root: true,
        transformFields: [
          ["caf_Field", "caféField"],
          ["na_ve_obj", "naïve_obj"],
        ],
      },
      Diacritics_Na_ve_obj: {
        dateTimeFields: [],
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
            transformed: true,
          },
        },
        interfaceName: "Diacritics_Na_ve_objInterface",
        modelName: "Diacritics_Na_ve_obj",
        root: false,
        transformFields: [["ueberCount", "überCount"]],
      },
    })
  })

  it("capitalizes a sanitized diacritic field name into nested type references", () => {
    // sanitizeFieldName("caféField") === "caf_Field"; lodash capitalize → "Caf_field"
    const field = generateFieldDefinition({
      fieldDefinition: { type: "object", properties: {} },
      fieldName: "caf_Field",
      parent: "Parent",
      rawFieldName: "caféField",
    })

    expect(field.graphqlType).toBe("Parent_Caf_field")
    expect(field.interfaceName).toBe("Parent_Caf_fieldInterface")
  })
})

/**
 * Golden baseline of the 1.x naming rules, recorded before the 2.0 refactor.
 * `pull` keeps producing exactly these API names (D4); the cases marked as
 * expected differences change on purpose (FR4.1, D9).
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

  it("lists integer-like columns first (expected difference: definition order in 2.0)", () => {
    const models = generateModel({
      isRoot: true,
      models: {},
      name: "OrderLineItems",
      source: {
        properties: {
          order_id: { type: "integer" },
          "2023": { type: "number" },
          status: { type: "string" },
          "2024": { type: "number" },
        },
        type: "object",
      } satisfies JSONSchema7,
    })

    expect(Object.keys(models.OrderLineItems?.fields ?? {})).toStrictEqual([
      "_2023",
      "_2024",
      "order_id",
      "status",
    ])
  })

  it("exposes a custom name with edge underscores rewritten (expected difference: kept as written in 2.0)", () => {
    const models = generateModel({
      isRoot: true,
      models: {},
      name: "OrderLineItems",
      source: {
        properties: {
          _id: { type: "string" },
          value_: { type: "integer" },
        },
        type: "object",
      } satisfies JSONSchema7,
    })

    expect(models.OrderLineItems?.transformFields).toStrictEqual([
      ["id", "_id"],
      ["value", "value_"],
    ])
  })

  it("sanitizes nested names containing `--` and `(`", () => {
    const models = generateModel({
      isRoot: true,
      models: {},
      name: "OrderLineItems",
      source: {
        properties: {
          shipping: {
            properties: { "Street--Name(x)": { type: "string" } },
            type: "object",
          },
        },
        type: "object",
      } satisfies JSONSchema7,
    })

    expect(models.OrderLineItems_Shipping?.transformFields).toStrictEqual([
      ["Street_Name_x", "Street--Name(x)"],
    ])
  })

  it("merges equally named nested objects at different levels into one model", () => {
    const models = generateModel({
      isRoot: true,
      models: {},
      name: "OrderLineItems",
      source: {
        properties: {
          address: {
            properties: { street: { type: "string" } },
            type: "object",
          },
          shipping: {
            properties: {
              address: {
                properties: { zip: { type: "string" } },
                type: "object",
              },
            },
            type: "object",
          },
        },
        type: "object",
      } satisfies JSONSchema7,
    })

    expect(Object.keys(models).toSorted()).toStrictEqual([
      "OrderLineItems",
      "OrderLineItems_Address",
      "OrderLineItems_Shipping",
    ])
    expect(
      Object.keys(models.OrderLineItems_Address?.fields ?? {})
    ).toStrictEqual(["zip"])
  })
})
