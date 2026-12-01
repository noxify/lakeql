import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"

import { toDefinition } from "./convert"
import type { EndpointInput, FieldsInput } from "./types"

/**
 * Defines an endpoint in code and returns it in the JSON definition format.
 *
 * `fields` is a record keyed by field name (key order is field order), and
 * `mutation.partitioning` is `false` or an array of segments that is joined
 * with `/`. `version` is filled in. The function only converts: it does not
 * validate and does not throw. The key of a field is its name, also when the
 * field value sets a `name` of its own (the types forbid it). Validation runs
 * where the definition is used, for example in the CLI commands
 * `create-endpoint` and `export`.
 *
 * @template F - The root fields of the endpoint, inferred with literal types
 *   so partition segments are checked against them.
 * @param input - The endpoint in code form.
 * @returns The endpoint in JSON format, not validated.
 */
export function defineEndpoint<const F extends FieldsInput>(
  input: EndpointInput<F>
): EndpointDefinitionFormat {
  return toDefinition(input)
}
