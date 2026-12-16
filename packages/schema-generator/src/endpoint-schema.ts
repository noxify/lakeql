import { findBasePathIssue } from "@lakeql/datasource"
import type { LoadStrategy } from "@lakeql/datasource"
import { z } from "zod"

import { autoFillCompanionNames } from "./auto-fill"

/**
 * Re-exports the shared auto-fill derivation helpers so existing
 * `@lakeql/schema-generator/endpoint-schema` consumers reach them without a new
 * package.json exports subpath (NFR1).
 */
export {
  AUTO_FILL_WRITE_TIMESTAMP,
  autoFillCompanionNames,
  deriveAutoFillColumns,
  findReservedNameCollisions,
} from "./auto-fill"

/**
 * Re-exports the shared endpoint-definition validator, implemented in a
 * separate module, so consumers reach it through this existing entry.
 *
 * The validator imports the schema from this module, which makes the two
 * modules a cycle. It is safe: the validator touches no schema binding while it
 * loads, only inside functions, so either module may load first.
 */
/* oxlint-disable import/no-cycle */
export {
  EMPTY_PARTITION_SEGMENTS_MESSAGE,
  checkPartitionSegment,
  collapseEmptyPartitioning,
  collectDuplicateColumnIssues,
  collectDuplicateFieldIssues,
  collectPartitionIssues,
  collectFilterableFieldIssues,
  collectNameCollisionIssues,
  collectPatternIssues,
  collectValidationFitIssues,
  collectReservedNameIssues,
  collectSemanticIssues,
  findUncompilablePatterns,
  validateEndpointDefinition,
} from "./endpoint-validator"
export type {
  BasicValidationIssue,
  DuplicateColumnIssue,
  DuplicateFieldIssue,
  EndpointCandidate,
  PartitionSegmentProblem,
  ReservedNameIssue,
  UncompilablePattern,
  ValidateEndpointResult,
  ValidationIssue,
  ValidationIssueKind,
} from "./endpoint-validator"
/* oxlint-enable import/no-cycle */

/**
 * Regex pattern for field names (API names): a GraphQL-compatible name of up to
 * 128 characters that does not start with `__` (reserved for introspection).
 * The leading-`__` rule also excludes `__proto__`.
 */
export const fieldNamePattern = /^(?!__)[a-zA-Z_][a-zA-Z0-9_]{0,127}$/u

/**
 * Zod schema for a field name: the {@link fieldNamePattern} shape.
 */
export const fieldNameSchema = z.string().regex(fieldNamePattern)

/**
 * Maximum length of a `column` (the real column name in the data source).
 */
export const COLUMN_NAME_MAX_LENGTH = 128

/**
 * Generated aliases that share the SQL name space with column aliases. A
 * `column` must not equal one of them (compared case-insensitively).
 */
export const RESERVED_COLUMN_ALIASES = [
  "__lakeql_record_present",
  "__lakeql_total_records",
] as const

/**
 * API names that a top-level field must not have, compared
 * case-insensitively: the generated filter input of the endpoint adds the group
 * keys `and` and `or` next to the filterable fields, and the query builder
 * reads a filter key with one of these names, in any case, as a group.
 */
export const RESERVED_FIELD_NAMES = ["and", "or"] as const

/**
 * Whether a field name is a reserved group key, compared case-insensitively.
 *
 * @param name - The field (API) name to check.
 * @returns `true` when `name` is one of {@link RESERVED_FIELD_NAMES}.
 */
export function isReservedFieldName(name: string): boolean {
  const lower = name.toLowerCase()
  return RESERVED_FIELD_NAMES.some((reserved) => reserved === lower)
}

/**
 * Whether a string contains a control character: C0 (U+0000 to U+001F, which
 * includes NUL) or DEL (U+007F).
 *
 * @param value - The string to inspect.
 * @returns `true` when at least one control character is present.
 */
export function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Whether a column equals a generated alias, compared case-insensitively.
 *
 * @param column - The column name to check.
 * @returns `true` when `column` is one of {@link RESERVED_COLUMN_ALIASES}.
 */
export function isReservedColumnAlias(column: string): boolean {
  const lower = column.toLowerCase()
  return RESERVED_COLUMN_ALIASES.some((alias) => alias === lower)
}

/**
 * Zod schema for a `column`: non-empty, at most {@link COLUMN_NAME_MAX_LENGTH}
 * characters, no control characters, and not a reserved generated alias.
 */
export const fieldColumnSchema = z
  .string()
  .min(1)
  .max(COLUMN_NAME_MAX_LENGTH)
  .refine((column) => !hasControlCharacter(column), {
    message: "A column name must not contain control characters.",
  })
  .refine((column) => !isReservedColumnAlias(column), {
    message: `A column name must not be one of the generated aliases: ${RESERVED_COLUMN_ALIASES.join(", ")} (compared case-insensitively).`,
  })

/**
 * Returns the name a field has in the data source: its `column` when set,
 * otherwise its `name`. This is the only accessor for data-source names.
 *
 * @param field - A field definition (or any object with `name` and `column`).
 * @returns `field.column ?? field.name`.
 */
export function effectiveColumn(field: {
  name: string
  column?: string
}): string {
  return field.column ?? field.name
}

/**
 * Regex pattern for metadata fields (tableName, catalog, schema): alphanumeric + underscore,
 * no leading digit, max 128 chars.
 */
export const metadataFieldPattern = /^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/u

/**
 * Supported load strategies for the mutation write pipeline.
 */
export const loadStrategies = [
  "full_load",
  "full_load_append",
  "append",
] as const

/**
 * Canonical load-strategy union, owned by `@lakeql/datasource` and re-exported
 * here so the Zod `loadStrategies` enum and the datasource type cannot drift.
 */
export type { LoadStrategy } from "@lakeql/datasource"

/**
 * Field-map node type, owned by `@lakeql/datasource` and re-exported here so
 * `@lakeql/endpoint` reaches it without a new package dependency.
 */
export type { EndpointFieldNode } from "@lakeql/datasource"

// Compile-time assertion that the Zod const and the canonical datasource union
// stay in lockstep. Either side drifting produces a type error here.
type AssertSame<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : never
  : never
const _loadStrategyParity: AssertSame<
  (typeof loadStrategies)[number],
  LoadStrategy
> = true
void _loadStrategyParity

/**
 * Supported date components for custom partition format segments.
 */
export const partitioningComponents = [
  "year",
  "month",
  "day",
  "hour",
  "minute",
  "second",
] as const
export type PartitioningComponent = (typeof partitioningComponents)[number]

/**
 * The partitioning components valid on a `Date` field. A `Date` value carries
 * no time of day (it is midnight UTC), so `hour`, `minute` and `second` are
 * only valid on `DateTime` fields.
 */
export const datePartitioningComponents = [
  "year",
  "month",
  "day",
] as const satisfies readonly PartitioningComponent[]
export type DatePartitioningComponent =
  (typeof datePartitioningComponents)[number]

/**
 * Validates a partitioning string. The string is a `/`-separated list of
 * segments, each of which is one of:
 * - a bare field name (`region`), partitioning by the raw field value;
 * - a `fieldname:component` pair (`event:year`), partitioning by a date
 *   component, where the component is one of the supported partitioning
 *   components.
 *
 * Field names must match {@link fieldNamePattern}.
 *
 * @param value - The partitioning string to validate.
 * @returns `null` if valid, or an error message string if invalid.
 */
export function validatePartitioningString(value: string): string | null {
  if (!value.includes("/") && !value.includes(":")) {
    if (!fieldNamePattern.test(value)) {
      return `Invalid partition field name "${value}". Must match pattern: letters, digits and underscores, no leading digit, no leading double underscore, max 128 chars.`
    }
    return null
  }

  const segments = value.split("/")
  for (const segment of segments) {
    if (segment === "") {
      return `Invalid partition format: empty segment found in "${value}".`
    }

    if (segment.includes(":")) {
      const parts = segment.split(":")
      if (parts.length !== 2) {
        return `Invalid partition segment "${segment}": expected format "fieldname:component".`
      }
      const [fieldName, component] = parts as [string, string]
      if (!fieldNamePattern.test(fieldName)) {
        return `Invalid field name "${fieldName}" in partition segment "${segment}".`
      }
      if (
        !partitioningComponents.includes(component as PartitioningComponent)
      ) {
        return `Invalid date component "${component}" in partition segment "${segment}". Expected one of: ${partitioningComponents.join(", ")}.`
      }
    } else if (!fieldNamePattern.test(segment)) {
      return `Invalid field name "${segment}" in partition format.`
    }
  }

  return null
}

/**
 * Partitioning configuration value:
 * - false: no partitioning (flat layout)
 * - string: `/`-separated segments, each a bare field name (raw value) or a
 *   `field:component` date component (e.g. `"region/event:year/event:month"`)
 */
export type PartitioningValue = false | string

/**
 * Mutation pipeline configuration for an endpoint.
 */
export interface MutationConfig {
  /** Load strategy for the write pipeline. */
  loadStrategy: LoadStrategy
  /**
   * How the data source writes records. An absent value resolves to
   * `"storage"` (see {@link DEFAULT_WRITE_METHOD}). With `"storage"`,
   * `basePath` is required and partitioning and auto-fill apply. With
   * `"insert"`, `basePath`, a partition string and auto-fill are rejected.
   */
  writeMethod?: WriteMethod
  /**
   * Base path for endpoint data. Required (non-empty) for the `"storage"`
   * write method and rejected for `"insert"`. It must not start with `/` or
   * contain a `.` or `..` segment, a backslash, a control character or `%2e`
   * (any case) in a segment; see `findBasePathIssue` in `@lakeql/datasource`.
   */
  basePath?: string
  /**
   * Partitioning mode. `false` disables partitioning (flat layout), or a string
   * of `/`-separated segments (bare field name or `field:component`). An absent
   * key resolves to `false`. A string is rejected for the `"insert"` write
   * method.
   */
  partitioning?: PartitioningValue
}

/**
 * Supported write methods for a mutation: `"storage"` writes Parquet files
 * under a base path, `"insert"` writes rows with INSERT statements.
 */
export const writeMethods = ["storage", "insert"] as const

/**
 * Write method of a mutation.
 */
export type WriteMethod = (typeof writeMethods)[number]

/**
 * Write method assumed when a mutation does not declare one.
 */
export const DEFAULT_WRITE_METHOD: WriteMethod = "storage"

/**
 * Resolves the effective write method of a mutation, applying
 * {@link DEFAULT_WRITE_METHOD} when `writeMethod` is absent.
 *
 * @param mutation - The enabled mutation configuration.
 * @returns The declared write method, or `"storage"` when absent.
 */
export function effectiveWriteMethod(
  mutation: Pick<MutationConfig, "writeMethod">
): WriteMethod {
  return mutation.writeMethod ?? DEFAULT_WRITE_METHOD
}

const partitioningFormatRemovedMessage =
  '"mutation.partitioningFormat" is no longer supported. Remove it; the bare field name now always partitions by raw value. For date granularity use components, e.g. "event:year/event:month/event:day".'

/**
 * Zod schema for the mutation configuration object.
 */
export const mutationConfigSchema = z
  .object({
    loadStrategy: z.enum(loadStrategies),
    writeMethod: z.enum(writeMethods).optional(),
    basePath: z.string().optional(),
    partitioning: z.union([z.literal(false), z.string().min(1)]).optional(),
    // Declared only so the removed key is rejected instead of silently stripped.
    partitioningFormat: z
      .unknown()
      .optional()
      .superRefine((value, ctx) => {
        if (value !== undefined) {
          ctx.addIssue({
            code: "custom",
            message: partitioningFormatRemovedMessage,
          })
        }
      }),
  })
  .superRefine((data, ctx) => {
    // Paths are relative to the mutation object; the `mutation` union keeps
    // them reachable at `mutation.<key>` even when sibling fields fail.
    if (effectiveWriteMethod(data) === "insert") {
      if (data.basePath !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["basePath"],
          message: `basePath is not used when writeMethod is "insert". Remove it, or use writeMethod "storage".`,
        })
      }
      if (typeof data.partitioning === "string") {
        ctx.addIssue({
          code: "custom",
          path: ["partitioning"],
          message: `partitioning is not used when writeMethod is "insert". Remove it or set it to false, or use writeMethod "storage".`,
        })
      }
    } else if (data.basePath === undefined || data.basePath === "") {
      ctx.addIssue({
        code: "custom",
        path: ["basePath"],
        message: `A non-empty basePath is required when writeMethod is "storage".`,
      })
    } else {
      const issue = findBasePathIssue(data.basePath)
      if (issue !== undefined) {
        ctx.addIssue({ code: "custom", path: ["basePath"], message: issue })
      }
    }

    // Only a string partitioning value is validated here; `false` and an
    // absent key (which resolves to `false`) disable partitioning entirely.
    if (typeof data.partitioning !== "string") {
      return
    }

    const error = validatePartitioningString(data.partitioning)
    if (error) {
      ctx.addIssue({
        code: "custom",
        path: ["partitioning"],
        message: error,
      })
    }
  })

/**
 * Zod schema for the mutation field: either `false` (disabled) or a config object (enabled).
 */
export const mutationSchema = z.union([z.literal(false), mutationConfigSchema])

/**
 * Supported primitive types for field definitions.
 */
export const primitiveTypes = [
  "String",
  "Integer",
  "BigInt",
  "UnsignedInteger",
  "Float",
  "Decimal",
  "Boolean",
  "Date",
  "DateTime",
] as const

export type PrimitiveType = (typeof primitiveTypes)[number]

/** The largest `precision` of a `Decimal` field (ClickHouse `Decimal256`). */
export const MAX_DECIMAL_PRECISION = 76

/**
 * The GraphQL forms of a map field: `"entries"` is a list of `{ key, value }`
 * objects, `"object"` is one JSON object.
 */
export const mapFormats = ["entries", "object"] as const

/** The GraphQL form of a map field. */
export type MapFormat = (typeof mapFormats)[number]

/** The form a map field has when `options.mapFormat` is not set. */
export const DEFAULT_MAP_FORMAT: MapFormat = "entries"

/**
 * Field-level validation refinement types.
 */
export type FieldValidation =
  | { type: "email" }
  | { type: "url" }
  | { type: "uuid" }
  | { type: "min"; value: number }
  | { type: "max"; value: number }
  | { type: "regex"; pattern: string }

/**
 * Field-level options for mutation input validation.
 */
export interface FieldOptions {
  /**
   * Whether the field is required in mutation input.
   * @default false
   */
  required?: boolean
  /**
   * Validation refinements to apply via Zod at runtime.
   * @default []
   */
  validations?: FieldValidation[]
  /**
   * Whether the field is read-only. Read-only fields appear in the query schema and Hive DDL but are excluded from the mutation input type.
   * @default false
   */
  readOnly?: boolean
  /**
   * Marks the field as server-populated at write time. A `"write_timestamp"`
   * auto-fill field is stamped from the write clock on every schema-writing
   * load; it is visible in the query type and the DDL (together with its
   * derived `_year`/`_month` companion columns) but excluded from the mutation
   * input. Valid only on a top-level `DateTime` field under an enabled
   * `append`/`full_load_append` mutation.
   */
  autoFill?: "write_timestamp"
  /**
   * The GraphQL form of a map field (`map: true`): `"entries"` (a list of
   * `{ key, value }` objects, the default) or `"object"` (one JSON object).
   * Valid only on a map field. Maps are read-only: an endpoint with an
   * enabled mutation cannot have one.
   */
  mapFormat?: MapFormat
  /**
   * Number of digits of a `Decimal` field (1 to 76). Set together with
   * `scale`. `lakeql pull` fills it from the column; it is required on every
   * `Decimal` field of an endpoint with an enabled mutation, because the
   * write path needs it.
   */
  precision?: number
  /**
   * Number of fraction digits of a `Decimal` field (0 up to `precision`). Set
   * together with `precision`.
   */
  scale?: number
}

/**
 * Zod schema for field validation refinements.
 */
export const fieldValidationSchema: z.ZodType<FieldValidation> = z.union([
  z.object({ type: z.literal("email") }),
  z.object({ type: z.literal("url") }),
  z.object({ type: z.literal("uuid") }),
  z.object({ type: z.literal("min"), value: z.number() }),
  z.object({ type: z.literal("max"), value: z.number() }),
  z.object({ type: z.literal("regex"), pattern: z.string() }),
])

/**
 * Zod schema for field-level options.
 */
export const fieldOptionsSchema: z.ZodType<FieldOptions> = z.object({
  required: z.boolean().optional(),
  validations: z.array(fieldValidationSchema).optional(),
  readOnly: z.boolean().optional(),
  // Declared on the SHARED options schema so the key is never silently
  // stripped on a non-DateTime field; the discriminated-union superRefine
  // rejects it on every non-DateTime member instead (C12).
  autoFill: z.literal("write_timestamp").optional(),
  mapFormat: z.enum(mapFormats).optional(),
  // Declared on the shared schema so the keys are never silently stripped;
  // `reportDecimalOptionIssues` rejects them on every non-Decimal field.
  precision: z.number().int().min(1).max(MAX_DECIMAL_PRECISION).optional(),
  scale: z.number().int().min(0).max(MAX_DECIMAL_PRECISION).optional(),
})

/**
 * One item type of an `Array` field.
 */
export interface ArrayItemDefinition {
  type: PrimitiveType | "Object"
  fields?: FieldDefinition[]
  /**
   * The `precision` and `scale` of `Decimal` items. Valid only when `type` is
   * `"Decimal"`.
   */
  options?: { precision?: number; scale?: number }
}

export interface FieldDefinition {
  /** API name of the field. */
  name: string
  /**
   * Real column name in the data source when it differs from `name`. The
   * effective column is `column ?? name` (see {@link effectiveColumn}).
   */
  column?: string
  type: PrimitiveType | "Object" | "Array"
  fields?: FieldDefinition[]
  items?: ArrayItemDefinition
  /**
   * Marks an `Array` field as a map (a SQL `MAP` column). The items must be
   * objects with the fields `key` and `value`, in that order. The read path
   * converts the engine value to the form `options.mapFormat` selects.
   */
  map?: true
  options?: FieldOptions
}

/**
 * Maximum length of an auto-fill field's `name` and of its effective column.
 * Derived companions append the longest suffix `_month` (6 chars) and names
 * and columns allow up to 128 chars, so an auto-fill field is capped at 122
 * (= 128 - 6) and a companion can never exceed the limit (C14).
 */
export const AUTO_FILL_NAME_MAX_LENGTH = 122

/** The identity keys every field variant shares: API name and optional column. */
const fieldIdentity = {
  name: fieldNameSchema,
  column: fieldColumnSchema.optional(),
  // Declared on every variant so the key is never silently stripped from a
  // field that is not an array; `reportMapFieldIssues` rejects it there.
  map: z.literal(true).optional(),
}

/**
 * Reports the map contract violations of one field: `options.mapFormat` is
 * valid only on a map field, and a map field is an `Array` whose items are
 * objects with exactly the fields `key` and `value`, in that order.
 */
function reportMapFieldIssues(
  field: FieldDefinition,
  ctx: z.RefinementCtx
): void {
  if (field.map === true && field.type !== "Array") {
    ctx.addIssue({
      code: "custom",
      path: ["map"],
      message: `Field "${field.name}" of type "${field.type}" cannot be a map. "map": true is only valid on an Array field.`,
    })
    return
  }
  if (field.map !== true) {
    if (field.options?.mapFormat !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["options", "mapFormat"],
        message: `Field "${field.name}" cannot use mapFormat. mapFormat is only valid on a map field ("map": true).`,
      })
    }
    return
  }
  const names =
    field.items?.type === "Object"
      ? (field.items.fields ?? []).map((item) => item.name)
      : []
  if (names.length !== 2 || names[0] !== "key" || names[1] !== "value") {
    ctx.addIssue({
      code: "custom",
      path: ["items"],
      message: `Map field "${field.name}" must have object items with exactly the fields "key" and "value", in that order.`,
    })
  }
}

/**
 * Reports every map field below `fields` when the endpoint has an enabled
 * mutation: maps are read-only for now, so the write path never meets one.
 */
function reportMapMutationIssues(
  fields: readonly FieldDefinition[],
  basePath: (string | number)[],
  ctx: z.RefinementCtx
): void {
  for (const [index, field] of fields.entries()) {
    const path = [...basePath, index]
    if (field.map === true) {
      ctx.addIssue({
        code: "custom",
        path,
        message: `Map field "${field.name}" cannot be used with an enabled mutation. Maps are read-only: disable the mutation ("mutation": false) or remove the field.`,
      })
      continue
    }
    if (field.type === "Object" && field.fields) {
      reportMapMutationIssues(field.fields, [...path, "fields"], ctx)
    }
    if (field.type === "Array" && field.items?.fields) {
      reportMapMutationIssues(
        field.items.fields,
        [...path, "items", "fields"],
        ctx
      )
    }
  }
}

/** Zod schema for the options of `Decimal` array items. */
const decimalItemOptionsSchema = z.object({
  precision: z.number().int().min(1).max(MAX_DECIMAL_PRECISION).optional(),
  scale: z.number().int().min(0).max(MAX_DECIMAL_PRECISION).optional(),
})

/**
 * Reports the `precision` and `scale` rules of one options object: valid only
 * on a `Decimal`, both or neither, and `scale` not above `precision`.
 */
function reportDecimalParameterIssues(
  options: { precision?: number; scale?: number } | undefined,
  isDecimal: boolean,
  label: string,
  basePath: (string | number)[],
  ctx: z.RefinementCtx
): void {
  if (options === undefined) {
    return
  }
  const { precision, scale } = options
  if (!isDecimal) {
    for (const key of ["precision", "scale"] as const) {
      if (options[key] !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: [...basePath, key],
          message: `${label} cannot use ${key}. ${key} is only valid on a Decimal field.`,
        })
      }
    }
    return
  }
  if ((precision === undefined) !== (scale === undefined)) {
    ctx.addIssue({
      code: "custom",
      path: basePath,
      message: `${label} must set precision and scale together, or neither.`,
    })
    return
  }
  if (precision !== undefined && scale !== undefined && scale > precision) {
    ctx.addIssue({
      code: "custom",
      path: [...basePath, "scale"],
      message: `${label} has scale ${scale}, which is above its precision ${precision}.`,
    })
  }
}

/**
 * Reports the `precision` and `scale` rules of a field and of its array items.
 */
function reportDecimalOptionIssues(
  field: FieldDefinition,
  ctx: z.RefinementCtx
): void {
  reportDecimalParameterIssues(
    field.options,
    field.type === "Decimal",
    `Field "${field.name}" of type "${field.type}"`,
    ["options"],
    ctx
  )
  if (field.type === "Array" && field.items !== undefined) {
    reportDecimalParameterIssues(
      field.items.options,
      field.items.type === "Decimal",
      `The items of field "${field.name}" (type "${field.items.type}")`,
      ["items", "options"],
      ctx
    )
  }
}

/**
 * Zod schema for field definitions using a discriminated union on "type".
 * Supports recursive nesting via z.lazy for Object fields and Array items.
 *
 * A `superRefine` enforces the per-field auto-fill contract (C6/C12/C14):
 * `options.autoFill` is rejected on every non-`DateTime` member (proving the
 * key is not silently stripped), and a `DateTime` member carrying `autoFill`
 * must have a name and an effective column no longer than
 * {@link AUTO_FILL_NAME_MAX_LENGTH} chars. The top-level-only rule (C13/C17) is
 * enforced separately at the endpoint level.
 */
export const fieldDefinitionSchema: z.ZodType<FieldDefinition> = z
  .lazy(() =>
    z.discriminatedUnion("type", [
      z.object({
        ...fieldIdentity,
        type: z.literal("String"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("Integer"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("BigInt"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("UnsignedInteger"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("Float"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("Decimal"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("Boolean"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("Date"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("DateTime"),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("Object"),
        fields: z.array(fieldDefinitionSchema).min(1),
        options: fieldOptionsSchema.optional(),
      }),
      z.object({
        ...fieldIdentity,
        type: z.literal("Array"),
        items: z.union([
          z.object({
            type: z.enum(primitiveTypes),
            options: decimalItemOptionsSchema.optional(),
          }),
          z.object({
            type: z.literal("Object"),
            fields: z.array(fieldDefinitionSchema).min(1),
          }),
        ]),
        options: fieldOptionsSchema.optional(),
      }),
    ])
  )
  .superRefine((field, ctx) => {
    reportMapFieldIssues(field, ctx)
    reportDecimalOptionIssues(field, ctx)

    if (field.options?.autoFill === undefined) {
      return
    }

    // autoFill is valid only on a DateTime field (C6/C12).
    if (field.type !== "DateTime") {
      ctx.addIssue({
        code: "custom",
        path: ["options", "autoFill"],
        message: `Field "${field.name}" of type "${field.type}" cannot use autoFill. autoFill is only valid on a DateTime field.`,
      })
      return
    }

    // Cap the primary name and column so derived companions stay within the
    // limits (C14).
    if (field.name.length > AUTO_FILL_NAME_MAX_LENGTH) {
      ctx.addIssue({
        code: "custom",
        path: ["name"],
        message: `autoFill field "${field.name}" exceeds the ${AUTO_FILL_NAME_MAX_LENGTH}-character limit. autoFill fields are capped at ${AUTO_FILL_NAME_MAX_LENGTH} chars (128-char limit minus the longest "_month" companion suffix).`,
      })
    }
    if (
      field.column !== undefined &&
      field.column.length > AUTO_FILL_NAME_MAX_LENGTH
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["column"],
        message: `autoFill field "${field.name}" has a column that exceeds the ${AUTO_FILL_NAME_MAX_LENGTH}-character limit. autoFill columns are capped at ${AUTO_FILL_NAME_MAX_LENGTH} chars (128-char limit minus the longest "_month" companion suffix).`,
      })
    }
  })

/**
 * Canonical endpoint-definition schema version emitted by scaffolding and
 * Studio. The redesign drops v1 support with no compatibility shim (DD6).
 */
export const ENDPOINT_SCHEMA_VERSION = "2.0"

/**
 * Checks whether a value is the supported endpoint-definition schema version.
 * Used by create-endpoint / Studio pre-checks to surface the actionable
 * "v1 no longer supported" message before the generic Zod literal error
 * (FR5.1/DD6/C1).
 *
 * @param value - The `version` value read from an endpoint definition.
 * @returns `true` when `value` equals {@link ENDPOINT_SCHEMA_VERSION}.
 */
export function isSupportedVersion(value: unknown): boolean {
  return value === ENDPOINT_SCHEMA_VERSION
}

/**
 * Walks every descendant of the top-level fields (depth > 0) and reports any
 * field carrying `options.autoFill` at its precise Zod path. autoFill is a
 * top-level-only rule (C13/C17); a `superRefine` on the recursive field union
 * cannot know its own depth, so the walk runs at the endpoint level where the
 * top level is known.
 */
function reportNestedAutoFill(
  fields: FieldDefinition[],
  basePath: (string | number)[],
  ctx: z.RefinementCtx
): void {
  for (const [index, field] of fields.entries()) {
    if (field.options?.autoFill !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: [...basePath, index, "options", "autoFill"],
        message: `Field "${field.name}" cannot use autoFill. autoFill is only valid on a top-level field.`,
      })
    }

    if (field.type === "Object" && field.fields) {
      reportNestedAutoFill(field.fields, [...basePath, index, "fields"], ctx)
    }

    if (
      field.type === "Array" &&
      field.items?.type === "Object" &&
      field.items.fields
    ) {
      reportNestedAutoFill(
        field.items.fields,
        [...basePath, index, "items", "fields"],
        ctx
      )
    }
  }
}

/** The message of a `Decimal` that lacks its parameters under a mutation. */
function decimalMutationMessage(name: string): string {
  return `Decimal field "${name}" needs options.precision and options.scale because the endpoint has an enabled mutation. Run "lakeql pull" or set them.`
}

/**
 * Reports every `Decimal` field and `Decimal` array item below `fields` that
 * lacks `precision` and `scale`, when the endpoint has an enabled mutation:
 * the write path (Parquet `DECIMAL`, Hive DDL) cannot guess them. Walks
 * `Object` fields and array items at any depth. `readOnly` fields count,
 * because they are part of the table. Map fields and their children are
 * skipped: an enabled mutation with a map is already an error of its own.
 */
function reportDecimalMutationIssues(
  fields: readonly FieldDefinition[],
  basePath: (string | number)[],
  ctx: z.RefinementCtx
): void {
  for (const [index, field] of fields.entries()) {
    if (field.map === true) {
      continue
    }
    const path = [...basePath, index]
    if (
      field.type === "Decimal" &&
      (field.options?.precision === undefined ||
        field.options.scale === undefined)
    ) {
      ctx.addIssue({
        code: "custom",
        path: [...path, "options"],
        message: decimalMutationMessage(field.name),
      })
    }
    if (field.type === "Object" && field.fields) {
      reportDecimalMutationIssues(field.fields, [...path, "fields"], ctx)
    }
    if (field.type === "Array" && field.items !== undefined) {
      if (
        field.items.type === "Decimal" &&
        (field.items.options?.precision === undefined ||
          field.items.options.scale === undefined)
      ) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "items", "options"],
          message: decimalMutationMessage(field.name),
        })
      }
      if (field.items.fields) {
        reportDecimalMutationIssues(
          field.items.fields,
          [...path, "items", "fields"],
          ctx
        )
      }
    }
  }
}

/**
 * Finds the largest `precision` of all `Decimal` fields and `Decimal` array
 * items of an endpoint, at any depth, maps included. The generated `config`
 * module exports it so the startup check can compare it with the data source.
 *
 * @param definition - The endpoint definition (only `fields` is read).
 * @returns The largest precision, or `undefined` when the endpoint has no
 *   `Decimal` field with a precision.
 */
export function maxDecimalPrecision(definition: {
  fields: readonly FieldDefinition[]
}): number | undefined {
  let max: number | undefined
  const visit = (fields: readonly FieldDefinition[]): void => {
    for (const field of fields) {
      const own =
        field.type === "Decimal"
          ? field.options?.precision
          : field.items?.type === "Decimal"
            ? field.items.options?.precision
            : undefined
      if (own !== undefined && (max === undefined || own > max)) {
        max = own
      }
      if (field.fields) {
        visit(field.fields)
      }
      if (field.items?.fields) {
        visit(field.items.fields)
      }
    }
  }
  visit(definition.fields)
  return max
}

/**
 * Reports the autoFill-vs-mutation contract violations at the endpoint level:
 * an autoFill field requires an enabled `append`/`full_load_append` mutation
 * (C11/C16), and no partition segment may reference a derived companion column
 * in any form (C15/FR6.3). Extracted from the endpoint superRefine to keep each
 * refinement focused.
 */
function reportAutoFillMutationIssues(
  definition: { fields: FieldDefinition[]; mutation?: MutationConfig | false },
  ctx: z.RefinementCtx
): void {
  const { fields, mutation } = definition
  const autoFillFields = fields.filter(
    (field) => field.options?.autoFill !== undefined
  )
  if (autoFillFields.length === 0) {
    return
  }

  const mutationEnabled = mutation !== undefined && mutation !== false
  const loadStrategy = mutationEnabled ? mutation.loadStrategy : undefined
  const autoFillAllowed =
    loadStrategy === "append" || loadStrategy === "full_load_append"

  if (!autoFillAllowed) {
    for (const field of autoFillFields) {
      ctx.addIssue({
        code: "custom",
        path: ["fields", fields.indexOf(field), "options", "autoFill"],
        message: mutationEnabled
          ? `autoFill field "${field.name}" requires loadStrategy "append" or "full_load_append"; "${loadStrategy}" overwrites the dataset and ignores a write-timestamp field.`
          : `autoFill field "${field.name}" requires an enabled mutation with loadStrategy "append" or "full_load_append". Without a write there is nothing to populate.`,
      })
    }
    return
  }

  // The insert method does not populate auto-fill fields. The load-strategy
  // check above runs first, so a full_load + insert definition reports once.
  if (mutation && effectiveWriteMethod(mutation) === "insert") {
    for (const field of autoFillFields) {
      ctx.addIssue({
        code: "custom",
        path: ["fields", fields.indexOf(field), "options", "autoFill"],
        message: `autoFill field "${field.name}" requires writeMethod "storage"; the insert method does not populate auto-fill fields.`,
      })
    }
    return
  }

  // Reject any partition segment whose fieldName is a derived companion name,
  // in ANY form (bare `event_year` or `event_year:year`) (C15/FR6.3).
  if (!mutationEnabled || typeof mutation.partitioning !== "string") {
    return
  }

  const companionNames = new Set(
    autoFillFields.flatMap((field) => autoFillCompanionNames(field))
  )
  for (const segment of mutation.partitioning.split("/")) {
    const [segmentField = ""] = segment.split(":")
    if (companionNames.has(segmentField)) {
      const primary = segmentField.replace(/_(?:year|month)$/u, "")
      ctx.addIssue({
        code: "custom",
        path: ["mutation", "partitioning"],
        message: `Partition segment "${segment}" references derived companion column "${segmentField}", which is not a valid partition source. Use the primary field's component form, e.g. "${primary}:year".`,
      })
    }
  }
}

/**
 * Reports partition segments whose form does not fit the referenced top-level
 * field: Date/DateTime fields need a component (`event:year`), Date fields only
 * accept {@link datePartitioningComponents}, and every other primitive field
 * must be used bare. Segments that match no field, match more
 * than one field, or reference Object/Array fields are not reported here.
 */
function reportPartitionFieldTypeIssues(
  definition: { fields: FieldDefinition[]; mutation?: MutationConfig | false },
  ctx: z.RefinementCtx
): void {
  const { fields, mutation } = definition
  if (
    mutation === undefined ||
    mutation === false ||
    typeof mutation.partitioning !== "string"
  ) {
    return
  }

  for (const segment of mutation.partitioning.split("/")) {
    const [segmentField = "", component] = segment.split(":")
    const matches = fields.filter((field) => field.name === segmentField)
    const field = matches.length === 1 ? matches[0] : undefined
    if (
      field === undefined ||
      field.type === "Object" ||
      field.type === "Array"
    ) {
      continue
    }

    const isDate = field.type === "Date" || field.type === "DateTime"
    if (isDate && component === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["mutation", "partitioning"],
        message: `Partition segment "${segment}" references ${field.type} field "${segmentField}" without a date component. Use a component form, e.g. "${segmentField}:year".`,
      })
    } else if (!isDate && component !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["mutation", "partitioning"],
        message: `Partition segment "${segment}" uses a date component, which is only valid on Date/DateTime fields; "${segmentField}" is a ${field.type} field. Use "${segmentField}" to partition by its raw value.`,
      })
    } else if (
      field.type === "Date" &&
      component !== undefined &&
      partitioningComponents.includes(component as PartitioningComponent) &&
      !(datePartitioningComponents as readonly string[]).includes(component)
    ) {
      // Unknown components are already reported by the grammar check.
      ctx.addIssue({
        code: "custom",
        path: ["mutation", "partitioning"],
        message: `Partition segment "${segment}" uses the time component "${component}" on Date field "${segmentField}", which has no time of day. Use one of: ${datePartitioningComponents.join(", ")}, or change the field to DateTime.`,
      })
    }
  }
}

/**
 * Zod schema for the complete endpoint definition format.
 */
export const endpointDefinitionSchema = z
  .object({
    version: z.literal(ENDPOINT_SCHEMA_VERSION),
    tableName: z.string().regex(metadataFieldPattern),
    catalog: z.string().regex(metadataFieldPattern),
    schema: z.string().regex(metadataFieldPattern),
    /** Name of the configured DataSource this endpoint targets. When omitted, generation uses `"default"`. */
    dataSource: z.string().min(1).optional(),
    fields: z.array(fieldDefinitionSchema),
    mutation: mutationSchema.optional(),
  })
  .superRefine((definition, ctx) => {
    // (a) Top-level-only rule: reject autoFill on any nested descendant (C13/C17).
    for (const [index, field] of definition.fields.entries()) {
      if (field.type === "Object" && field.fields) {
        reportNestedAutoFill(field.fields, ["fields", index, "fields"], ctx)
      }

      if (
        field.type === "Array" &&
        field.items?.type === "Object" &&
        field.items.fields
      ) {
        reportNestedAutoFill(
          field.items.fields,
          ["fields", index, "items", "fields"],
          ctx
        )
      }
    }

    // (d) A top-level field must not be named like a filter group key. Nested
    // fields never reach the filter input, so they may use the names.
    for (const [index, field] of definition.fields.entries()) {
      if (isReservedFieldName(field.name)) {
        ctx.addIssue({
          code: "custom",
          message: `A top-level field name must not be one of ${RESERVED_FIELD_NAMES.map((name) => `"${name}"`).join(", ")} (compared case-insensitively): the filter input uses them to group conditions.`,
          path: ["fields", index, "name"],
        })
      }
    }

    // (b) autoFill requires an enabled append/full_load_append mutation, and no
    // partition segment may reference a derived companion column (C11/C15/C16).
    reportAutoFillMutationIssues(definition, ctx)

    // (c) Partition segments must match their field's type.
    reportPartitionFieldTypeIssues(definition, ctx)

    // (e) Map fields are read-only.
    if (definition.mutation !== undefined && definition.mutation !== false) {
      reportMapMutationIssues(definition.fields, ["fields"], ctx)
      // (f) Decimal fields need precision and scale to be written.
      reportDecimalMutationIssues(definition.fields, ["fields"], ctx)
    }
  })

export type EndpointDefinitionFormat = z.infer<typeof endpointDefinitionSchema>

/**
 * A single validation issue with its exact path.
 */
export interface FlatEndpointIssue {
  /** Path of the offending value, for example `["mutation", "writeMethod"]`. */
  path: (string | number)[]
  /** Human-readable description of the problem. */
  message: string
}

/**
 * Flattens a parse error of the endpoint schema into a list of issues at their
 * exact paths. Zod reports an invalid value inside the `mutation` union only as
 * a generic `invalid_union` at `mutation`; this unwraps it into the issues of
 * the mutation object branch, prefixed with `mutation`.
 *
 * @param error - The error from parsing with {@link endpointDefinitionSchema}.
 * @returns The issues with exact paths. Issues other than the `mutation` union are returned unchanged.
 */
export function flattenEndpointIssues(error: z.ZodError): FlatEndpointIssue[] {
  const flat: FlatEndpointIssue[] = []
  for (const issue of error.issues) {
    // Branch selection is by position and must match the member order of
    // `mutationSchema`: [z.literal(false), mutationConfigSchema].
    const objectBranch =
      issue.code === "invalid_union" &&
      issue.path.length === 1 &&
      issue.path[0] === "mutation"
        ? issue.errors[1]
        : undefined
    if (objectBranch === undefined || objectBranch.length === 0) {
      flat.push({
        path: issue.path as (string | number)[],
        message: issue.message,
      })
      continue
    }
    for (const nested of objectBranch) {
      flat.push({
        path: ["mutation", ...(nested.path as (string | number)[])],
        message: nested.message,
      })
    }
  }
  return flat
}

/**
 * Checks for duplicate field names at the same nesting level within a list of field definitions.
 * Returns an array of objects describing each duplicate found, including the field name and path.
 */
export function findDuplicateFieldNames(
  fields: FieldDefinition[],
  path: string[] = []
): { name: string; path: string[] }[] {
  const duplicates: { name: string; path: string[] }[] = []
  const seen = new Set<string>()

  for (const field of fields) {
    if (seen.has(field.name)) {
      duplicates.push({ name: field.name, path })
    } else {
      seen.add(field.name)
    }

    // Recurse into nested Object fields
    if (field.type === "Object" && field.fields) {
      duplicates.push(
        ...findDuplicateFieldNames(field.fields, [...path, field.name])
      )
    }

    // Recurse into Array items that are Objects
    if (
      field.type === "Array" &&
      field.items?.type === "Object" &&
      field.items.fields
    ) {
      duplicates.push(
        ...findDuplicateFieldNames(field.items.fields, [
          ...path,
          field.name,
          "items",
        ])
      )
    }
  }

  return duplicates
}
