import type { ValidationIssue } from "@lakeql/schema-generator/endpoint-schema"

/**
 * Formats issues as the message of an {@link EndpointDefinitionError}, one
 * line per issue.
 */
function formatIssues(issues: readonly ValidationIssue[]): string {
  const lines = issues.map(
    (issue) =>
      `- ${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`
  )
  return `Invalid endpoint definition:\n${lines.join("\n")}`
}

/**
 * Thrown by `defineEndpoint` when the definition is invalid. Issue paths use
 * field keys instead of array indexes, for example
 * `fields.created_at.options.autoFill`.
 *
 * Recognise it by `name` and the presence of `issues`, not by `instanceof`: a
 * code file may load a different copy of this package than the tool reading
 * the error.
 */
export class EndpointDefinitionError extends Error {
  /** Always `"EndpointDefinitionError"`. */
  override readonly name = "EndpointDefinitionError"

  /** Every issue found, in validator order. */
  readonly issues: ValidationIssue[]

  /**
   * @param issues - The validation issues, with key-based paths.
   */
  constructor(issues: ValidationIssue[]) {
    super(formatIssues(issues))
    this.issues = issues
  }
}
