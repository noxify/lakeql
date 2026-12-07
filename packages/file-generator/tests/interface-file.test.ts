import formatCode from "@lakeql/helpers/format-code"
import type { FieldDefinition } from "@lakeql/schema-generator/endpoint-schema"
import { generateModel } from "@lakeql/schema-generator/graphql-schema"
import { generateJsonSchemaFromFields } from "@lakeql/schema-generator/json-schema"
import { describe, expect, it } from "vitest"

import { generateCode } from "../src"
import { generateInterface } from "../src/interface"

function modelsOf(fields: FieldDefinition[], name: string) {
  return generateModel({
    fields,
    isRoot: true,
    models: {},
    name,
    schema: generateJsonSchemaFromFields(fields),
  })
}

describe("interface file generator", () => {
  it("simple interface", async () => {
    const models = modelsOf(
      [
        { name: "stringField", type: "String" },
        { name: "integerField", type: "Integer" },
        { name: "booleanField", type: "Boolean" },
        { name: "arrayField", type: "Array", items: { type: "String" } },
        { name: "timestampField", type: "DateTime" },
        { name: "bigintField", type: "Integer" },
      ],
      "Simple"
    )

    const generatedFactoryCode = generateInterface(models)

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_interface.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export interface SimpleInterface {
        stringField?: string
        integerField?: number
        booleanField?: boolean
        arrayField?: string[]
        timestampField?: Date
        bigintField?: number
      }

      export interface TableDefinition {
       stringField: string
       integerField: number
       booleanField: boolean
       timestampField: Date
       bigintField: number
      }
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
    expect(generatedCodeFromFactory.fileName).toBe("vitest_interface.ts")
  })

  it("interface w/ object", async () => {
    const models = modelsOf(
      [
        { name: "stringField", type: "String" },
        {
          name: "objField",
          type: "Object",
          fields: [
            { name: "sub1", type: "String" },
            { name: "sub2", type: "Integer" },
            { name: "sub3", type: "Boolean" },
          ],
        },
      ],
      "Object"
    )

    const generatedFactoryCode = generateInterface(models)

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_interface.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export interface Object_ObjfieldInterface {
        sub1?: string
        sub2?: number
        sub3?: boolean
      }

      export interface ObjectInterface {
        stringField?: string
        objField?: Object_ObjfieldInterface
      }

      export interface TableDefinition {
       stringField: string
      }
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
    expect(generatedCodeFromFactory.fileName).toBe("vitest_interface.ts")
  })

  it("interface w/ array of object", async () => {
    const models = modelsOf(
      [
        { name: "stringField", type: "String" },
        {
          name: "arrayField",
          type: "Array",
          items: {
            type: "Object",
            fields: [
              { name: "sub1", type: "String" },
              { name: "sub2", type: "Integer" },
              { name: "sub3", type: "Boolean" },
            ],
          },
        },
      ],
      "ArrayObject"
    )

    const generatedFactoryCode = generateInterface(models)

    const generatedCodeFromFactory = await generateCode({
      fileName: "vitest_interface.ts",
      nodes: generatedFactoryCode,
    })

    const expectedCode = await formatCode(`
      export interface ArrayObject_ArrayfieldInterface {
        sub1?: string
        sub2?: number
        sub3?: boolean
      }

      export interface ArrayObjectInterface {
        stringField?: string
        arrayField?: ArrayObject_ArrayfieldInterface[]
      }

      export interface TableDefinition {
       stringField: string
      }
    `)

    expect(generatedCodeFromFactory.text).toBe(expectedCode)
    expect(generatedCodeFromFactory.fileName).toBe("vitest_interface.ts")
  })

  it("keeps the interface members in definition order", async () => {
    const models = modelsOf(
      [
        { name: "order_id", type: "Integer" },
        { name: "_2023", column: "2023", type: "Float" },
        { name: "status", type: "String" },
      ],
      "Ordered"
    )

    const generated = await generateCode({
      fileName: "vitest_interface.ts",
      nodes: generateInterface(models),
    })

    const members = [
      ...generated.text.matchAll(/^ {2}(?<member>\w+)\?:/gmu),
    ].map((match) => match.groups?.["member"])

    expect(members).toStrictEqual(["order_id", "_2023", "status"])
  })
})

describe("generateInterface without a root model", () => {
  it("throws the same clear error as generateQuerySchema", () => {
    expect(() =>
      generateInterface({
        A: { root: false, modelName: "A", interfaceName: "IA", fields: {} },
      })
    ).toThrow("generateInterface requires exactly one root model")
  })
})
