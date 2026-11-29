import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"
import { validateEndpointDefinition } from "@lakeql/schema-generator/endpoint-schema"

import { remapIssues, toDefinition } from "./convert"
import { EndpointDefinitionError } from "./error"
import type { EndpointInput, FieldsInput } from "./types"

/**
 * Defines an endpoint in code and returns the validated JSON definition.
 *
 * `fields` is a record keyed by field name (key order is field order), and
 * `mutation.partitioning` is `false` or an array of segments that is joined
 * with `/`. `version` is filled in. The result is what the validator returns
 * for the equivalent JSON file, so keys the schema does not know are dropped.
 *
 * @template F - The root fields of the endpoint, inferred with literal types
 *   so partition segments are checked against them.
 * @param input - The endpoint in code form.
 * @returns The validated endpoint definition, ready to serialize as JSON.
 * @throws {EndpointDefinitionError} When the definition is invalid. Issue
 *   paths use field keys, for example `fields.created_at.options.autoFill`.
 */
export function defineEndpoint<const F extends FieldsInput>(
  input: EndpointInput<F>
): EndpointDefinitionFormat {
  const { definition, issues } = toDefinition(input)
  if (issues.length > 0) {
    throw new EndpointDefinitionError(issues)
  }
  const result = validateEndpointDefinition(definition)
  if (!result.ok) {
    throw new EndpointDefinitionError(remapIssues(result.issues, input))
  }
  return result.definition
}
