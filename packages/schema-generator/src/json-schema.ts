import { isObject } from "@lakeql/helpers/object-helper"
import type { JSONType } from "json-column-parser/lib/common/types/type.common"
import type { JSONSchema7, JSONSchema7Definition } from "json-schema"

import { effectiveColumn } from "./endpoint-schema"
import type {
  ArrayItemDefinition,
  FieldDefinition,
  PrimitiveType,
} from "./endpoint-schema"

// this regular expression removes everything but a-zA-Z
// we need this to convert `timestamp(3)` to `timestamp`
// or `decimal(3,10)` to `decimal`
const replaceExpression = /[^a-zA-Z]/gu

/**
 * Builds the JSON Schema of a table from its parsed database column types.
 *
 * A `decimal` column becomes `{ type: "string", format: "decimal" }` without
 * `precision` and `scale` (the parameters are cut from the type text). That
 * output is for **read schemas** only: `jsonSchemaToColumns` and the Parquet
 * write path reject it for writing. Write schemas are built from the endpoint
 * fields (`generateJsonSchemaFromFields`), which carry the options.
 *
 * @param parsedColumns - The parsed column types keyed by column name.
 * @returns The JSON Schema of the table.
 */
export function generateJsonSchema(parsedColumns: Record<string, JSONType>) {
  const jsonSchema: JSONSchema7 = {
    $schema: "https://json-schema.org/draft-07/schema#",
    ...handleObject(parsedColumns),
    additionalProperties: false,
  }

  return jsonSchema
}

function handlePrimitive(columnType: JSONType): JSONSchema7Definition {
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  const normalizedColumnType = columnType
    .toString()
    .replaceAll(replaceExpression, "")

  switch (normalizedColumnType) {
    case "varchar": {
      return {
        type: "string",
      }
    }
    case "decimal": {
      // Read schemas only: precision and scale are not known here.
      return {
        type: "string",
        format: "decimal",
      }
    }
    case "double":
    case "float": {
      return {
        type: "number",
      }
    }

    case "integer": {
      return {
        type: "integer",
      }
    }
    case "bigint": {
      return {
        format: "bigint",
        type: "integer",
      }
    }

    case "boolean": {
      return {
        type: "boolean",
      }
    }

    case "timestamp": {
      return {
        format: "date-time",
        type: "string",
      }
    }

    case "date": {
      return {
        format: "date",
        type: "string",
      }
    }

    default: {
      // fallback

      throw new Error(`Type ${normalizedColumnType.toString()} is unknown.`)
    }
  }
}

function handleArray(columnType: JSONType[]): JSONSchema7Definition {
  /**
   * We currently support the following cases
   * * array of primitives (string/number/boolean/datetime/etc.)
   * * array of object
   *
   * If you have the usecase that you need support for "array of array of X"
   * feel free to raise an issue :)
   */

  if (columnType.length > 1) {
    throw new Error(
      "We expect that an array has only one element ( e.g. a primitive like `varchar` or an object like `row()`."
    )
  }

  if (Array.isArray(columnType[0])) {
    throw new TypeError(
      `We currently do not support 'array of array'. Feel free to raise an issue.`
    )
  }

  if (typeof columnType[0] === "string") {
    // array of primitive
    return {
      items: handlePrimitive(columnType[0]),
      type: "array",
    }
  } else if (isObject(columnType[0])) {
    return {
      items: handleObject(columnType[0] as Record<string, JSONType>),
      type: "array",
    }
  }
  throw new Error("Unexpected case in `json-generator.handleArray`")
}

function handleObject(columns: Record<string, JSONType>): JSONSchema7 {
  const schema: JSONSchema7 = {
    additionalProperties: false,
    properties: {},
    type: "object",
  }

  // Own-property definition: a column named `__proto__` must not hit the
  // prototype setter.
  const setProperty = (name: string, value: JSONSchema7Definition) => {
    Object.defineProperty(schema.properties, name, {
      configurable: true,
      enumerable: true,
      value,
      writable: true,
    })
  }

  for (const [columnName, columnType] of Object.entries(columns)) {
    if (typeof columnType === "string") {
      setProperty(columnName, handlePrimitive(columnType))
    }

    if (Array.isArray(columnType)) {
      setProperty(columnName, handleArray(columnType))
    }

    if (isObject(columnType)) {
      setProperty(
        columnName,
        handleObject(columnType as Record<string, JSONType>)
      )
    }
  }

  return schema
}

// --- FieldDefinition-based JSON Schema generation ---

/** A JSON Schema of a decimal string with its parameters. */
type DecimalJsonSchema = JSONSchema7 & { precision?: number; scale?: number }
/**
 * Maps a PrimitiveType to its corresponding JSON Schema property. `options`
 * carry the `precision` and `scale` of a `Decimal`.
 */
function fieldPrimitiveToJsonSchema(
  primitiveType: PrimitiveType,
  options?: { precision?: number; scale?: number }
): JSONSchema7Definition {
  switch (primitiveType) {
    case "String": {
      return { type: "string" }
    }
    case "Integer": {
      return { type: "integer" }
    }
    case "BigInt": {
      return { type: "integer", format: "bigint" }
    }
    case "UnsignedInteger": {
      return { type: "integer", format: "uint", minimum: 0 }
    }
    case "Float": {
      return { type: "number" }
    }
    case "Decimal": {
      const schema: DecimalJsonSchema = { type: "string", format: "decimal" }
      if (options?.precision !== undefined && options.scale !== undefined) {
        schema.precision = options.precision
        schema.scale = options.scale
      }
      return schema
    }
    case "Boolean": {
      return { type: "boolean" }
    }
    case "Date": {
      return { type: "string", format: "date" }
    }
    case "DateTime": {
      return { type: "string", format: "date-time" }
    }
    default: {
      return { type: "string" }
    }
  }
}

/**
 * Converts an ArrayItemDefinition to a JSON Schema property for the `items` field.
 */
function fieldArrayItemToJsonSchema(
  item: ArrayItemDefinition
): JSONSchema7Definition {
  if (item.type === "Object" && item.fields) {
    return {
      type: "object",
      properties: fieldDefinitionsToProperties(item.fields),
      additionalProperties: false,
    }
  }
  return fieldPrimitiveToJsonSchema(item.type as PrimitiveType, item.options)
}

/**
 * Converts a single FieldDefinition to a JSON Schema property.
 */
function fieldDefinitionToJsonSchema(
  field: FieldDefinition
): JSONSchema7Definition {
  switch (field.type) {
    case "Object": {
      return {
        type: "object",
        properties: fieldDefinitionsToProperties(field.fields ?? []),
        additionalProperties: false,
      }
    }
    case "Array": {
      if (field.map === true && field.options?.mapFormat === "object") {
        // A map in the `object` form is one open JSON object (no properties).
        return { type: "object", additionalProperties: true }
      }
      return {
        type: "array",
        items: field.items
          ? fieldArrayItemToJsonSchema(field.items)
          : { type: "string" },
      }
    }
    default: {
      return fieldPrimitiveToJsonSchema(field.type, field.options)
    }
  }
}

/**
 * Defines an own enumerable property. A plain assignment of the key
 * `__proto__` would set the prototype and the property would silently vanish;
 * a column may legally have that name.
 */
function setOwnProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown
): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  })
}

/**
 * Converts an array of FieldDefinitions to a JSON Schema `properties` object,
 * keyed by the effective column of each field (`column ?? name`).
 */
function fieldDefinitionsToProperties(
  fields: FieldDefinition[]
): Record<string, JSONSchema7Definition> {
  const properties: Record<string, JSONSchema7Definition> = {}
  for (const field of fields) {
    setOwnProperty(
      properties,
      effectiveColumn(field),
      fieldDefinitionToJsonSchema(field)
    )
  }
  return properties
}

/**
 * Converts an array of FieldDefinitions to a complete JSON Schema Draft-07 document.
 *
 * The root schema has `$schema`, `type: "object"`, `properties`, and `additionalProperties: false`.
 * `properties` is keyed by the effective column of each field, at every level.
 * Each field is recursively mapped according to the type mapping rules:
 * - String → {type: "string"}
 * - Integer → {type: "integer"}
 * - BigInt → {type: "integer", format: "bigint"}
 * - UnsignedInteger → {type: "integer", format: "uint", minimum: 0}
 * - Float → {type: "number"}
 * - Decimal → {type: "string", format: "decimal", precision, scale} (the two
 *   keys only when the field sets both)
 * - Boolean → {type: "boolean"}
 * - Date → {type: "string", format: "date"}
 * - DateTime → {type: "string", format: "date-time"}
 * - Object → {type: "object", properties: {...}, additionalProperties: false}
 * - Array (primitive) → {type: "array", items: {primitive schema}}
 * - Array (object) → {type: "array", items: {type: "object", properties: {...}, additionalProperties: false}}
 * - Map with `options.mapFormat` "object" → {type: "object", additionalProperties: true}
 */
export function generateJsonSchemaFromFields(
  fields: FieldDefinition[]
): JSONSchema7 {
  return {
    $schema: "https://json-schema.org/draft-07/schema#",
    type: "object",
    properties: fieldDefinitionsToProperties(fields),
    additionalProperties: false,
  }
}

/**
 * Recursively sorts all object keys of a value at every nesting level. Arrays
 * keep their element order, but objects inside arrays are sorted too. Integer-like
 * keys stay first in ascending order, because JavaScript orders them before
 * string keys regardless of insertion order.
 *
 * @param value - Any JSON-compatible value.
 * @returns A copy with sorted object keys; primitives are returned unchanged.
 */
export function deepSortKeys(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value
  }

  if (Array.isArray(value)) {
    return value.map((item) => deepSortKeys(item))
  }

  const source = value as Record<string, unknown>
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(source).toSorted()) {
    setOwnProperty(sorted, key, deepSortKeys(source[key]))
  }
  return sorted
}
