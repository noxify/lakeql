import { ENDPOINT_SCHEMA_VERSION } from "@lakeql/schema-generator/endpoint-schema"
import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"

/** Whether a value is a non-null, non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Converts a record of fields to the JSON array form, recursively. The key of
 * a field is its `name`; a `name` inside the field value does not override it.
 */
function fieldsToArray(fields: unknown): unknown {
  if (!isRecord(fields)) {
    return fields
  }
  return Object.entries(fields).map(([name, field]) => {
    if (!isRecord(field)) {
      return { name }
    }
    const converted: Record<string, unknown> = { ...field, name }
    if (field["type"] === "Object") {
      converted["fields"] = fieldsToArray(field["fields"])
    }
    const { items } = field
    if (field["type"] === "Array" && isRecord(items)) {
      converted["items"] =
        items["type"] === "Object"
          ? { ...items, fields: fieldsToArray(items["fields"]) }
          : items
    }
    return converted
  })
}

/**
 * Maps the code-form input onto the JSON definition shape: adds `version`,
 * turns `fields` records into arrays and joins a partitioning array with `/`.
 * It does not validate; the result may still be invalid.
 *
 * @param input - The raw `defineEndpoint` input.
 * @returns The converted definition, typed as the JSON format but unchecked.
 */
export function toDefinition(input: unknown): EndpointDefinitionFormat {
  if (!isRecord(input)) {
    return input as EndpointDefinitionFormat
  }
  const definition: Record<string, unknown> = {
    ...input,
    version: ENDPOINT_SCHEMA_VERSION,
    fields: fieldsToArray(input["fields"]),
  }
  const { mutation } = input
  if (isRecord(mutation) && Array.isArray(mutation["partitioning"])) {
    definition["mutation"] = {
      ...mutation,
      partitioning: mutation["partitioning"].join("/"),
    }
  }
  return definition as unknown as EndpointDefinitionFormat
}
