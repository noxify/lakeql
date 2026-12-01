import { deriveAutoFillColumns } from "@lakeql/schema-generator/endpoint-schema"
import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"
import {
  deepSortKeys,
  generateJsonSchemaFromFields,
} from "@lakeql/schema-generator/json-schema"

/**
 * Derives the JSON Schema of an endpoint: the schema over the declared fields
 * plus the derived auto-fill companion columns, keyed by effective column at
 * every level and deep-sorted like `serializeDeterministic` does.
 *
 * The result is the storage shape that read and write strategies use. For a
 * definition without `column` it equals the former generated
 * `json-schema.json`, key order included.
 *
 * @param definition - A valid endpoint definition.
 * @returns The deep-sorted JSON Schema (draft-07).
 */
export function endpointJsonSchema(
  definition: Pick<EndpointDefinitionFormat, "fields">
): ReturnType<typeof generateJsonSchemaFromFields> {
  const { fields } = definition
  const schema = generateJsonSchemaFromFields([
    ...fields,
    ...fields.flatMap((field) => deriveAutoFillColumns(field)),
  ])
  return deepSortKeys(schema) as ReturnType<typeof generateJsonSchemaFromFields>
}
