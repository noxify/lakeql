import { toCapitalize } from "@lakeql/helpers/string-case"

import {
  autoFillCompanionNames,
  deriveAutoFillColumns,
  findIndexedReservedNameCollisions,
} from "./auto-fill"
// The schema module re-exports this one, so the two form a cycle. It is safe:
// nothing here touches a schema binding while the module loads, only inside
// functions. See the matching note in `./endpoint-schema`.
/* oxlint-disable import/no-cycle */
import {
  ENDPOINT_SCHEMA_VERSION,
  effectiveColumn,
  endpointDefinitionSchema,
  flattenEndpointIssues,
  isSupportedVersion,
  validatePartitioningString,
} from "./endpoint-schema"
import type {
  EndpointDefinitionFormat,
  FieldDefinition,
  FlatEndpointIssue,
} from "./endpoint-schema"

// Browser-safe by design: this module imports only zod-backed code from the
// schema and no Node-only API, because the Studio bundles it. The cycle with
// `./endpoint-schema` (which re-exports this module) is safe because nothing
// here touches a schema binding at module load, only inside functions.

type IssuePath = (string | number)[]

/**
 * Neutral message for an empty partition selection, free of any UI wording.
 */
export const EMPTY_PARTITION_SEGMENTS_MESSAGE =
  "Partitioning needs at least one segment, or set it to false."

/**
 * The kind of a {@link ValidationIssue}, naming the validator stage or check
 * that produced it.
 */
export type ValidationIssueKind =
  | "version"
  | "schema"
  | "duplicate_field"
  | "duplicate_column"
  | "reserved_name"
  | "partition"
  | "pattern"
  | "validation_fit"
  | "name_collision"
  | "no_filterable_field"

/**
 * An issue of kind `version`, `schema`, `partition`, `pattern`,
 * `validation_fit`, `name_collision` or `no_filterable_field`.
 */
export interface BasicValidationIssue extends FlatEndpointIssue {
  /** The stage or check that produced the issue. */
  kind:
    | "version"
    | "schema"
    | "partition"
    | "pattern"
    | "validation_fit"
    | "name_collision"
    | "no_filterable_field"
}

/**
 * A field name that occurs more than once at the same nesting level.
 */
export interface DuplicateFieldIssue extends FlatEndpointIssue {
  /** Discriminator. */
  kind: "duplicate_field"
  /** The duplicated field name. */
  name: string
  /**
   * The name-based nesting path of the level holding the duplicate, as
   * `findDuplicateFieldNames` reports it. Empty at the top level.
   */
  level: string[]
}

/**
 * An effective column that occurs more than once at the same nesting level,
 * including the derived auto-fill companion columns at the top level. Columns
 * are compared case-insensitively.
 */
export interface DuplicateColumnIssue extends FlatEndpointIssue {
  /** Discriminator. */
  kind: "duplicate_column"
  /** The name of the field the issue is attributed to. */
  name: string
  /** The effective column of that field, as written. */
  column: string
  /**
   * The name-based nesting path of the level holding the duplicate, as for
   * {@link DuplicateFieldIssue}. Empty at the top level.
   */
  level: string[]
}

/**
 * A top-level field whose name collides with an auto-fill companion column.
 */
export interface ReservedNameIssue extends FlatEndpointIssue {
  /** Discriminator. */
  kind: "reserved_name"
  /** The colliding field's name. */
  name: string
  /** The reserved auto-fill column name it collides with. */
  reservedName: string
}

/**
 * One finding of the shared endpoint validator. Every issue carries an
 * index-based `path` (`fields.<i>.name`, `mutation.partitioning`, ...) and a
 * human-readable `message`.
 */
export type ValidationIssue =
  | BasicValidationIssue
  | DuplicateFieldIssue
  | DuplicateColumnIssue
  | ReservedNameIssue

/**
 * The part of a definition the semantic checks read. Both members are
 * `unknown` on purpose: the checks run on a candidate that the schema may still
 * reject, skip what they cannot interpret and never throw.
 */
export interface EndpointCandidate {
  /** The candidate's `fields` value, usually an array of field definitions. */
  fields?: unknown
  /** The candidate's `mutation` value, `false` or a mutation object. */
  mutation?: unknown
}

/**
 * Result of {@link validateEndpointDefinition}.
 */
export type ValidateEndpointResult =
  | { ok: true; definition: EndpointDefinitionFormat }
  | { ok: false; issues: ValidationIssue[] }

/** Whether a value is a non-null, non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * The nested field list of an `Object` field or an `Array`-of-`Object` field,
 * with the path segments that lead to it from the owning field.
 */
function childFields(
  field: Record<string, unknown>
): { segments: string[]; fields: unknown[] } | undefined {
  const { type, fields, items } = field
  if (type === "Object" && Array.isArray(fields)) {
    return { segments: ["fields"], fields }
  }
  if (
    type === "Array" &&
    isRecord(items) &&
    items["type"] === "Object" &&
    Array.isArray(items["fields"])
  ) {
    return { segments: ["items", "fields"], fields: items["fields"] }
  }
  return undefined
}

function collectDuplicates(
  fields: unknown[],
  prefix: IssuePath,
  level: string[],
  issues: DuplicateFieldIssue[]
): void {
  const seen = new Set<string>()
  for (const [index, field] of fields.entries()) {
    if (!isRecord(field)) {
      continue
    }
    const { name } = field
    if (typeof name !== "string") {
      continue
    }
    if (seen.has(name)) {
      issues.push({
        kind: "duplicate_field",
        path: [...prefix, index, "name"],
        message: `Duplicate field "${name}" at level: ${level.length > 0 ? level.join(".") : "root"}`,
        name,
        level,
      })
    } else {
      seen.add(name)
    }

    const children = childFields(field)
    if (children !== undefined) {
      collectDuplicates(
        children.fields,
        [...prefix, index, ...children.segments],
        children.segments[0] === "items"
          ? [...level, name, "items"]
          : [...level, name],
        issues
      )
    }
  }
}

/**
 * Finds duplicate field names at the same nesting level, at every depth.
 *
 * @param candidate - The definition parts to check. Entries that are not field
 *   objects with a string name are skipped.
 * @returns One issue per second and later occurrence, with the path
 *   `fields.<i>.name` (nested: `fields.<i>.fields.<j>.name` or
 *   `fields.<i>.items.fields.<j>.name`), in document order.
 */
export function collectDuplicateFieldIssues(
  candidate: EndpointCandidate
): DuplicateFieldIssue[] {
  const issues: DuplicateFieldIssue[] = []
  if (Array.isArray(candidate.fields)) {
    collectDuplicates(candidate.fields, ["fields"], [], issues)
  }
  return issues
}

/** One column claim at a level: the owning field, its name and column. */
interface ColumnClaim {
  /** Index of the field in the level's list; the owner for a companion. */
  index: number
  name: string
  column: string
  /** Whether the claim is a derived auto-fill companion column. */
  companion: boolean
}

function duplicateColumnMessage(
  claim: ColumnClaim,
  first: ColumnClaim,
  level: string[]
): string {
  const location = level.length > 0 ? level.join(".") : "root"
  const owner = first.companion
    ? `the auto-fill companion column of field "${first.name}"`
    : `field "${first.name}"`
  return `Field "${claim.name}" uses column "${claim.column}", which collides with column "${first.column}" of ${owner} at level: ${location}`
}

function collectColumnDuplicates(
  fields: unknown[],
  prefix: IssuePath,
  level: string[],
  issues: DuplicateColumnIssue[],
  isRoot: boolean
): void {
  const declared: ColumnClaim[] = []
  for (const [index, field] of fields.entries()) {
    if (!isRecord(field) || typeof field["name"] !== "string") {
      continue
    }
    const { name, column } = field
    declared.push({
      index,
      name,
      column: typeof column === "string" ? column : name,
      companion: false,
    })
  }
  // Companions come after every declared field, like the codegen field list.
  const companions = isRoot
    ? declared.flatMap((claim) =>
        deriveAutoFillColumns(fields[claim.index] as FieldDefinition).map(
          (derived) => ({
            index: claim.index,
            name: derived.name,
            column: effectiveColumn(derived),
            companion: true,
          })
        )
      )
    : []
  const claims = [...declared, ...companions]
  const seen = new Map<string, ColumnClaim>()
  for (const claim of claims) {
    const key = claim.column.toLowerCase()
    const first = seen.get(key)
    if (first === undefined) {
      seen.set(key, claim)
      continue
    }
    // Equal names are already reported (`duplicate_field`, or `reserved_name`
    // for a companion), so the same mistake is not reported twice.
    if (first.name === claim.name) {
      continue
    }
    // A companion has no path of its own: attribute the issue to the field that
    // owns it, or to the declared field when the companion came second.
    const subject = claim.companion ? first : claim
    const other = claim.companion ? claim : first
    const targetField = fields[subject.index] as Record<string, unknown>
    issues.push({
      kind: "duplicate_column",
      path: [
        ...prefix,
        subject.index,
        typeof targetField["column"] === "string" ? "column" : "name",
      ],
      message: duplicateColumnMessage(subject, other, level),
      name: subject.name,
      column: subject.column,
      level,
    })
  }

  for (const [index, field] of fields.entries()) {
    if (!isRecord(field) || typeof field["name"] !== "string") {
      continue
    }
    const children = childFields(field)
    if (children !== undefined) {
      collectColumnDuplicates(
        children.fields,
        [...prefix, index, ...children.segments],
        children.segments[0] === "items"
          ? [...level, field["name"], "items"]
          : [...level, field["name"]],
        issues,
        false
      )
    }
  }
}

/**
 * Finds effective columns (`column ?? name`) that occur more than once at the
 * same nesting level, at every depth. At the top level the derived auto-fill
 * companion columns (`<column>_year`, `<column>_month`) take part. Columns are
 * compared case-insensitively, because the data sources treat identifiers
 * case-insensitively. A collision between two fields with the same `name` is
 * not reported here; `duplicate_field` covers it.
 *
 * @param candidate - The definition parts to check. Entries that are not field
 *   objects with a string name are skipped.
 * @returns One issue per second and later occurrence, in document order. The
 *   path is `fields.<i>.column` when the field sets a column, else
 *   `fields.<i>.name` (nested like {@link collectDuplicateFieldIssues}). A
 *   collision caused by an auto-fill companion is attributed to the declared
 *   field involved.
 */
export function collectDuplicateColumnIssues(
  candidate: EndpointCandidate
): DuplicateColumnIssue[] {
  const issues: DuplicateColumnIssue[] = []
  if (Array.isArray(candidate.fields)) {
    collectColumnDuplicates(candidate.fields, ["fields"], [], issues, true)
  }
  return issues
}

/**
 * Finds top-level fields whose name collides with a derived auto-fill
 * companion column (`<name>_year`, `<name>_month`). Auto-fill is a top-level
 * rule, so nested fields are not walked.
 *
 * @param candidate - The definition parts to check. Entries that are not field
 *   objects with a string name are skipped.
 * @returns One issue per colliding field, with the path `fields.<i>.name`.
 */
export function collectReservedNameIssues(
  candidate: EndpointCandidate
): ReservedNameIssue[] {
  if (!Array.isArray(candidate.fields)) {
    return []
  }
  const originalIndexes: number[] = []
  const named: FieldDefinition[] = []
  for (const [index, field] of candidate.fields.entries()) {
    if (isRecord(field) && typeof field["name"] === "string") {
      originalIndexes.push(index)
      named.push(field as unknown as FieldDefinition)
    }
  }
  return findIndexedReservedNameCollisions(named).map((collision) => ({
    kind: "reserved_name",
    path: [
      "fields",
      originalIndexes[collision.index] ?? collision.index,
      "name",
    ],
    message: `Field "${collision.name}" collides with a reserved auto-fill companion column "${collision.reservedName}". Rename the field.`,
    name: collision.name,
    reservedName: collision.reservedName,
  }))
}

/**
 * Why a partition segment does not point at a usable top-level field:
 * `missing` (no field has the name), `ambiguous` (several fields have it), or
 * `Object` / `Array` (the one field with the name has a container type, which
 * cannot be a partition source).
 */
export type PartitionSegmentProblem =
  | "missing"
  | "ambiguous"
  | "Object"
  | "Array"

/**
 * Checks one partition segment against the top-level fields.
 *
 * A segment whose syntax the schema rejects, and a segment naming a derived
 * auto-fill companion column, are skipped (`undefined`): the schema stage
 * already reports both, so one mistake is never reported twice.
 *
 * @param fields - The candidate's top-level `fields` value. Entries that are not
 *   field objects are ignored.
 * @param segment - One `/`-free partition segment, `name` or `name:component`.
 * @returns The problem, or `undefined` when the segment is fine or skipped.
 */
export function checkPartitionSegment(
  fields: unknown,
  segment: string
): PartitionSegmentProblem | undefined {
  if (validatePartitioningString(segment) !== null) {
    return undefined
  }
  const [name = ""] = segment.split(":")
  const objects = Array.isArray(fields) ? fields.filter(isRecord) : []

  for (const field of objects) {
    if (
      typeof field["name"] === "string" &&
      autoFillCompanionNames(field as unknown as FieldDefinition).includes(name)
    ) {
      return undefined
    }
  }

  const matches = objects.filter((field) => field["name"] === name)
  if (matches.length === 0) {
    return "missing"
  }
  if (matches.length > 1) {
    return "ambiguous"
  }
  const type = matches[0]?.["type"]
  return type === "Object" || type === "Array" ? type : undefined
}

/** The message for a {@link PartitionSegmentProblem} of `segment`. */
function partitionProblemMessage(
  segment: string,
  problem: PartitionSegmentProblem
): string {
  const [name = ""] = segment.split(":")
  switch (problem) {
    case "missing": {
      return `Partition segment "${segment}" names field "${name}", which does not exist. Remove the segment or add a field with this name.`
    }
    case "ambiguous": {
      return `Partition segment "${segment}" names "${name}", which matches more than one field. Rename the duplicates so only one field has this name.`
    }
    default: {
      return `Partition segment "${segment}" names the ${problem} field "${name}". ${problem} fields cannot be partition sources; use a primitive field.`
    }
  }
}

/**
 * Finds partition segments that name no field, several fields, or an `Object` /
 * `Array` field, and segments that repeat an earlier segment's Hive key.
 *
 * @param candidate - The definition parts to check. A `mutation` that is not an
 *   object with a string `partitioning` yields no issues.
 * @returns One issue per offending segment in segment order, all with the path
 *   `mutation.partitioning`.
 */
export function collectPartitionIssues(
  candidate: EndpointCandidate
): BasicValidationIssue[] {
  const { mutation } = candidate
  if (!isRecord(mutation) || typeof mutation["partitioning"] !== "string") {
    return []
  }
  const issues: BasicValidationIssue[] = []
  const seenKeys = new Set<string>()
  for (const segment of mutation["partitioning"].split("/")) {
    const problem = checkPartitionSegment(candidate.fields, segment)
    if (problem !== undefined) {
      issues.push({
        kind: "partition",
        path: ["mutation", "partitioning"],
        message: partitionProblemMessage(segment, problem),
      })
      continue
    }
    if (validatePartitioningString(segment) !== null) {
      continue
    }
    const [name = "", component] = segment.split(":")
    const key = component ?? name
    if (seenKeys.has(key)) {
      issues.push({
        kind: "partition",
        path: ["mutation", "partitioning"],
        message: `Partition segment "${segment}" writes the Hive key "${key}" more than once. Each segment must produce a distinct key; remove the repeated segment.`,
      })
    }
    seenKeys.add(key)
  }
  return issues
}

/**
 * A `regex` validation whose pattern `new RegExp(pattern)` cannot compile.
 */
export interface UncompilablePattern {
  /** Path of the pattern, `fields.<i>.options.validations.<j>.pattern`. */
  path: IssuePath
  /** The offending pattern string. */
  pattern: string
  /** The error message thrown while constructing the `RegExp`. */
  reason: string
}

function collectPatterns(
  fields: unknown[],
  prefix: IssuePath,
  found: UncompilablePattern[]
): void {
  for (const [index, field] of fields.entries()) {
    if (!isRecord(field)) {
      continue
    }
    const { options } = field
    const validations = isRecord(options) ? options["validations"] : undefined
    if (Array.isArray(validations)) {
      for (const [position, validation] of validations.entries()) {
        if (
          !isRecord(validation) ||
          validation["type"] !== "regex" ||
          typeof validation["pattern"] !== "string"
        ) {
          continue
        }
        try {
          // Compiled exactly as the generated code does: `new RegExp(pattern)`
          // with no flags.
          Reflect.construct(RegExp, [validation["pattern"]])
        } catch (error) {
          found.push({
            path: [
              ...prefix,
              index,
              "options",
              "validations",
              position,
              "pattern",
            ],
            pattern: validation["pattern"],
            reason: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }

    const children = childFields(field)
    if (children !== undefined) {
      collectPatterns(
        children.fields,
        [...prefix, index, ...children.segments],
        found
      )
    }
  }
}

/**
 * Finds `regex` validation patterns that do not compile with
 * `new RegExp(pattern)`, at every nesting depth.
 *
 * @param candidate - The definition parts to check.
 * @returns One entry per bad pattern, in document order.
 */
export function findUncompilablePatterns(
  candidate: EndpointCandidate
): UncompilablePattern[] {
  const found: UncompilablePattern[] = []
  if (Array.isArray(candidate.fields)) {
    collectPatterns(candidate.fields, ["fields"], found)
  }
  return found
}

/**
 * Finds `regex` validation patterns that do not compile, as issues.
 *
 * @param candidate - The definition parts to check.
 * @returns One issue per bad pattern, with the path
 *   `fields.<i>.options.validations.<j>.pattern` (same nesting rules as
 *   {@link collectDuplicateFieldIssues}).
 */
export function collectPatternIssues(
  candidate: EndpointCandidate
): BasicValidationIssue[] {
  return findUncompilablePatterns(candidate).map(
    ({ path, pattern, reason }) => ({
      kind: "pattern",
      path,
      message: `Validation pattern "${pattern}" is not a valid regular expression: ${reason}`,
    })
  )
}

/** The validation types each field type accepts; other types accept none. */
const VALIDATIONS_BY_FIELD_TYPE: Record<string, readonly string[]> = {
  String: ["email", "url", "uuid", "regex", "min", "max"],
  Integer: ["min", "max"],
  UnsignedInteger: ["min", "max"],
  Float: ["min", "max"],
}
function misfitMessage(
  fieldName: string,
  fieldType: string,
  validationType: string
): string {
  const allowed = VALIDATIONS_BY_FIELD_TYPE[fieldType]
  if (
    fieldType === "BigInt" &&
    (validationType === "min" || validationType === "max")
  ) {
    return `Validation "${validationType}" does not fit field "${fieldName}" of type BigInt: BigInt fields take no min or max, because the bounds are numbers and cannot hold values beyond 2^53. Remove it.`
  }
  if (
    fieldType === "Decimal" &&
    (validationType === "min" || validationType === "max")
  ) {
    return `Validation "${validationType}" does not fit field "${fieldName}" of type Decimal: Decimal fields take no min or max, because the bounds are numbers and cannot hold exact decimal values. Remove it.`
  }
  const accepts =
    allowed === undefined
      ? `${fieldType} fields take no validations`
      : `${fieldType} fields take only ${allowed.map((name) => `"${name}"`).join(", ")}`
  return `Validation "${validationType}" does not fit field "${fieldName}" of type ${fieldType}: ${accepts}. Remove it.`
}
function collectValidationFit(
  fields: unknown[],
  prefix: IssuePath,
  issues: BasicValidationIssue[]
): void {
  for (const [index, field] of fields.entries()) {
    if (!isRecord(field)) {
      continue
    }
    const fieldType = typeof field["type"] === "string" ? field["type"] : ""
    const fieldName = String(field["name"])
    const allowed = VALIDATIONS_BY_FIELD_TYPE[fieldType] ?? []
    const { options } = field
    const validations = isRecord(options) ? options["validations"] : undefined
    if (Array.isArray(validations)) {
      const validationsPath = [...prefix, index, "options", "validations"]
      const mins: number[] = []
      const maxes: number[] = []
      for (const [position, validation] of validations.entries()) {
        if (!isRecord(validation) || typeof validation["type"] !== "string") {
          continue
        }
        const validationType = validation["type"]
        if (!allowed.includes(validationType)) {
          issues.push({
            kind: "validation_fit",
            path: [...validationsPath, position, "type"],
            message: misfitMessage(fieldName, fieldType, validationType),
          })
          continue
        }
        const { value } = validation
        if (typeof value !== "number") {
          continue
        }
        if (
          (fieldType === "Integer" || fieldType === "UnsignedInteger") &&
          !Number.isInteger(value)
        ) {
          issues.push({
            kind: "validation_fit",
            path: [...validationsPath, position, "value"],
            message: `Validation "${validationType}" of ${fieldType} field "${fieldName}" has the fractional bound ${value}. Use a whole number.`,
          })
        }
        if (fieldType === "UnsignedInteger" && value < 0) {
          issues.push({
            kind: "validation_fit",
            path: [...validationsPath, position, "value"],
            message: `Validation "${validationType}" of UnsignedInteger field "${fieldName}" has the negative bound ${value}. An UnsignedInteger starts at 0.`,
          })
        }
        if (validationType === "min") {
          mins.push(value)
        } else {
          maxes.push(value)
        }
      }
      const min = Math.max(...mins)
      const max = Math.min(...maxes)
      if (min > max) {
        issues.push({
          kind: "validation_fit",
          path: validationsPath,
          message: `Field "${fieldName}" has min ${min} greater than max ${max}, so no value can pass. Fix the bounds.`,
        })
      }
    }
    const children = childFields(field)
    if (children !== undefined) {
      collectValidationFit(
        children.fields,
        [...prefix, index, ...children.segments],
        issues
      )
    }
  }
}
/**
 * Finds validations that do not fit their field type, `min` greater than `max`,
 * a fractional bound on an `Integer` or `UnsignedInteger` field and a negative
 * bound on an `UnsignedInteger` field, at every nesting depth.
 * `email`, `url`, `uuid` and `regex` fit only `String`; `min` and `max` fit
 * `String` (length), `Integer`, `UnsignedInteger` and `Float`; no other type
 * takes a validation (`BigInt` and `Decimal` take no `min` and `max`).
 *
 * @param candidate - The definition parts to check.
 * @returns One issue per offending validation, with the path
 *   `fields.<i>.options.validations.<j>.type` (`.value` for a fractional
 *   bound), or `fields.<i>.options.validations` for `min` greater than `max`.
 */
export function collectValidationFitIssues(
  candidate: EndpointCandidate
): BasicValidationIssue[] {
  const issues: BasicValidationIssue[] = []
  if (Array.isArray(candidate.fields)) {
    collectValidationFit(candidate.fields, ["fields"], issues)
  }
  return issues
}
function collectNameCollisions(
  fields: unknown[],
  prefix: IssuePath,
  level: string[],
  issues: BasicValidationIssue[]
): void {
  const seen = new Map<string, string>()
  for (const [index, field] of fields.entries()) {
    if (!isRecord(field) || typeof field["name"] !== "string") {
      continue
    }
    const { name } = field
    const children = childFields(field)
    if (children === undefined) {
      continue
    }
    const key = toCapitalize(name)
    const first = seen.get(key)
    if (first === undefined) {
      seen.set(key, name)
    } else if (first !== name) {
      // An equal name is already reported as `duplicate_field`.
      issues.push({
        kind: "name_collision",
        path: [...prefix, index, "name"],
        message: `Field "${name}" generates the same GraphQL type name as field "${first}" at level: ${level.length > 0 ? level.join(".") : "root"}. Type names capitalize the first letter and lower-case the rest; rename one of the fields.`,
      })
    }
    collectNameCollisions(
      children.fields,
      [...prefix, index, ...children.segments],
      children.segments[0] === "items"
        ? [...level, name, "items"]
        : [...level, name],
      issues
    )
  }
}
/**
 * Finds `Object` and `Array`-of-`Object` fields at one level whose generated
 * GraphQL type names collide, at every depth. The type name capitalizes the
 * first letter and lower-cases the rest, so `address` and `Address` collide.
 * Equal names are left to `duplicate_field`.
 *
 * @param candidate - The definition parts to check.
 * @returns One issue per second and later colliding field, with the path
 *   `fields.<i>.name` (nested like {@link collectDuplicateFieldIssues}).
 */
export function collectNameCollisionIssues(
  candidate: EndpointCandidate
): BasicValidationIssue[] {
  const issues: BasicValidationIssue[] = []
  if (Array.isArray(candidate.fields)) {
    collectNameCollisions(candidate.fields, ["fields"], [], issues)
  }
  return issues
}
/**
 * Finds an endpoint with no filterable field. Only top-level scalar fields
 * (`String`, `Integer`, `BigInt`, `UnsignedInteger`, `Float`, `Decimal`, `Boolean`, `Date`, `DateTime`) can be filtered
 * or sorted; without one the generated sort enum is empty, which is not a valid
 * GraphQL schema.
 *
 * @param candidate - The definition parts to check. Nothing is reported when
 *   `fields` is not an array with at least one field object.
 * @returns One issue with the path `fields`, or none.
 */
export function collectFilterableFieldIssues(
  candidate: EndpointCandidate
): BasicValidationIssue[] {
  if (!Array.isArray(candidate.fields)) {
    return []
  }
  // Report only when every entry is a well-formed container; an entry that
  // cannot be interpreted may be a scalar once the schema accepts it.
  const containers = candidate.fields.filter(
    (field) =>
      isRecord(field) &&
      ((field["type"] === "Object" && Array.isArray(field["fields"])) ||
        (field["type"] === "Array" && isRecord(field["items"])))
  )
  if (
    containers.length === 0 ||
    containers.length !== candidate.fields.length
  ) {
    return []
  }
  return [
    {
      kind: "no_filterable_field",
      path: ["fields"],
      message:
        "The endpoint has no filterable field. Add a top-level String, Integer, BigInt, UnsignedInteger, Float, Decimal, Boolean, Date or DateTime field; Array and Object fields cannot be filtered or sorted.",
    },
  ]
}
/**
 * Runs every semantic check on a candidate, in the fixed order duplicate field
 * names, duplicate columns, reserved names, partition segments, regex patterns,
 * validation fit, type name collisions, filterable field. Every issue is
 * collected.
 *
 * @param candidate - The definition parts to check.
 * @returns The issues of all eight checks, in that order.
 */

export function collectSemanticIssues(
  candidate: EndpointCandidate
): ValidationIssue[] {
  return [
    ...collectDuplicateFieldIssues(candidate),
    ...collectDuplicateColumnIssues(candidate),
    ...collectReservedNameIssues(candidate),
    ...collectPartitionIssues(candidate),
    ...collectPatternIssues(candidate),
    ...collectValidationFitIssues(candidate),
    ...collectNameCollisionIssues(candidate),
    ...collectFilterableFieldIssues(candidate),
  ]
}

/** Whether a schema issue path addresses `mutation.partitioning`. */
function isPartitioningPath(path: IssuePath): boolean {
  return (
    path.length === 2 && path[0] === "mutation" && path[1] === "partitioning"
  )
}

/**
 * Collapses the schema issues that an empty partition selection produces into
 * one. An empty selection fails the schema twice at `mutation.partitioning`
 * (minimum length and the partition grammar), which describes one problem. The
 * issues at that path are replaced, at the position of the first, by a single
 * copy of it carrying `message`. The caller decides when the selection is
 * empty; this only performs the replacement.
 *
 * @template T - The issue type, any {@link FlatEndpointIssue}.
 * @param issues - The schema issues.
 * @param message - The wording of the replacement issue.
 * @returns The issues with those at `mutation.partitioning` reported once.
 */
export function collapseEmptyPartitioning<T extends FlatEndpointIssue>(
  issues: T[],
  message: string
): T[] {
  const collapsed: T[] = []
  let replaced = false
  for (const issue of issues) {
    if (!isPartitioningPath(issue.path)) {
      collapsed.push(issue)
    } else if (!replaced) {
      collapsed.push({ ...issue, message })
      replaced = true
    }
  }
  return collapsed
}

/** The message for a missing or wrong `version`, with the code-form hint. */
function versionMessage(value: unknown): string {
  const version = isRecord(value) ? value["version"] : undefined
  if (version === undefined && isRecord(value) && isRecord(value["fields"])) {
    return `The definition has no "version" and its "fields" is an object keyed by field name. This looks like a code-form definition exported without defineEndpoint. Wrap it with defineEndpoint from "@lakeql/endpoint", or write it in JSON format with version "${ENDPOINT_SCHEMA_VERSION}".`
  }
  return `Endpoint definition version ${JSON.stringify(version)} is not supported. v1 is no longer supported — upgrade to version "${ENDPOINT_SCHEMA_VERSION}". The write-timestamp partitioning mode became an explicit auto-fill field (declare a DateTime field with options.autoFill: "write_timestamp").`
}

/**
 * Validates an endpoint definition in three stages.
 *
 * 1. Version: a missing or unsupported `version` stops the run. A missing
 *    `version` with a record-shaped `fields` gets a message pointing at
 *    `defineEndpoint`.
 * 2. Schema: `endpointDefinitionSchema`. Any issue stops the run. When
 *    `mutation.partitioning` is the empty string, its two schema issues are
 *    replaced by one issue with {@link EMPTY_PARTITION_SEGMENTS_MESSAGE}.
 * 3. Semantic: all of {@link collectSemanticIssues}, collected together.
 *
 * @param value - The raw definition, parsed from JSON or built in code.
 * @returns The parsed definition, or the issues of the first failing stage.
 */
export function validateEndpointDefinition(
  value: unknown
): ValidateEndpointResult {
  const version = isRecord(value) ? value["version"] : undefined
  if (!isSupportedVersion(version)) {
    return {
      ok: false,
      issues: [
        { kind: "version", path: ["version"], message: versionMessage(value) },
      ],
    }
  }

  const parsed = endpointDefinitionSchema.safeParse(value)
  if (!parsed.success) {
    let issues: BasicValidationIssue[] = flattenEndpointIssues(
      parsed.error
    ).map((issue) => ({ kind: "schema", ...issue }))
    if (
      isRecord(value) &&
      isRecord(value["mutation"]) &&
      value["mutation"]["partitioning"] === ""
    ) {
      issues = collapseEmptyPartitioning(
        issues,
        EMPTY_PARTITION_SEGMENTS_MESSAGE
      )
    }
    return { ok: false, issues }
  }

  const issues = collectSemanticIssues(parsed.data)
  if (issues.length > 0) {
    return { ok: false, issues }
  }
  return { ok: true, definition: parsed.data }
}
