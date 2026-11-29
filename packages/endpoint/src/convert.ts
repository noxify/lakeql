import type { ValidationIssue } from "@lakeql/schema-generator/endpoint-schema"
import { ENDPOINT_SCHEMA_VERSION } from "@lakeql/schema-generator/endpoint-schema"

type IssuePath = (string | number)[]

/** Whether a value is a non-null, non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Converts a record of fields to the JSON array form, recursively.
 *
 * A field value that carries a `name` key is reported in `issues` (the key is
 * the name), so a spread cannot override it. Such issues carry key-based paths
 * already.
 */
function fieldsToArray(
  fields: unknown,
  path: IssuePath,
  issues: ValidationIssue[]
): unknown {
  if (!isRecord(fields)) {
    return fields
  }
  return Object.entries(fields).map(([name, field]) => {
    if (!isRecord(field)) {
      return { name }
    }
    const fieldPath = [...path, name]
    if ("name" in field) {
      issues.push({
        kind: "schema",
        path: fieldPath,
        message: `Field "${name}" must not set "name": the key of the fields record is the field name.`,
      })
    }
    const converted: Record<string, unknown> = { ...field, name }
    if (field["type"] === "Object") {
      converted["fields"] = fieldsToArray(
        field["fields"],
        [...fieldPath, "fields"],
        issues
      )
    }
    const { items } = field
    if (field["type"] === "Array" && isRecord(items)) {
      converted["items"] =
        items["type"] === "Object"
          ? {
              ...items,
              fields: fieldsToArray(
                items["fields"],
                [...fieldPath, "items", "fields"],
                issues
              ),
            }
          : items
    }
    return converted
  })
}

/**
 * Maps the code-form input onto the JSON definition shape: adds `version`,
 * turns `fields` records into arrays and joins a partitioning array with `/`.
 *
 * @param input - The raw `defineEndpoint` input.
 * @returns The converted candidate and the guard issues found while
 *   converting (field values that set `name`).
 */
export function toDefinition(input: unknown): {
  definition: unknown
  issues: ValidationIssue[]
} {
  const issues: ValidationIssue[] = []
  if (!isRecord(input)) {
    return { definition: input, issues }
  }
  const definition: Record<string, unknown> = {
    ...input,
    version: ENDPOINT_SCHEMA_VERSION,
    fields: fieldsToArray(input["fields"], ["fields"], issues),
  }
  const { mutation } = input
  if (isRecord(mutation) && Array.isArray(mutation["partitioning"])) {
    definition["mutation"] = {
      ...mutation,
      partitioning: mutation["partitioning"].join("/"),
    }
  }
  return { definition, issues }
}

/**
 * Rewrites one validator path from array indexes to field keys, walking the
 * original input records.
 */
function remapFieldsPath(
  path: IssuePath,
  start: number,
  fields: Record<string, unknown>,
  out: IssuePath
): IssuePath {
  const index = path[start]
  const key = typeof index === "number" ? Object.keys(fields)[index] : undefined
  if (key === undefined) {
    return [...out, ...path.slice(start)]
  }
  out.push(key)
  const next = path[start + 1]
  if (next === undefined) {
    return out
  }
  if (next === "name" && path.length === start + 2) {
    return out
  }
  const field = fields[key]
  if (isRecord(field) && next === "fields" && isRecord(field["fields"])) {
    out.push("fields")
    return remapFieldsPath(path, start + 2, field["fields"], out)
  }
  const { items } = isRecord(field) ? field : { items: undefined }
  if (
    next === "items" &&
    path[start + 2] === "fields" &&
    isRecord(items) &&
    isRecord(items["fields"])
  ) {
    out.push("items", "fields")
    return remapFieldsPath(path, start + 3, items["fields"], out)
  }
  return [...out, ...path.slice(start + 1)]
}

/**
 * Rewrites the paths of validator issues from array indexes to field keys:
 * `fields.3.options.autoFill` becomes `fields.created_at.options.autoFill`, and
 * a path that ends at a field's `name` points at the field key. Paths outside
 * `fields` are unchanged.
 *
 * @param issues - Issues with index-based paths from the validator.
 * @param input - The raw `defineEndpoint` input the indexes refer to.
 * @returns The issues with key-based paths.
 */
export function remapIssues(
  issues: ValidationIssue[],
  input: unknown
): ValidationIssue[] {
  const fields = isRecord(input) ? input["fields"] : undefined
  if (!isRecord(fields)) {
    return issues
  }
  return issues.map((issue) =>
    issue.path[0] === "fields"
      ? { ...issue, path: remapFieldsPath(issue.path, 1, fields, ["fields"]) }
      : issue
  )
}
