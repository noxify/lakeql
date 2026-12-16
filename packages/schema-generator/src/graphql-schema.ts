import { toCapitalize } from "@lakeql/helpers/string-case"
import type { JSONSchema7 } from "json-schema"

import { effectiveColumn } from "./endpoint-schema"
import type { FieldDefinition } from "./endpoint-schema"

export interface CurrentModelResponse {
  /** API name of the field. */
  name: string
  /** Effective column of the field in the data source. */
  rawFieldName: string
  interfaceType: string
  graphqlType: string
  graphqlTplType: string
  isArray: boolean
  interfaceName?: string
  nullable: boolean
  filter: boolean
}

export interface ModelResponse {
  root: boolean
  modelName: string
  interfaceName: string
  fields: Record<string, CurrentModelResponse>
}

export interface FilterFieldInput {
  name: string
  type: string
}

export interface FieldDefinitionResponse {
  graphqlType: string
  graphqlTplType: string
  interfaceType: string
  isArray?: boolean
  interfaceName?: string
  /** Whether the field has child fields that need a model of their own. */
  nested: boolean
  filter: boolean
}

/**
 * Parameters for generateModel.
 */
export interface GenerateModelProps {
  /**
   * The definition fields of this level in definition order. At the root these
   * are the declared fields followed by the derived auto-fill companions.
   */
  fields: readonly FieldDefinition[]
  /** The JSON Schema fragment of this level, keyed by effective column. */
  schema: JSONSchema7
  /** The name of the model being generated. */
  name: string
  /** The model name of the enclosing level, for nested models. */
  parent?: string
  /** Accumulated model definitions. */
  models: Record<string, ModelResponse>
  /** Whether this is the root model definition. */
  isRoot: boolean
}

/** The child definitions and schema fragment of a nested field, if it has any. */
function nestedLevel(
  field: FieldDefinition,
  fragment: JSONSchema7
): { fields: readonly FieldDefinition[]; schema: JSONSchema7 } | undefined {
  if (field.type === "Object") {
    return { fields: field.fields ?? [], schema: fragment }
  }
  if (field.type === "Array" && field.items?.type === "Object") {
    return {
      fields: field.items.fields ?? [],
      schema: fragment.items as JSONSchema7,
    }
  }
  return undefined
}

/**
 * Generates the GraphQL model definitions of one level and, recursively, of
 * its nested levels.
 *
 * Fields are visited in definition order. Each field's type information comes
 * from `schema.properties[effectiveColumn(field)]`; its `name` is the API name
 * and its effective column the raw name.
 *
 * @param props - The level's definition fields and JSON Schema fragment, the
 * model name and the accumulated models.
 * @returns The accumulated models including this level.
 * @throws {Error} When a field has no property for its effective column in the schema.
 */
export const generateModel = ({
  fields,
  schema,
  name,
  parent,
  models = {},
  isRoot = true,
}: GenerateModelProps) => {
  const nestedModels: Record<string, ModelResponse> = { ...models }
  const currentModel: Record<string, CurrentModelResponse> = {}
  // A nested model is named after its full path (`Root_Shipping_Address`),
  // so equally named fields at different levels get distinct models.
  const modelKey = isRoot ? name : `${parent}_${toCapitalize(name)}`

  for (const definition of fields) {
    const column = effectiveColumn(definition)
    const fragment = Object.hasOwn(schema.properties ?? {}, column)
      ? (schema.properties?.[column] as JSONSchema7)
      : undefined

    if (fragment === undefined) {
      throw new Error(
        `No JSON Schema property for column "${column}" of field "${definition.name}".`
      )
    }

    const field = generateFieldDefinition({
      fieldDefinition: fragment,
      fieldName: definition.name,
      parent: modelKey,
      rawFieldName: column,
    })

    currentModel[definition.name] = {
      filter: field.filter,
      graphqlTplType: field.graphqlTplType,
      graphqlType: field.graphqlType,
      interfaceName: field.interfaceName,
      interfaceType: field.interfaceType,
      isArray: field.isArray ?? false,
      name: definition.name,
      nullable: true,
      rawFieldName: column,
    }

    const level = field.nested ? nestedLevel(definition, fragment) : undefined

    if (level === undefined) {
      continue
    }

    Object.assign(
      nestedModels,
      generateModel({
        fields: level.fields,
        isRoot: false,
        models: nestedModels,
        name: definition.name,
        parent: modelKey,
        schema: level.schema,
      })
    )
  }

  // Path names are unique per path, but the capitalized segment lower-cases
  // the rest of the name, so `address` and `Address` at one level map onto one
  // name. Fail instead of letting one model silently replace the other.
  if (Object.hasOwn(nestedModels, modelKey)) {
    throw new Error(
      `Two fields generate the GraphQL type "${modelKey}"; rename one of them (field "${name}").`
    )
  }

  // Own-property definition: a root named `__proto__` must not hit the
  // prototype setter.
  Object.defineProperty(nestedModels, modelKey, {
    configurable: true,
    enumerable: true,
    value: {
      fields: currentModel,
      interfaceName: `${modelKey}Interface`,
      modelName: modelKey,
      root: isRoot,
    },
    writable: true,
  })

  return nestedModels
}

/**
 * Parameters for generateFieldDefinition.
 */
export interface GenerateFieldDefinitionProps {
  /** The API name of the field. */
  fieldName: string
  /** The effective column of the field in the data source. */
  rawFieldName: string
  /** The JSON Schema definition for this field. */
  fieldDefinition: JSONSchema7
  /** The parent model name for generating nested type references. */
  parent?: string
}

/**
 * Generates field definitions for a single model property.
 */
export const generateFieldDefinition = ({
  fieldName,
  rawFieldName,
  fieldDefinition,
  parent,
}: GenerateFieldDefinitionProps): FieldDefinitionResponse => {
  const capitalizedName = toCapitalize(fieldName)
  switch (fieldDefinition.type) {
    case "string": {
      switch (fieldDefinition.format) {
        case "date": {
          return {
            filter: true,
            graphqlTplType: "'Date'",
            graphqlType: "Date",
            interfaceType: "Date",
            nested: false,
          }
        }

        case "date-time": {
          return {
            filter: true,
            graphqlTplType: "'DateTime'",
            graphqlType: "DateTime",
            interfaceType: "Date",
            nested: false,
          }
        }
        case "decimal": {
          return {
            filter: true,
            graphqlTplType: "'Decimal'",
            graphqlType: "Decimal",
            interfaceType: "string",
            nested: false,
          }
        }
        default: {
          return {
            filter: true,
            graphqlTplType: "'String'",
            graphqlType: "String",
            interfaceType: "string",
            nested: false,
          }
        }
      }
    }

    case "number": {
      return {
        filter: true,
        graphqlTplType: "'Float'",
        graphqlType: "Float",
        interfaceType: "number",
        nested: false,
      }
    }

    case "integer": {
      if (fieldDefinition.format === "bigint") {
        return {
          filter: true,
          graphqlTplType: "'BigInt'",
          graphqlType: "BigInt",
          interfaceType: "string",
          nested: false,
        }
      }
      if (fieldDefinition.format === "uint") {
        return {
          filter: true,
          graphqlTplType: "'UnsignedInt'",
          graphqlType: "UnsignedInt",
          interfaceType: "number",
          nested: false,
        }
      }
      return {
        filter: true,
        graphqlTplType: "'Int'",
        graphqlType: "Int",
        interfaceType: "number",
        nested: false,
      }
    }

    case "boolean": {
      return {
        filter: true,
        graphqlTplType: "'Boolean'",
        graphqlType: "Boolean",
        interfaceType: "boolean",
        nested: false,
      }
    }

    case "array": {
      if ((fieldDefinition.items as JSONSchema7).type !== "object") {
        const subType = generateFieldDefinition({
          fieldDefinition: fieldDefinition.items as JSONSchema7,
          fieldName,
          rawFieldName,
        })

        return {
          filter: false,
          graphqlTplType: `['${subType.graphqlType}']`,
          graphqlType: `[${subType.graphqlType}]`,
          interfaceType: `${subType.interfaceType}[]`,
          isArray: true,
          nested: false,
        }
      }
      return {
        filter: false,
        graphqlTplType: `[${parent}_${capitalizedName}]`,
        graphqlType: `[${parent}_${capitalizedName}]`,
        interfaceName: `${parent}_${capitalizedName}Interface[]`,
        interfaceType: `${parent}_${capitalizedName}[]`,
        isArray: true,
        nested: true,
      }
    }

    case "object": {
      if (fieldDefinition.properties === undefined) {
        // An object without properties is an open JSON object (a map in the
        // `object` form), exposed as the JSONObject scalar.
        return {
          filter: false,
          graphqlTplType: "'JSONObject'",
          graphqlType: "JSONObject",
          interfaceType: "Record<string, unknown>",
          nested: false,
        }
      }
      return {
        filter: false,
        graphqlTplType: `${parent}_${capitalizedName}`,
        graphqlType: `${parent}_${capitalizedName}`,
        interfaceName: `${parent}_${capitalizedName}Interface`,
        interfaceType: `${parent}_${capitalizedName}`,
        nested: true,
      }
    }

    default: {
      return {
        filter: false,
        graphqlTplType: "Null",
        graphqlType: "Null",
        interfaceType: "null",
        nested: false,
      }
    }
  }
}
