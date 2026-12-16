import {
  access,
  arrowFunction,
  bool,
  builderCall,
  call,
  constStatement,
  fieldsFunction,
  id,
  importNames,
  methodCall,
  objectLiteral,
  parameter,
  property,
  stringLiteral,
} from "@lakeql/file-generator/ast-builders"
import type { StorageConfigProps } from "@lakeql/file-generator/config"
import {
  endpointDerivations,
  endpointImports,
} from "@lakeql/file-generator/endpoint-module"
import { autoFillCompanionNames } from "@lakeql/schema-generator/endpoint-schema"
import type {
  FieldDefinition,
  MutationConfig,
} from "@lakeql/schema-generator/endpoint-schema"
import type { ModelResponse } from "@lakeql/schema-generator/graphql-schema"
import ts from "typescript"

/**
 * Parameters for generateMutationSchema.
 */
export interface GenerateMutationSchemaProps {
  /** The model definitions keyed by model name. */
  models: Record<string, ModelResponse>
  /** The GraphQL mutation name for this table (e.g. "createTrackingUserEvents"). */
  mutationName: string
  /** The mutation pipeline configuration from the endpoint definition (false or config object). */
  mutationConfig?: false | MutationConfig
  /**
   * The `storageConfig` value emitted into `config.ts`. Required when the
   * mutation is enabled: the resolver references exactly the keys it carries.
   */
  storageConfig?: StorageConfigProps
  /** Whether validations.ts will be generated (at least one field has validations). */
  hasValidations?: boolean
  /** Optional field definitions with options (for required/nullable mapping). */
  fieldDefinitions?: FieldDefinition[]
}

/**
 * Generates the Pothos mutation schema AST for a table endpoint.
 *
 * When mutationConfig is present (not false/absent), produces a working resolver
 * that validates input (if validations exist) and calls executeWritePipeline.
 *
 * When mutationConfig is absent or false, returns an empty array (no file generated).
 *
 * When mutationConfig is undefined but models exist (legacy mode), produces the
 * input types and mutation fields with a placeholder resolver for backward compatibility.
 */
export function generateMutationSchema({
  models,
  mutationName,
  mutationConfig,
  storageConfig,
  hasValidations,
  fieldDefinitions,
}: GenerateMutationSchemaProps): ts.Node[] {
  // When mutation is absent or explicitly set to false, do NOT generate mutation-schema.ts
  if (!mutationConfig) {
    return []
  }

  const rootModel = Object.values(models).find((model) => model.root)
  if (!rootModel) {
    return []
  }

  // The definitions of every model level, so required and read-only come from
  // the field at that level, never from a same-named field elsewhere.
  const levels = buildModelLevels(rootModel, models, fieldDefinitions)

  if (!storageConfig) {
    throw new Error(
      "generateMutationSchema requires storageConfig when mutation is enabled"
    )
  }

  // Separate nested models from root model
  const nestedModels = Object.values(models).filter((model) => !model.root)

  // mutationConfig is a config object — generate a real resolver
  return [
    ...generateRealResolverImports(hasValidations),
    ...endpointDerivations(),
    ...nestedModels.map((model) =>
      generateInputType(model, models, levels.get(model.modelName))
    ),
    generateInputType(rootModel, models, levels.get(rootModel.modelName)),
    generateRealMutationFields(
      mutationName,
      rootModel,
      storageConfig,
      hasValidations
    ),
  ]
}

/** The input rules of one model level: which fields are required and which are left out. */
interface ModelLevel {
  /** Names of the fields that are required in the input (`options.required: true`). */
  required: Set<string>
  /** Names of the fields excluded from the input (DD4). */
  excluded: Set<string>
}

/**
 * Pairs every model with the field definitions of its level by walking the
 * model graph from the root: a nested field's model is the one its
 * `graphqlType` names, and its definitions are the `Object` field's `fields`
 * or the `Array` item's `fields`.
 *
 * Per level, a field is required only when `options.required` is `true`, and
 * excluded when it is `readOnly`. At the root, `autoFill` fields and their
 * companion columns (`<name>_year` / `<name>_month`) are excluded too; query
 * and interface generation never apply these rules.
 *
 * Without definitions the map is empty and every field stays required, as in
 * the legacy mode.
 */
function buildModelLevels(
  rootModel: ModelResponse,
  models: Record<string, ModelResponse>,
  fieldDefinitions?: FieldDefinition[]
): Map<string, ModelLevel> {
  const levels = new Map<string, ModelLevel>()
  if (!fieldDefinitions) {
    return levels
  }

  const visit = (
    model: ModelResponse,
    definitions: FieldDefinition[],
    isRoot: boolean
  ): void => {
    const level: ModelLevel = { required: new Set(), excluded: new Set() }
    levels.set(model.modelName, level)
    for (const definition of definitions) {
      if (definition.options?.required === true) {
        level.required.add(definition.name)
      }
      if (definition.options?.readOnly === true) {
        level.excluded.add(definition.name)
      }
      if (isRoot && definition.options?.autoFill !== undefined) {
        level.excluded.add(definition.name)
        for (const companion of autoFillCompanionNames(definition)) {
          level.excluded.add(companion)
        }
      }

      const children =
        definition.type === "Object"
          ? definition.fields
          : definition.items?.type === "Object"
            ? definition.items.fields
            : undefined
      const field = Object.hasOwn(model.fields, definition.name)
        ? model.fields[definition.name]
        : undefined
      if (children === undefined || field === undefined) {
        continue
      }
      const nestedKey = field.graphqlType
        .replace(/^\[/u, "")
        .replace(/\]$/u, "")
      const nestedModel = Object.hasOwn(models, nestedKey)
        ? models[nestedKey]
        : undefined
      if (nestedModel !== undefined && !levels.has(nestedKey)) {
        visit(nestedModel, children, false)
      }
    }
  }

  visit(rootModel, fieldDefinitions, true)
  return levels
}

/**
 * Generates all imports needed for the real mutation resolver.
 */
function generateRealResolverImports(
  hasValidations?: boolean
): ts.ImportDeclaration[] {
  const imports: ts.ImportDeclaration[] = [
    importNames("@lakeql/api/builder", ["builder"]),
    importNames("@lakeql/api/helpers", ["handleErrorResponse"]),
    importNames("./config", ["sourceConfig", "storageConfig"]),
    ...endpointImports(["toColumns"]),
  ]

  if (hasValidations) {
    imports.push(importNames("./validations", ["validationSchema"]))
  }

  return imports
}

/**
 * Generates a `builder.inputType` declaration for a model.
 */
function generateInputType(
  model: ModelResponse,
  allModels: Record<string, ModelResponse>,
  level: ModelLevel | undefined
): ts.Node {
  const inputTypeName = `${model.modelName}Input`

  const fieldProperties = Object.values(model.fields)
    .filter((field) => !(level?.excluded.has(field.name) ?? false))
    .map((field) =>
      generateInputField(
        field,
        allModels,
        // Without definitions (legacy mode) every field stays required.
        level === undefined ? true : level.required.has(field.name)
      )
    )

  return constStatement(
    inputTypeName,
    builderCall("inputType", [
      stringLiteral(inputTypeName),
      objectLiteral([property("fields", fieldsFunction(fieldProperties))]),
    ])
  )
}

/**
 * The scalars without a shorthand method on the Pothos input builder
 * (`t.int()`): their input is `t.field({ type: "<Scalar>" })`.
 */
const CUSTOM_SCALAR_INPUTS: ReadonlySet<string> = new Set([
  "BigInt",
  "UnsignedInt",
  "Decimal",
])
/**
 * Maps a field from the model to the appropriate Pothos input field call.
 */
function generateInputField(
  field: {
    name: string
    graphqlType: string
    isArray: boolean
  },
  allModels: Record<string, ModelResponse>,
  isRequired: boolean
): ts.PropertyAssignment {
  const requiredOption = property("required", bool(isRequired))

  if (field.isArray) {
    const innerType = field.graphqlType.replace(/^\[/u, "").replace(/\]$/u, "")

    if (CUSTOM_SCALAR_INPUTS.has(innerType)) {
      return property(
        field.name,
        methodCall("t", "field", [
          objectLiteral(
            [
              property(
                "type",
                ts.factory.createArrayLiteralExpression([
                  ts.factory.createStringLiteral(innerType),
                ])
              ),
              requiredOption,
            ],
            false
          ),
        ])
      )
    }
    const primitiveListMethod = getPrimitiveListMethod(innerType)
    if (primitiveListMethod) {
      return property(
        field.name,
        methodCall("t", primitiveListMethod, [
          objectLiteral([requiredOption], false),
        ])
      )
    }

    const nestedInputTypeName = `${innerType}Input`
    return property(
      field.name,
      methodCall("t", "field", [
        objectLiteral(
          [
            property(
              "type",
              ts.factory.createArrayLiteralExpression([id(nestedInputTypeName)])
            ),
            requiredOption,
          ],
          false
        ),
      ])
    )
  }

  if (CUSTOM_SCALAR_INPUTS.has(field.graphqlType)) {
    return property(
      field.name,
      methodCall("t", "field", [
        objectLiteral(
          [
            property("type", ts.factory.createStringLiteral(field.graphqlType)),
            requiredOption,
          ],
          false
        ),
      ])
    )
  }
  const primitiveMethod = getPrimitiveMethod(field.graphqlType)
  if (primitiveMethod) {
    return property(
      field.name,
      methodCall("t", primitiveMethod, [objectLiteral([requiredOption], false)])
    )
  }

  const isNestedModel = Object.keys(allModels).includes(field.graphqlType)
  if (isNestedModel) {
    const nestedInputTypeName = `${field.graphqlType}Input`
    return property(
      field.name,
      methodCall("t", "field", [
        objectLiteral(
          [property("type", id(nestedInputTypeName)), requiredOption],
          false
        ),
      ])
    )
  }

  return property(
    field.name,
    methodCall("t", "string", [objectLiteral([requiredOption], false)])
  )
}

function getPrimitiveMethod(graphqlType: string): string | undefined {
  switch (graphqlType) {
    case "String": {
      return "string"
    }
    case "Int": {
      return "int"
    }
    case "Float": {
      return "float"
    }
    case "Boolean": {
      return "boolean"
    }
    default: {
      return undefined
    }
  }
}

function getPrimitiveListMethod(innerType: string): string | undefined {
  switch (innerType) {
    case "String": {
      return "stringList"
    }
    case "Int": {
      return "intList"
    }
    case "Float": {
      return "floatList"
    }
    case "Boolean": {
      return "booleanList"
    }
    default: {
      return undefined
    }
  }
}

/**
 * Requires BOTH a logged-in user and a passing write rule via `$all`, so a
 * mutation is denied without a matching Mutation permission rule.
 */
function createWriteAuthScopes(): ts.ObjectLiteralExpression {
  return objectLiteral([
    property(
      "$all",
      objectLiteral([
        property("authorized", bool(true)),
        property(
          "writePermission",
          objectLiteral([
            property("dataSource", access("sourceConfig", "dataSource")),
            property("tableName", access("sourceConfig", "tableName")),
            property("catalog", access("sourceConfig", "catalog")),
            property("schema", access("sourceConfig", "schema")),
          ])
        ),
      ])
    ),
  ])
}
/**
 * Generates the `builder.mutationFields` call with a real resolver
 * that validates input and calls executeWritePipeline.
 */
function generateRealMutationFields(
  mutationName: string,
  rootModel: ModelResponse,
  storageConfig: StorageConfigProps,
  hasValidations?: boolean
): ts.Node {
  const rootInputTypeName = `${rootModel.modelName}Input`

  // Build resolver body statements
  const resolverStatements: ts.Statement[] = []

  // If validations exist, validate each record in the batch:
  // input.forEach((record) => validationSchema.parse(record))
  if (hasValidations) {
    resolverStatements.push(
      ts.factory.createExpressionStatement(
        methodCall("input", "forEach", [
          arrowFunction(
            [parameter("record")],
            methodCall("validationSchema", "parse", [id("record")])
          ),
        ])
      )
    )
  }

  // const writeStrategy = context.getWriteStrategy(sourceConfig.dataSource)
  resolverStatements.push(
    ts.factory.createVariableStatement(
      undefined,
      ts.factory.createVariableDeclarationList(
        [
          ts.factory.createVariableDeclaration(
            id("writeStrategy"),
            undefined,
            undefined,
            call(access(id("context"), "getWriteStrategy"), [
              access("sourceConfig", "dataSource"),
            ])
          ),
        ],
        ts.NodeFlags.Const
      )
    )
  )

  // config: { table: {...}, writeMethod, loadStrategy, basePath?, partitioning?, autoFillFields? }
  const configProperties: ts.PropertyAssignment[] = [
    property(
      "table",
      objectLiteral(
        [
          property("catalog", access("sourceConfig", "catalog")),
          property("schema", access("sourceConfig", "schema")),
          property("tableName", access("sourceConfig", "tableName")),
        ],
        false
      )
    ),
    property("writeMethod", access("storageConfig", "writeMethod")),
    property("loadStrategy", access("storageConfig", "loadStrategy")),
  ]

  // Mirror the storageConfig shape emitted by generateConfig: only reference
  // keys that were actually written to storageConfig.
  if (storageConfig.basePath !== undefined) {
    configProperties.push(
      property("basePath", access("storageConfig", "basePath"))
    )
  }
  if (storageConfig.partitioning !== undefined) {
    configProperties.push(
      property("partitioning", access("storageConfig", "partitioning"))
    )
  }
  // Forward autoFillFields only when the storageConfig actually carries them.
  if (storageConfig.autoFillFields && storageConfig.autoFillFields.length > 0) {
    configProperties.push(
      property("autoFillFields", access("storageConfig", "autoFillFields"))
    )
  }

  // await writeStrategy.write({ records: input.map(toColumns), schema: jsonSchema, config: {...} })
  const writeCall = ts.factory.createAwaitExpression(
    methodCall("writeStrategy", "write", [
      objectLiteral([
        property(
          "records",
          methodCall("input", "map", [
            arrowFunction(
              [parameter("record")],
              call(id("toColumns"), [id("record"), id("fields")])
            ),
          ])
        ),
        property("schema", id("jsonSchema")),
        property("config", objectLiteral(configProperties)),
      ]),
    ])
  )

  // try { await writeStrategy.write(...) } catch (error) { handleErrorResponse(error) }
  // maps DataSourceError to GraphQLError exactly like the query resolver.
  resolverStatements.push(
    ts.factory.createTryStatement(
      ts.factory.createBlock(
        [ts.factory.createExpressionStatement(writeCall)],
        true
      ),
      ts.factory.createCatchClause(
        ts.factory.createVariableDeclaration(id("error")),
        ts.factory.createBlock(
          [
            ts.factory.createExpressionStatement(
              call(id("handleErrorResponse"), [id("error")])
            ),
          ],
          true
        )
      ),
      undefined
    )
  )

  // return true
  // oxlint-disable-next-line unicorn/prefer-single-call
  resolverStatements.push(
    ts.factory.createReturnStatement(ts.factory.createTrue())
  )

  const resolverBody = ts.factory.createBlock(resolverStatements, true)

  const resolver = arrowFunction(
    [
      parameter("_root"),
      ts.factory.createParameterDeclaration(
        undefined,
        undefined,
        ts.factory.createObjectBindingPattern([
          ts.factory.createBindingElement(
            undefined,
            undefined,
            ts.factory.createIdentifier("input")
          ),
        ])
      ),
      parameter("context"),
    ],
    resolverBody,
    { async: true }
  )

  const inputArg = methodCall("t", "arg", [
    objectLiteral(
      [
        property(
          "type",
          ts.factory.createArrayLiteralExpression([id(rootInputTypeName)])
        ),
        property("required", bool(true)),
      ],
      false
    ),
  ])

  const mutationField = property(
    mutationName,
    methodCall("t", "boolean", [
      objectLiteral([
        property("args", objectLiteral([property("input", inputArg)], false)),
        property("authScopes", createWriteAuthScopes()),
        property("resolve", resolver),
      ]),
    ])
  )

  return ts.factory.createExpressionStatement(
    builderCall("mutationFields", [fieldsFunction([mutationField])])
  )
}
