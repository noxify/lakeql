// oxlint-disable vitest/max-expects
import type { FieldDefinition } from "@lakeql/schema-generator/endpoint-schema"
import { generateModel } from "@lakeql/schema-generator/graphql-schema"
import type { ModelResponse } from "@lakeql/schema-generator/graphql-schema"
import { generateJsonSchemaFromFields } from "@lakeql/schema-generator/json-schema"
import ts from "typescript"
import { describe, expect, it } from "vitest"

import { generateMutationSchema } from "@/pipeline/mutation-schema"
import type { GenerateMutationSchemaProps } from "@/pipeline/mutation-schema"
import { buildStorageConfig } from "@/pipeline/storage-config"

/** Calls generateMutationSchema with the storageConfig derived the way generate.ts derives it. */
function generate(
  props: Omit<GenerateMutationSchemaProps, "storageConfig">
): ts.Node[] {
  return generateMutationSchema({
    ...props,
    storageConfig: props.mutationConfig
      ? buildStorageConfig(props.mutationConfig, props.fieldDefinitions ?? [])
      : undefined,
  })
}

/**
 * Helper to print AST nodes to a string for assertion.
 */
function printNodes(nodes: ts.Node[]): string {
  const printer = ts.createPrinter({
    newLine: ts.NewLineKind.LineFeed,
    omitTrailingSemicolon: true,
  })
  const sourceFile = ts.createSourceFile(
    "test.ts",
    "",
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS
  )
  return nodes
    .map((node) => printer.printNode(ts.EmitHint.Unspecified, node, sourceFile))
    .join("\n\n")
}

describe(generateMutationSchema, () => {
  it("returns empty array when mutationConfig is undefined (no legacy mode)", () => {
    const models: Record<string, ModelResponse> = {
      Tracking_UserEvents: {
        root: true,
        modelName: "Tracking_UserEvents",
        interfaceName: "Tracking_UserEventsInterface",
        fields: {
          event_id: {
            name: "event_id",
            rawFieldName: "event_id",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
          user_count: {
            name: "user_count",
            rawFieldName: "user_count",
            interfaceType: "number",
            graphqlType: "Int",
            graphqlTplType: "'Int'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTrackingUserEvents",
    })

    expect(result).toStrictEqual([])
  })

  it("generates separate input types for nested Object fields", () => {
    const models: Record<string, ModelResponse> = {
      Tracking_UserEvents_Metadata: {
        root: false,
        modelName: "Tracking_UserEvents_Metadata",
        interfaceName: "Tracking_UserEvents_MetadataInterface",
        fields: {
          source: {
            name: "source",
            rawFieldName: "source",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
          version: {
            name: "version",
            rawFieldName: "version",
            interfaceType: "number",
            graphqlType: "Float",
            graphqlTplType: "'Float'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
      Tracking_UserEvents: {
        root: true,
        modelName: "Tracking_UserEvents",
        interfaceName: "Tracking_UserEventsInterface",
        fields: {
          event_id: {
            name: "event_id",
            rawFieldName: "event_id",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
          metadata: {
            name: "metadata",
            rawFieldName: "metadata",
            interfaceType: "Tracking_UserEvents_Metadata",
            graphqlType: "Tracking_UserEvents_Metadata",
            graphqlTplType: "Tracking_UserEvents_Metadata",
            isArray: false,
            interfaceName: "Tracking_UserEvents_MetadataInterface",
            nullable: true,
            filter: false,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTrackingUserEvents",
      mutationConfig: {
        loadStrategy: "full_load",
        basePath: "test/path",
      },
    })

    const output = printNodes(result)

    expect(output).toContain(
      'builder.inputType("Tracking_UserEvents_MetadataInput"'
    )

    const nestedPos = output.indexOf("Tracking_UserEvents_MetadataInput")
    const rootPos = output.indexOf(
      'builder.inputType("Tracking_UserEventsInput"'
    )
    expect(nestedPos).toBeLessThan(rootPos)

    expect(output).toContain("Tracking_UserEvents_MetadataInput")
    expect(output).toContain("t.field(")
  })

  it("generates list type for Array fields with primitive elements", () => {
    const models: Record<string, ModelResponse> = {
      Tracking_UserEvents: {
        root: true,
        modelName: "Tracking_UserEvents",
        interfaceName: "Tracking_UserEventsInterface",
        fields: {
          tags: {
            name: "tags",
            rawFieldName: "tags",
            interfaceType: "string[]",
            graphqlType: "[String]",
            graphqlTplType: "['String']",
            isArray: true,
            nullable: true,
            filter: false,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTrackingUserEvents",
      mutationConfig: {
        loadStrategy: "full_load",
        basePath: "test/path",
      },
    })

    const output = printNodes(result)

    expect(output).toContain("t.stringList(")
  })

  it("generates list type for Array fields with Object elements", () => {
    const models: Record<string, ModelResponse> = {
      Tracking_UserEvents_Dimensions: {
        root: false,
        modelName: "Tracking_UserEvents_Dimensions",
        interfaceName: "Tracking_UserEvents_DimensionsInterface",
        fields: {
          key: {
            name: "key",
            rawFieldName: "key",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
          value: {
            name: "value",
            rawFieldName: "value",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
      Tracking_UserEvents: {
        root: true,
        modelName: "Tracking_UserEvents",
        interfaceName: "Tracking_UserEventsInterface",
        fields: {
          dimensions: {
            name: "dimensions",
            rawFieldName: "dimensions",
            interfaceType: "Tracking_UserEvents_Dimensions[]",
            graphqlType: "[Tracking_UserEvents_Dimensions]",
            graphqlTplType: "[Tracking_UserEvents_Dimensions]",
            isArray: true,
            interfaceName: "Tracking_UserEvents_DimensionsInterface[]",
            nullable: true,
            filter: false,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTrackingUserEvents",
      mutationConfig: {
        loadStrategy: "full_load",
        basePath: "test/path",
      },
    })

    const output = printNodes(result)

    expect(output).toContain(
      'builder.inputType("Tracking_UserEvents_DimensionsInput"'
    )
    expect(output).toContain("Tracking_UserEvents_DimensionsInput")
    expect(output).toContain("t.field(")
  })

  it("returns empty array when no root model exists", () => {
    const models: Record<string, ModelResponse> = {}

    const result = generate({
      models,
      mutationName: "createSomething",
      mutationConfig: {
        loadStrategy: "full_load",
        basePath: "test/path",
      },
    })

    expect(result).toStrictEqual([])
  })

  it("generates Boolean resolver return type", () => {
    const models: Record<string, ModelResponse> = {
      Test_Model: {
        root: true,
        modelName: "Test_Model",
        interfaceName: "Test_ModelInterface",
        fields: {
          id: {
            name: "id",
            rawFieldName: "id",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTestModel",
      mutationConfig: {
        loadStrategy: "full_load",
        basePath: "test/path",
      },
    })

    const output = printNodes(result)

    expect(output).toContain("t.boolean(")
    expect(output).toContain("t.arg(")
    expect(output).toContain("Test_ModelInput")
    // The input arg is an array type [<Model>Input!]! so a batch of records
    // can be written in a single mutation.
    expect(output).toContain("type: [Test_ModelInput]")
  })

  it("returns empty array when mutationConfig is false", () => {
    const models: Record<string, ModelResponse> = {
      Test_Model: {
        root: true,
        modelName: "Test_Model",
        interfaceName: "Test_ModelInterface",
        fields: {
          id: {
            name: "id",
            rawFieldName: "id",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTestModel",
      mutationConfig: false,
    })

    expect(result).toStrictEqual([])
  })

  it("generates a resolver that writes via context.getWriteStrategy", () => {
    const models: Record<string, ModelResponse> = {
      Test_Model: {
        root: true,
        modelName: "Test_Model",
        interfaceName: "Test_ModelInterface",
        fields: {
          id: {
            name: "id",
            rawFieldName: "id",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTestModel",
      mutationConfig: {
        loadStrategy: "full_load",
        basePath: "warehouse/test/data",
      },
    })

    const output = printNodes(result)

    // Imports: sourceConfig + storageConfig from ./config; no stale imports
    expect(output).toContain('import { builder } from "@lakeql/api/builder"')
    expect(output).toContain(
      'import { sourceConfig, storageConfig } from "./config"'
    )
    expect(output).toContain('import definition from "./endpoint"')
    expect(output).toContain(
      'import { endpointFieldMap, endpointJsonSchema, toColumns } from "@lakeql/endpoint"'
    )
    expect(output).not.toContain("json-schema.json")
    expect(output).toContain(
      "const jsonSchema = endpointJsonSchema(definition)"
    )
    expect(output).toContain("const fields = endpointFieldMap(definition)")
    expect(output).not.toContain("@lakeql/trino-client")
    expect(output).not.toContain("TrinoClient")
    expect(output).not.toContain("executeWritePipeline")
    expect(output).not.toContain('"~/env"')
    expect(output).not.toContain("hiveConfig")
    expect(output).not.toContain("HIVE_")

    // Resolver resolves the write strategy from the context and writes
    expect(output).toContain(
      "context.getWriteStrategy(sourceConfig.dataSource)"
    )
    expect(output).toContain("writeStrategy.write")
    expect(output).toMatch(
      /records: input\.map\(\(?record\)? => toColumns\(record, fields\)\)/u
    )
    expect(output).toContain("schema: jsonSchema")

    // The input arg is an array type so the resolver receives a batch of records
    expect(output).toContain("type: [Test_ModelInput]")

    // Write config is built from sourceConfig + storageConfig
    expect(output).toContain("sourceConfig.catalog")
    expect(output).toContain("sourceConfig.schema")
    expect(output).toContain("sourceConfig.tableName")
    expect(output).toContain("storageConfig.loadStrategy")
    expect(output).toContain("storageConfig.basePath")

    // Should NOT import validationSchema when hasValidations is not set
    expect(output).not.toContain("validationSchema")

    // Should still have input types and mutationFields
    expect(output).toContain("Test_ModelInput")
    expect(output).toContain("builder.mutationFields")
    expect(output).toContain("return true")
  })

  it("emits partitioning in the write config only when configured", () => {
    const models: Record<string, ModelResponse> = {
      Test_Model: {
        root: true,
        modelName: "Test_Model",
        interfaceName: "Test_ModelInterface",
        fields: {
          id: {
            name: "id",
            rawFieldName: "id",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
    }

    const withoutPartitioning = printNodes(
      generate({
        models,
        mutationName: "createTestModel",
        mutationConfig: {
          loadStrategy: "full_load",
          basePath: "warehouse/test/data",
        },
      })
    )
    expect(withoutPartitioning).not.toContain("storageConfig.partitioning")

    const withPartitioning = printNodes(
      generate({
        models,
        mutationName: "createTestModel",
        mutationConfig: {
          loadStrategy: "full_load_append",
          basePath: "warehouse/test/data",
          partitioning: "event_date:year/event_date:month/event_date:day",
        },
        fieldDefinitions: [{ name: "event_date", type: "DateTime" }],
      })
    )
    expect(withPartitioning).toContain("storageConfig.partitioning")
    expect(withPartitioning).not.toContain("partitioningFormat")
  })

  it("imports validationSchema when hasValidations is true", () => {
    const models: Record<string, ModelResponse> = {
      Test_Model: {
        root: true,
        modelName: "Test_Model",
        interfaceName: "Test_ModelInterface",
        fields: {
          email: {
            name: "email",
            rawFieldName: "email",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTestModel",
      mutationConfig: {
        loadStrategy: "append",
        basePath: "warehouse/test/data",
      },
      hasValidations: true,
    })

    const output = printNodes(result)

    // Should import validationSchema
    expect(output).toContain('import { validationSchema } from "./validations"')

    // Should validate each record in the batch (input is an array)
    expect(output).toContain("input.forEach(")
    expect(output).toContain("validationSchema.parse(record)")
    expect(output).not.toContain("validationSchema.parse(input)")
  })

  it("uses the configured loadStrategy in the generated resolver", () => {
    const models: Record<string, ModelResponse> = {
      Test_Model: {
        root: true,
        modelName: "Test_Model",
        interfaceName: "Test_ModelInterface",
        fields: {
          id: {
            name: "id",
            rawFieldName: "id",
            interfaceType: "string",
            graphqlType: "String",
            graphqlTplType: "'String'",
            isArray: false,
            nullable: true,
            filter: true,
          },
        },
      },
    }

    const result = generate({
      models,
      mutationName: "createTestModel",
      mutationConfig: {
        loadStrategy: "full_load_append",
        basePath: "my/custom/path",
      },
    })

    const output = printNodes(result)

    // loadStrategy and basePath now come from storageConfig at runtime, not hardcoded
    expect(output).toContain("storageConfig.loadStrategy")
    expect(output).toContain("storageConfig.basePath")
  })
})

/** Models generated the way generate.ts builds them. */
function modelsFor(
  definitions: FieldDefinition[]
): Record<string, ModelResponse> {
  return generateModel({
    fields: definitions,
    isRoot: true,
    models: {},
    name: "Shop_Orders",
    schema: generateJsonSchemaFromFields(definitions),
  })
}

/** One printed `builder.inputType(...)` declaration (declarations are separated by a blank line). */
function inputTypeBody(printed: string, inputTypeName: string): string {
  const start = printed.indexOf(`builder.inputType("${inputTypeName}"`)
  if (start === -1) {
    throw new Error(`No input type ${inputTypeName} in the output`)
  }
  const end = printed.indexOf("\n\n", start)
  return printed.slice(start, end === -1 ? undefined : end)
}

describe("generateMutationSchema - required and read-only per level", () => {
  const fields: FieldDefinition[] = [
    { name: "order_id", type: "Integer", options: { required: true } },
    // Same name as a nested field below, required only here.
    { name: "label", type: "String", options: { required: true } },
    // Same name as a nested field below, read-only only here.
    { name: "note", type: "String", options: { readOnly: true } },
    {
      name: "meta",
      type: "Object",
      fields: [
        { name: "label", type: "String" },
        { name: "note", type: "String" },
        { name: "code", type: "String", options: { required: true } },
        { name: "secret", type: "String", options: { readOnly: true } },
      ],
    },
    {
      name: "items",
      type: "Array",
      items: {
        type: "Object",
        fields: [
          { name: "sku", type: "String" },
          { name: "qty", type: "Integer", options: { required: true } },
        ],
      },
    },
  ]

  function output(): string {
    return printNodes(
      generate({
        models: modelsFor(fields),
        mutationName: "createShopOrders",
        mutationConfig: { loadStrategy: "append", basePath: "shop/orders" },
        fieldDefinitions: fields,
      })
    )
  }

  it("makes nested fields optional unless options.required is set at that level", () => {
    const meta = inputTypeBody(output(), "Shop_Orders_MetaInput")
    expect(meta).toContain("label: t.string({ required: false })")
    expect(meta).toContain("code: t.string({ required: true })")

    const items = inputTypeBody(output(), "Shop_Orders_ItemsInput")
    expect(items).toContain("sku: t.string({ required: false })")
    expect(items).toContain("qty: t.int({ required: true })")
  })

  it("keeps the root rules at the root", () => {
    const root = inputTypeBody(output(), "Shop_OrdersInput")
    expect(root).toContain("order_id: t.int({ required: true })")
    expect(root).toContain("label: t.string({ required: true })")
    expect(root).not.toContain("note:")
  })

  it("applies readOnly per level, not by name across levels", () => {
    const meta = inputTypeBody(output(), "Shop_Orders_MetaInput")
    expect(meta).toContain("note: t.string({ required: false })")
    expect(meta).not.toContain("secret:")
  })
})

describe("generated mutation field authorization and error mapping", () => {
  const models: Record<string, ModelResponse> = {
    Shop_Orders: {
      root: true,
      modelName: "Shop_Orders",
      interfaceName: "Shop_OrdersInterface",
      fields: {
        id: {
          name: "id",
          rawFieldName: "id",
          interfaceType: "string",
          graphqlType: "String",
          graphqlTplType: "'String'",
          isArray: false,
          nullable: true,
          filter: false,
        },
      },
    },
  }
  const output = () =>
    printNodes(
      generate({
        models,
        mutationName: "createShopOrders",
        mutationConfig: { loadStrategy: "full_load", basePath: "test/path" },
      })
    )

  it("requires login and write permission via $all", () => {
    const code = output()
    expect(code).toContain("authScopes: {")
    expect(code).toContain("$all: {")
    expect(code).toContain("authorized: true")
    expect(code).toContain("writePermission: {")
    expect(code).toContain("dataSource: sourceConfig.dataSource")
    expect(code).toContain("tableName: sourceConfig.tableName")
  })

  it("maps write errors through handleErrorResponse like queries", () => {
    const code = output()
    expect(code).toContain("handleErrorResponse")
    expect(code).toMatch(/try \{\s*await writeStrategy\.write/u)
    expect(code).toMatch(/catch \(error\) \{\s*handleErrorResponse\(error\)/u)
  })
})
describe("generateMutationSchema - BigInt and UnsignedInteger inputs", () => {
  const fields: FieldDefinition[] = [
    { name: "id", type: "BigInt", options: { required: true } },
    { name: "count", type: "UnsignedInteger" },
    { name: "ids", type: "Array", items: { type: "BigInt" } },
    { name: "counts", type: "Array", items: { type: "UnsignedInteger" } },
    { name: "plain", type: "Integer" },
  ]
  const output = printNodes(
    generate({
      models: modelsFor(fields),
      mutationName: "createShopOrders",
      mutationConfig: { loadStrategy: "append", basePath: "shop/orders" },
      fieldDefinitions: fields,
    })
  )
  const root = inputTypeBody(output, "Shop_OrdersInput")

  it("uses the BigInt and UnsignedInt scalars for scalar fields", () => {
    expect(root).toContain('id: t.field({ type: "BigInt", required: true })')
    expect(root).toContain(
      'count: t.field({ type: "UnsignedInt", required: false })'
    )
  })

  it("uses the scalars for lists", () => {
    expect(root).toContain(
      'ids: t.field({ type: ["BigInt"], required: false })'
    )
    expect(root).toContain(
      'counts: t.field({ type: ["UnsignedInt"], required: false })'
    )
  })

  it("keeps Int on the shorthand method", () => {
    expect(root).toContain("plain: t.int({ required: false })")
  })
})
describe("generateMutationSchema - Decimal inputs", () => {
  const decimal = { precision: 10, scale: 2 }
  const fields: FieldDefinition[] = [
    { name: "price", type: "Decimal", options: { required: true, ...decimal } },
    { name: "tax", type: "Decimal", options: decimal },
    {
      name: "prices",
      type: "Array",
      items: { type: "Decimal", options: decimal },
    },
    { name: "ratio", type: "Float" },
  ]
  const output = printNodes(
    generate({
      models: modelsFor(fields),
      mutationName: "createShopOrders",
      mutationConfig: { loadStrategy: "append", basePath: "shop/orders" },
      fieldDefinitions: fields,
    })
  )
  const root = inputTypeBody(output, "Shop_OrdersInput")

  it("uses the Decimal scalar for scalar fields, required or not", () => {
    expect(root).toContain(
      'price: t.field({ type: "Decimal", required: true })'
    )
    expect(root).toContain('tax: t.field({ type: "Decimal", required: false })')
  })

  it("uses the Decimal scalar for lists", () => {
    expect(root).toContain(
      'prices: t.field({ type: ["Decimal"], required: false })'
    )
  })

  it("keeps Float on the shorthand method", () => {
    expect(root).toContain("ratio: t.float({ required: false })")
  })
})
