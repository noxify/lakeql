import { fieldNamePattern } from "@lakeql/schema-generator/endpoint-schema"
import type { ValidationIssue } from "@lakeql/schema-generator/endpoint-schema"

type IssuePath = (string | number)[]

/** Whether a value is a non-null, non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * The name that stands for the field at `index` in its path: its `name` when
 * that is a valid field name and unique at this level, otherwise the index.
 */
function pathSegment(fields: unknown[], index: number): string | number {
  const field = fields[index]
  const name = isRecord(field) ? field["name"] : undefined
  if (typeof name !== "string" || !fieldNamePattern.test(name)) {
    return index
  }
  const sameName = fields.filter(
    (other) => isRecord(other) && other["name"] === name
  )
  return sameName.length === 1 ? name : index
}

function remapFieldsPath(
  path: IssuePath,
  start: number,
  fields: unknown[],
  out: IssuePath
): IssuePath {
  const index = path[start]
  if (typeof index !== "number" || index >= fields.length) {
    return [...out, ...path.slice(start)]
  }
  out.push(pathSegment(fields, index))
  const field = fields[index]
  const next = path[start + 1]
  if (isRecord(field)) {
    const children = field["fields"]
    if (next === "fields" && Array.isArray(children)) {
      out.push("fields")
      return remapFieldsPath(path, start + 2, children, out)
    }
    const { items } = field
    if (
      next === "items" &&
      path[start + 2] === "fields" &&
      isRecord(items) &&
      Array.isArray(items["fields"])
    ) {
      out.push("items", "fields")
      return remapFieldsPath(path, start + 3, items["fields"], out)
    }
  }
  return [...out, ...path.slice(start + 1)]
}

/**
 * Rewrites the paths of validator issues for a definition loaded from code:
 * each index after `fields`, a nested `fields` or `items.fields` becomes the
 * `name` of the field at that level, for example `fields.created_at.options`
 * instead of `fields.3.options`. A field whose name is not a string, does not
 * match the field name pattern or is not unique at its level keeps its index,
 * and so does every path outside `fields`.
 *
 * @param issues - Issues with index-based paths from the validator.
 * @param value - The loaded value the indexes refer to.
 * @returns The issues with name-based paths where the rule applies.
 */
export function remapIssuePaths(
  issues: ValidationIssue[],
  value: unknown
): ValidationIssue[] {
  const fields = isRecord(value) ? value["fields"] : undefined
  if (!Array.isArray(fields)) {
    return issues
  }
  return issues.map((issue) =>
    issue.path[0] === "fields"
      ? { ...issue, path: remapFieldsPath(issue.path, 1, fields, ["fields"]) }
      : issue
  )
}
