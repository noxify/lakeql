import type { FieldDefinition } from "@lakeql/schema-generator/endpoint-schema"
import {
  autoFillCompanionNames,
  checkPartitionSegment,
  collapseEmptyPartitioning,
  collectDuplicateColumnIssues,
  collectDuplicateFieldIssues,
  collectReservedNameIssues,
  collectValidationFitIssues,
  endpointDefinitionSchema,
  findUncompilablePatterns,
  flattenEndpointIssues,
  effectiveWriteMethod,
} from "@lakeql/schema-generator/endpoint-schema"

import type { ColumnDecisionVariant } from "./field-ops"
import { columnDecisionVariant } from "./field-ops"
import { toDefinition } from "./mapping"
import type { EditorField, EditorState } from "./model"
import {
  isResolvedPartitionSegment,
  serializePartitionSegments,
} from "./partitioning"

/**
 * A single schema-level issue, mapped to the responsible editor field when the
 * issue's path resolves to one.
 */
export interface SchemaDiagnostic {
  /** The issue's JSON path within the candidate definition. */
  path: (string | number)[]
  /** Human-readable message from the schema. */
  message: string
  /** The `id` of the editor field the issue resolves to, when any. */
  fieldId?: string
}

/**
 * A duplicate-field-name finding, mapped to the offending field's `id`.
 */
export interface DuplicateDiagnostic {
  /** The duplicated field name. */
  name: string
  /** The nesting path (field names) at which the duplicate occurs. */
  path: string[]
  /** The `id` of the duplicate editor field, when it can be resolved. */
  fieldId?: string
}

/**
 * A duplicate effective column, mapped to the offending field's `id`. Two
 * fields of one level resolve to the same data-source column (compared
 * case-insensitively), possibly through an auto-fill companion column.
 */
export interface DuplicateColumnDiagnostic {
  /** The name of the field the finding is attributed to. */
  name: string
  /** The effective column of that field, as written. */
  column: string
  /** The nesting path (field names) of the level holding the duplicate. */
  path: string[]
  /** The shared validator's message, which names both spellings. */
  message: string
  /** The `id` of the editor field, when it can be resolved. */
  fieldId?: string
}

/**
 * A Studio-only finding for an imported field whose link to its data-source
 * column is unclear: it was renamed without a `column`, or moved to another
 * level. It blocks export until the author keeps the imported column or
 * treats the field as a new column.
 */
export interface ColumnDecisionDiagnostic {
  /** Which decision is pending. */
  variant: ColumnDecisionVariant
  /** The field's current name. */
  name: string
  /** The effective column the field had when it was imported. */
  importedColumn: string
  /** The `id` of the editor field. */
  fieldId: string
}

/**
 * An unconstructible-regex finding: a `regex` validation whose pattern throws
 * when passed to `new RegExp(pattern)`.
 */
export interface BadRegexDiagnostic {
  /** The offending pattern string. */
  pattern: string
  /** The error thrown while constructing the `RegExp`. */
  message: string
  /** The `id` of the editor field carrying the pattern. */
  fieldId: string
}

/**
 * A non-finite numeric-bound finding: a `min`/`max` validation whose `value` is
 * `NaN` or infinite. The schema's `z.number()` admits these (they are
 * `typeof === "number"`), but `JSON.stringify` serializes them as `null`,
 * producing a file the CLI rejects — so the gate must block it.
 */
export interface BadNumberDiagnostic {
  /** The validation kind carrying the bad value. */
  kind: "min" | "max"
  /** The non-finite value (`NaN` or `±Infinity`). */
  value: number
  /** The `id` of the editor field carrying the bound. */
  fieldId: string
}

/**
 * A field whose `min` bound is greater than its `max` bound, so no value can
 * pass. The message is the shared validator's.
 */
export interface BoundsConflictDiagnostic {
  /** The shared validator's message, which names the field and both bounds. */
  message: string
  /** The `id` of the editor field carrying the bounds, when it resolves. */
  fieldId?: string
}

/**
 * A reserved-name collision: a declared top-level field whose name equals an
 * auto-fill field's own name or one of its derived companion columns
 * (`<name>_year`/`<name>_month`). Mirrors
 * `findReservedNameCollisions` (C3/C14) — under Option Y the companions are
 * computed, never stored, so a plain duplicate check cannot catch them.
 */
export interface ReservedNameDiagnostic {
  /** The colliding declared field's name. */
  name: string
  /** The `id` of the colliding editor field, when it resolves. */
  fieldId?: string
}

/**
 * An invalid `autoFill` placement: `autoFill` is only valid on a top-level
 * `DateTime` field (C12/C13/C17). This finding covers a non-`DateTime`
 * auto-fill field and an auto-fill field nested at any depth inside an `Object`
 * or an `Array`-of-`Object`.
 */
export interface AutoFillPlacementDiagnostic {
  /** The offending field's name. */
  name: string
  /** Why the placement is invalid. */
  reason: "non-datetime" | "nested"
  /** The `id` of the offending editor field, when it resolves. */
  fieldId?: string
}

/**
 * An `autoFill` field without a compatible enabled mutation: `autoFill`
 * requires an enabled `append`/`full_load_append` mutation (C11/C16) that uses
 * the `storage` write method. `full_load`, a disabled/absent mutation and the
 * `insert` write method are all invalid.
 */
export interface AutoFillMutationDiagnostic {
  /** The auto-fill field's name. */
  name: string
  /**
   * Why the auto-fill field is invalid. `"mutation-disabled"`: no enabled
   * mutation. `"load-strategy"`: the load strategy overwrites the dataset.
   * `"insert"`: the write method is `"insert"`, which does not populate
   * auto-fill fields. The load-strategy reason wins when both apply, matching
   * the endpoint schema.
   */
  reason: "mutation-disabled" | "load-strategy" | "insert"
  /** The `id` of the auto-fill editor field, when it resolves. */
  fieldId?: string
}

/**
 * A partition-string segment that references a derived companion column
 * (`<name>_year`/`<name>_month`) in any form (C15/FR6.3). Companion columns are
 * categorically not a partition source; the author should use the primary
 * field's component form (`<name>:year`).
 */
export interface CompanionPartitionDiagnostic {
  /** The offending partition segment (e.g. `event_year` or `event_year:year`). */
  segment: string
  /** The companion column name the segment references. */
  companionName: string
  /** The primary auto-fill field name to use instead (for the hint). */
  primaryName: string
}

/**
 * A partition segment that does not point at exactly one usable top-level
 * field, or that repeats the Hive key of an earlier segment.
 *
 * Partition segments are stored by field id. A segment imported from a
 * `endpoint.json` whose name matches no top-level field, or more than one,
 * stays "unresolved" (it keeps its raw name so the file round-trips unchanged).
 * The schema only checks the segment's grammar, not that the field exists, so
 * without this finding a well-formed segment such as `ghost:year` would pass
 * the gate and produce a definition the runtime cannot partition by.
 *
 * The same finding covers a segment that names an `Object` or `Array` field,
 * whether bound to the field by id or unresolved: such a value would be written
 * as `[object Object]`, putting every record in one partition.
 */
export interface UnresolvedPartitionDiagnostic {
  /** The segment's raw field name, exactly as imported. */
  name: string
  /** The segment's raw component text, present only for `name:component`. */
  component?: string
  /**
   * Why the segment is unusable: `missing` when no top-level field has the
   * name, `ambiguous` when more than one does, `Object` or `Array` when the
   * one field with the name has that container type, `nested` when the
   * segment is bound to a field that now sits inside an Object or Array and
   * so is not top-level, `duplicate-key` when an earlier segment already
   * writes the same Hive key.
   */
  reason:
    | "missing"
    | "ambiguous"
    | "Object"
    | "Array"
    | "nested"
    | "duplicate-key"
  /**
   * The `id` of the named field, present only for an `Object` / `Array` /
   * `nested` reason.
   */
  fieldId?: string
}

/**
 * The result of the "valid for export" gate.
 *
 * `validForExport` is the single boolean the export path consumes. It is the
 * conjunction of a schema parse, the absence of duplicate field names, every
 * `regex` pattern being constructible, every `min`/`max` bound being a finite
 * number, the four auto-fill rules (reserved-name collision, valid placement, a
 * compatible enabled mutation, and no companion-column partition segment), and
 * every partition segment pointing at exactly one top-level field that is not
 * an `Object` or `Array`. Each failure kind is reported separately and, where possible, keyed to the editor field
 * `id` so the UI can render inline diagnostics.
 */
export interface ValidationResult {
  /** Whether the current state may be exported. */
  validForExport: boolean
  /** Schema parse issues, empty when the candidate parses. */
  schemaIssues: SchemaDiagnostic[]
  /** Duplicate field names, empty when there are none. */
  duplicates: DuplicateDiagnostic[]
  /** Duplicate effective columns at one level, empty when there are none. */
  duplicateColumns: DuplicateColumnDiagnostic[]
  /**
   * Pending column decisions of imported fields (renamed or moved), empty when
   * none is open.
   */
  columnDecisions: ColumnDecisionDiagnostic[]
  /** Unconstructible regex patterns, empty when all are constructible. */
  badRegex: BadRegexDiagnostic[]
  /** Non-finite `min`/`max` bounds, empty when every bound is finite. */
  badNumber: BadNumberDiagnostic[]
  /** Reserved-name collisions against auto-fill names/companions (C3/C14). */
  reservedNames: ReservedNameDiagnostic[]
  /** Invalid `autoFill` placements (non-DateTime or nested, C12/C13/C17). */
  autoFillPlacement: AutoFillPlacementDiagnostic[]
  /** Auto-fill fields lacking a compatible enabled mutation (C11/C16). */
  autoFillMutation: AutoFillMutationDiagnostic[]
  /** Partition segments referencing a derived companion column (C15/FR6.3). */
  companionPartition: CompanionPartitionDiagnostic[]
  /**
   * Partition segments naming no usable top-level field: missing, ambiguous,
   * an `Object` / `Array` field, a field that is not top-level, or a segment
   * repeating an earlier segment's Hive key.
   */
  unresolvedPartition: UnresolvedPartitionDiagnostic[]
  /** Fields whose `min` is greater than their `max`, empty when none. */
  boundsConflict: BoundsConflictDiagnostic[]
}

/**
 * Walks the editor fields and, for the subset of a definition path that
 * addresses a field, returns that field so a diagnostic can be keyed to its
 * `id`.
 *
 * The candidate definition mirrors the editor tree one-to-one (same field
 * order, same nesting), so a path such as `["fields", 0, "fields", 1]` selects
 * a concrete editor field.
 */
function resolveFieldByPath(
  state: EditorState,
  path: (string | number)[]
): EditorField | undefined {
  // The container currently being indexed. Starts at the top-level fields.
  let fields: EditorField[] | undefined = state.fields
  // The deepest field resolved so far. An issue addressing a field's own
  // children container (e.g. `[..., "fields"]` for an empty Object) keys to
  // this field.
  let current: EditorField | undefined
  let index = 0

  while (index < path.length) {
    const segment = path[index]

    if (segment === "fields") {
      // Descend into the current field's `fields` (or the top-level fields).
      fields =
        current === undefined
          ? state.fields
          : current.type === "Object"
            ? current.fields
            : undefined
      index += 1
      continue
    }

    if (segment === "items") {
      // Descend into the array item's fields.
      fields =
        current?.type === "Array" && current.items?.type === "Object"
          ? current.items.fields
          : undefined
      index += 1
      continue
    }

    if (typeof segment === "number") {
      if (fields === undefined) {
        return current
      }
      current = fields[segment]
      index += 1
      continue
    }

    // Any other segment (e.g. "options", "name") refers to a property of the
    // already-resolved field; stop descending.
    break
  }

  return current
}

/**
 * Resolves the editor field that owns a path produced by the shared validator's
 * pure checks: `fields.<i>`, then `fields.<j>` for an `Object` child or
 * `items.fields.<j>` for an `Array`-of-`Object` child, then any property path
 * of the resolved field (`options`, `name`, ...), which is ignored.
 *
 * The candidate definition mirrors the editor tree one-to-one, so the indexes
 * select the same field in the editor state.
 */
function resolveFieldByIndexPath(
  state: EditorState,
  path: (string | number)[]
): EditorField | undefined {
  let fields: EditorField[] | undefined = state.fields
  let current: EditorField | undefined
  let index = 0

  while (index < path.length) {
    const segment = path[index]
    if (segment === "fields") {
      fields =
        current === undefined
          ? state.fields
          : current.type === "Object"
            ? current.fields
            : undefined
      index += 1
    } else if (segment === "items") {
      fields =
        current?.type === "Array" && current.items?.type === "Object"
          ? current.items.fields
          : undefined
      // `items` is always followed by the `fields` it already selected.
      index += path[index + 1] === "fields" ? 2 : 1
    } else if (typeof segment === "number") {
      current = fields?.[segment]
      index += 1
    } else {
      break
    }
  }

  return current
}

/**
 * Collects every `min`/`max` validation whose numeric `value` is not finite
 * (`NaN` or `±Infinity`), pairing each with the editor field it came from.
 *
 * The schema's `z.number()` accepts these values, but exporting them through
 * `JSON.stringify` emits `null`, which the CLI then rejects on import. Keying
 * the finding to the field `id` lets the UI surface it inline, and counting it
 * against the gate keeps the "valid for export ⇒ CLI-consumable" guarantee.
 *
 * Mirrors the editor tree and candidate definition in lockstep.
 */
function collectNonFiniteNumericBounds(
  editorFields: EditorField[],
  defFields: FieldDefinition[]
): BadNumberDiagnostic[] {
  const findings: BadNumberDiagnostic[] = []

  const walk = (editors: EditorField[], defs: FieldDefinition[]): void => {
    for (const [i, def] of defs.entries()) {
      const editor = editors[i]
      if (editor === undefined) {
        continue
      }

      for (const validation of def.options?.validations ?? []) {
        if (validation.type !== "min" && validation.type !== "max") {
          continue
        }
        if (!Number.isFinite(validation.value)) {
          findings.push({
            kind: validation.type,
            value: validation.value,
            fieldId: editor.id,
          })
        }
      }

      if (def.type === "Object" && def.fields !== undefined) {
        walk(editor.fields ?? [], def.fields)
      } else if (
        def.type === "Array" &&
        def.items?.type === "Object" &&
        def.items.fields !== undefined
      ) {
        walk(editor.items?.fields ?? [], def.items.fields)
      }
    }
  }

  walk(editorFields, defFields)
  return findings
}

/**
 * Resolves the editor fields that own a duplicate finding so the diagnostic can
 * carry its `id`. The finding's `path` is a list of field names; the duplicate
 * is the second occurrence of `name` at that level. When several parents share
 * a name, every one of them is followed, so the result holds one id per
 * container that has the duplicate, in tree order.
 */
function resolveDuplicateFields(
  state: EditorState,
  name: string,
  path: string[]
): string[] {
  const walk = (fields: EditorField[], rest: string[]): string[] => {
    const [head, ...tail] = rest
    if (head === undefined) {
      // The duplicate is the second field sharing `name` at this level.
      const matches = fields.filter((field) => field.name === name)
      return matches[1] === undefined ? [] : [matches[1].id]
    }
    return fields
      .filter((field) => field.name === head)
      .flatMap((parent) => {
        const children =
          parent.type === "Object"
            ? parent.fields
            : parent.type === "Array" && parent.items?.type === "Object"
              ? parent.items.fields
              : undefined
        return children === undefined ? [] : walk(children, tail)
      })
  }
  return walk(state.fields, path)
}

/**
 * Resolves a top-level editor field by name, returning its `id` when exactly
 * one top-level field carries that name. Returns `undefined` when none or more
 * than one match, so a collision diagnostic never points at an ambiguous field.
 */
function topLevelFieldIdByName(
  state: EditorState,
  name: string
): string | undefined {
  const matches = state.fields.filter((field) => field.name === name)
  return matches.length === 1 ? matches[0]?.id : undefined
}

/**
 * Collects reserved-name collisions among top-level fields through the shared
 * check (C3/C14), and keys each to the colliding editor field's `id` when it
 * resolves.
 */
function collectReservedNameCollisions(
  state: EditorState,
  candidate: { fields: FieldDefinition[] }
): ReservedNameDiagnostic[] {
  return collectReservedNameIssues(candidate).map((collision) => {
    const fieldId = topLevelFieldIdByName(state, collision.name)
    return {
      name: collision.name,
      ...(fieldId === undefined ? {} : { fieldId }),
    }
  })
}

/**
 * Collects invalid `autoFill` placements (C12/C13/C17): a non-`DateTime`
 * auto-fill field at the top level, and an auto-fill field nested at any depth
 * inside an `Object` or `Array`-of-`Object`. Keys each to the offending editor
 * field's `id` by walking the editor tree in lockstep with the definition.
 */
function collectAutoFillPlacement(
  editorFields: EditorField[],
  defFields: FieldDefinition[]
): AutoFillPlacementDiagnostic[] {
  const findings: AutoFillPlacementDiagnostic[] = []

  // Top level: a non-DateTime auto-fill field is an invalid placement. A
  // top-level DateTime auto-fill field is valid here (other rules check it).
  for (const [i, def] of defFields.entries()) {
    if (def.options?.autoFill === undefined || def.type === "DateTime") {
      continue
    }
    const editor = editorFields[i]
    findings.push({
      name: def.name,
      reason: "non-datetime",
      ...(editor === undefined ? {} : { fieldId: editor.id }),
    })
  }

  // Nested (depth > 0): any auto-fill field inside an Object or
  // Array-of-Object is invalid regardless of type.
  const walkNested = (
    editors: EditorField[],
    defs: FieldDefinition[]
  ): void => {
    for (const [i, def] of defs.entries()) {
      const editor = editors[i]
      if (def.options?.autoFill !== undefined) {
        findings.push({
          name: def.name,
          reason: "nested",
          ...(editor === undefined ? {} : { fieldId: editor.id }),
        })
      }
      if (def.type === "Object" && def.fields !== undefined) {
        walkNested(editor?.fields ?? [], def.fields)
      } else if (
        def.type === "Array" &&
        def.items?.type === "Object" &&
        def.items.fields !== undefined
      ) {
        walkNested(editor?.items?.fields ?? [], def.items.fields)
      }
    }
  }

  for (const [i, def] of defFields.entries()) {
    const editor = editorFields[i]
    if (def.type === "Object" && def.fields !== undefined) {
      walkNested(editor?.fields ?? [], def.fields)
    } else if (
      def.type === "Array" &&
      def.items?.type === "Object" &&
      def.items.fields !== undefined
    ) {
      walkNested(editor?.items?.fields ?? [], def.items.fields)
    }
  }

  return findings
}

/**
 * Collects auto-fill fields lacking a compatible enabled mutation (C11/C16).
 * `autoFill` is valid only with an enabled `append`/`full_load_append`
 * mutation using the `storage` write method; `full_load`, a disabled/absent
 * mutation and the `insert` write method all invalidate it.
 */
function collectAutoFillMutation(
  state: EditorState,
  defFields: FieldDefinition[]
): AutoFillMutationDiagnostic[] {
  const autoFillTop = defFields
    .map((def, index) => ({ def, index }))
    .filter(({ def }) => def.options?.autoFill !== undefined)
  if (autoFillTop.length === 0) {
    return []
  }

  const { mutation } = state
  const strategy = mutation.enabled ? mutation.loadStrategy : undefined
  const allowed = strategy === "append" || strategy === "full_load_append"
  // The load-strategy reason wins over the write method, matching the schema.
  let reason: AutoFillMutationDiagnostic["reason"] | undefined
  if (!mutation.enabled) {
    reason = "mutation-disabled"
  } else if (!allowed) {
    reason = "load-strategy"
  } else if (effectiveWriteMethod(mutation) === "insert") {
    reason = "insert"
  }
  if (reason === undefined) {
    return []
  }

  return autoFillTop.map(({ def, index }) => {
    const editor = state.fields[index]
    return {
      name: def.name,
      reason,
      ...(editor === undefined ? {} : { fieldId: editor.id }),
    }
  })
}

/**
 * Collects partition-string segments referencing a derived companion column
 * (C15/FR6.3). Only runs when a top-level auto-fill field exists and the
 * mutation carries a string partition value; every segment whose field name is
 * a companion name is rejected, in any form (bare or with a `:component`).
 */
function collectCompanionPartition(
  state: EditorState,
  defFields: FieldDefinition[]
): CompanionPartitionDiagnostic[] {
  const { mutation } = state
  if (!mutation.enabled || mutation.partitioning === false) {
    return []
  }
  const partitionString = serializePartitionSegments(
    mutation.partitioning,
    state.fields
  )

  // Map each companion name to its primary auto-fill field name for the hint.
  const companionToPrimary = new Map<string, string>()
  for (const def of defFields) {
    if (def.options?.autoFill === undefined) {
      continue
    }
    for (const companion of autoFillCompanionNames(def)) {
      if (!companionToPrimary.has(companion)) {
        companionToPrimary.set(companion, def.name)
      }
    }
  }
  if (companionToPrimary.size === 0) {
    return []
  }

  const findings: CompanionPartitionDiagnostic[] = []
  for (const segment of partitionString.split("/")) {
    const [segmentField = ""] = segment.split(":")
    const primaryName = companionToPrimary.get(segmentField)
    if (primaryName !== undefined) {
      findings.push({ segment, companionName: segmentField, primaryName })
    }
  }
  return findings
}

/** Finds an editor field by id anywhere in the tree. */
function findEditorFieldById(
  fields: EditorField[],
  fieldId: string
): EditorField | undefined {
  for (const field of fields) {
    if (field.id === fieldId) {
      return field
    }
    const children =
      field.type === "Object"
        ? field.fields
        : field.type === "Array" && field.items?.type === "Object"
          ? field.items.fields
          : undefined
    const nested =
      children === undefined
        ? undefined
        : findEditorFieldById(children, fieldId)
    if (nested !== undefined) {
      return nested
    }
  }
  return undefined
}

/**
 * Collects empty `regex` patterns. `new RegExp("")` constructs, so the schema
 * check passes, but the inline validation rejects an empty pattern and the gate
 * must agree.
 */
function collectEmptyPatterns(
  editorFields: EditorField[],
  defFields: FieldDefinition[]
): BadRegexDiagnostic[] {
  const findings: BadRegexDiagnostic[] = []
  const walk = (editors: EditorField[], defs: FieldDefinition[]): void => {
    for (const [i, def] of defs.entries()) {
      const editor = editors[i]
      if (editor === undefined) {
        continue
      }
      for (const validation of def.options?.validations ?? []) {
        if (validation.type === "regex" && validation.pattern === "") {
          findings.push({
            pattern: "",
            message: "Enter a regular expression pattern.",
            fieldId: editor.id,
          })
        }
      }
      if (def.type === "Object" && def.fields !== undefined) {
        walk(editor.fields ?? [], def.fields)
      } else if (
        def.type === "Array" &&
        def.items?.type === "Object" &&
        def.items.fields !== undefined
      ) {
        walk(editor.items?.fields ?? [], def.items.fields)
      }
    }
  }
  walk(editorFields, defFields)
  return findings
}

/**
 * Collects the partition segments that do not point at a usable top-level
 * field, in segment order.
 *
 * A segment bound to a field by id always names a field, so it is only checked
 * for a container type (`Object` / `Array`). An unresolved segment is checked
 * against the current top-level fields through the shared
 * {@link checkPartitionSegment}: no match is `missing`, several are
 * `ambiguous`, exactly one match is fine unless that field is an `Object` or
 * `Array` (the exported name resolves on its own, even though the stored
 * segment never got its id).
 *
 * The shared check deliberately skips two kinds of unresolved segment so one
 * mistake is never reported twice: a segment whose syntax the schema already
 * rejects, and a segment naming a derived companion column, which
 * {@link collectCompanionPartition} reports with a more precise hint.
 *
 * @param state - The live editor state.
 * @param defFields - The candidate definition's top-level fields.
 * @returns One finding per offending segment, in segment order.
 */
function collectUnresolvedPartition(
  state: EditorState,
  defFields: FieldDefinition[]
): UnresolvedPartitionDiagnostic[] {
  const { mutation } = state
  if (!mutation.enabled || mutation.partitioning === false) {
    return []
  }

  const findings: UnresolvedPartitionDiagnostic[] = []
  for (const segment of mutation.partitioning) {
    if (isResolvedPartitionSegment(segment)) {
      const field = state.fields.find((entry) => entry.id === segment.fieldId)
      if (field === undefined) {
        const nested = findEditorFieldById(state.fields, segment.fieldId)
        if (nested !== undefined) {
          findings.push({
            name: nested.name,
            ...(segment.component === undefined
              ? {}
              : { component: segment.component }),
            reason: "nested",
            fieldId: nested.id,
          })
        }
        continue
      }
      if (field.type === "Object" || field?.type === "Array") {
        findings.push({
          name: field.name,
          ...(segment.component === undefined
            ? {}
            : { component: segment.component }),
          reason: field.type,
          fieldId: field.id,
        })
      }
      continue
    }

    const { unresolvedName: name, component } = segment
    const raw = component === undefined ? name : `${name}:${component}`
    const problem = checkPartitionSegment(defFields, raw)
    if (problem === undefined) {
      continue
    }
    const fieldId =
      problem === "Object" || problem === "Array"
        ? topLevelFieldIdByName(state, name)
        : undefined
    findings.push({
      name,
      ...(component === undefined ? {} : { component }),
      reason: problem,
      ...(fieldId === undefined ? {} : { fieldId }),
    })
  }
  return findings
}

/**
 * Collects the partition segments that write a Hive key an earlier segment
 * already wrote (`region/region`, or `at:year/at:year`), in segment order. The
 * key is the component when there is one, else the field name. A segment that
 * {@link collectUnresolvedPartition} reports is skipped, so one mistake is never
 * reported twice; this matches the shared validator, which also leaves such a
 * segment out of its key set.
 *
 * @param state - The live editor state.
 * @param defFields - The candidate definition's top-level fields.
 * @returns One finding per repeated key, in segment order.
 */
function collectDuplicatePartitionKeys(
  state: EditorState,
  defFields: FieldDefinition[]
): UnresolvedPartitionDiagnostic[] {
  const { mutation } = state
  if (!mutation.enabled || mutation.partitioning === false) {
    return []
  }

  const findings: UnresolvedPartitionDiagnostic[] = []
  const seenKeys = new Set<string>()
  for (const segment of mutation.partitioning) {
    const name = isResolvedPartitionSegment(segment)
      ? findEditorFieldById(state.fields, segment.fieldId)?.name
      : segment.unresolvedName
    if (name === undefined) {
      continue
    }
    const { component } = segment
    const raw = component === undefined ? name : `${name}:${component}`
    if (checkPartitionSegment(defFields, raw) !== undefined) {
      continue
    }
    const key = component ?? name
    if (seenKeys.has(key)) {
      findings.push({
        name,
        ...(component === undefined ? {} : { component }),
        reason: "duplicate-key",
      })
    }
    seenKeys.add(key)
  }
  return findings
}

/**
 * Collects the `min` greater than `max` findings through the shared validator's
 * validation-fit check, keeping only that kind (its path ends at the
 * `validations` list), and keys each to the editor field that owns the bounds.
 */
function collectBoundsConflicts(
  state: EditorState,
  candidate: { fields: FieldDefinition[] }
): BoundsConflictDiagnostic[] {
  return collectValidationFitIssues(candidate)
    .filter((issue) => issue.path.at(-1) === "validations")
    .map((issue) => {
      const field = resolveFieldByIndexPath(state, issue.path)
      return {
        message: issue.message,
        ...(field === undefined ? {} : { fieldId: field.id }),
      }
    })
}

/**
 * The message for an enabled by-field partitioning with no segments chosen.
 */
export const EMPTY_PARTITIONING_MESSAGE =
  'Choose at least one partition field, or set partitioning to "Off".'

/**
 * Collapses the schema issues an empty by-field selection produces into one.
 *
 * With "By field / custom format" active and no segments chosen, the exported
 * partitioning is the empty string, which the schema rejects twice at the same
 * path (minimum length, and the partition-format check) with raw validator
 * wording. Both describe one problem, so they are replaced, at the position of
 * the first, by a single issue with {@link EMPTY_PARTITIONING_MESSAGE}, through
 * the shared `collapseEmptyPartitioning`. The trigger (no segments in the editor
 * state) and the wording stay here. The gate still blocks export; only the
 * count and the wording change.
 *
 * Only the no-segments case is collapsed: a non-empty selection whose string is
 * still invalid (for example a segment naming an unnamed field) keeps the
 * schema's own messages.
 *
 * @param state - The live editor state.
 * @param issues - The raw schema issues.
 * @returns The issues with an empty selection reported once.
 */
function collapseEmptyPartitionSelection(
  state: EditorState,
  issues: SchemaDiagnostic[]
): SchemaDiagnostic[] {
  const { mutation } = state
  const emptySelection =
    mutation.enabled &&
    mutation.partitioning !== false &&
    mutation.partitioning.length === 0
  if (!emptySelection) {
    return issues
  }
  return collapseEmptyPartitioning(issues, EMPTY_PARTITIONING_MESSAGE)
}

/**
 * Collects the pending column decisions of imported fields, in tree order. A
 * field is checked against the container it sits in now, so a descendant of a
 * moved parent raises nothing.
 */
function collectColumnDecisions(
  fields: EditorField[],
  parentId: string | null,
  findings: ColumnDecisionDiagnostic[] = []
): ColumnDecisionDiagnostic[] {
  for (const field of fields) {
    const variant = columnDecisionVariant(field, parentId)
    if (variant !== undefined && field.importedColumn !== undefined) {
      findings.push({
        variant,
        name: field.name,
        importedColumn: field.importedColumn,
        fieldId: field.id,
      })
    }
    const children =
      field.type === "Object"
        ? field.fields
        : field.type === "Array" && field.items?.type === "Object"
          ? field.items.fields
          : undefined
    if (children !== undefined) {
      collectColumnDecisions(children, field.id, findings)
    }
  }
  return findings
}

/**
 * The readable wording of a pending column decision, without the field name
 * (callers add their own label or prefix).
 *
 * @param decision - The pending decision.
 * @returns The sentence describing what the author has to settle.
 */
export function columnDecisionMessage(
  decision: ColumnDecisionDiagnostic
): string {
  return decision.variant === "move"
    ? "Imported field moved to another level; the data source path no longer matches"
    : `Imported field was renamed; its data source column is "${decision.importedColumn}"`
}

/**
 * Options of {@link evaluate}.
 */
export interface EvaluateOptions {
  /**
   * The id of a field whose name is being typed. Its column decision is left
   * out of the result and `validForExport` is recomputed without it, so a
   * rename in progress does not flash a diagnostic per keystroke. The state is
   * not touched: the finding returns once the edit is committed.
   */
  ignoreColumnDecisionFor?: string | null
}

/**
 * Evaluates the "valid for export" gate for the current editor state.
 *
 * Builds the candidate definition via {@link toDefinition}, then composes the
 * checks in order: a parse against `endpointDefinitionSchema`, the
 * duplicate-field-name check (`collectDuplicateFieldIssues`, which the schema does
 * not itself enforce), regex constructibility (each `regex` pattern must
 * survive `new RegExp(pattern)`, matching how the CLI emits it), numeric
 * finiteness (each `min`/`max` bound must be a finite number, since `NaN`
 * serializes to `null` and the CLI would then reject it), and the four
 * auto-fill rules — reserved-name collisions (`findReservedNameCollisions`,
 * C3/C14), valid placement (top-level `DateTime` only, C12/C13/C17), a
 * compatible enabled mutation (`append`/`full_load_append`, C11/C16), and no
 * partition segment referencing a derived companion column (C15/FR6.3). The
 * last three mirror the endpoint schema so the field-keyed Studio findings sit
 * alongside the raw schema issues (FR4.6). Duplicate names, reserved names,
 * regex patterns and partition segments (missing, ambiguous, or naming an
 * `Object` / `Array` field) come from the shared validator's pure checks and
 * are mapped to editor field ids here. The definition is valid for export only
 * when every check passes.
 *
 * The column checks sit alongside: `duplicate_column` comes from the shared
 * validator and is keyed to the field its index path names, and the Studio-only
 * column decision (a renamed or moved imported field) is derived from the
 * state itself. `evaluate` stays pure: the same state gives the same result.
 *
 * @param state - The live editor state to evaluate.
 * @param options - See {@link EvaluateOptions}.
 * @returns A {@link ValidationResult} with the gate result and field-keyed
 *   diagnostics.
 */
export function evaluate(
  state: EditorState,
  options: EvaluateOptions = {}
): ValidationResult {
  const candidate = toDefinition(state)

  const parsed = endpointDefinitionSchema.safeParse(candidate)
  const rawSchemaIssues: SchemaDiagnostic[] = parsed.success
    ? []
    : flattenEndpointIssues(parsed.error).map((issue) => {
        const { path } = issue
        const field = resolveFieldByPath(state, path)
        return {
          path,
          message: issue.message,
          ...(field === undefined ? {} : { fieldId: field.id }),
        }
      })
  const schemaIssues = collapseEmptyPartitionSelection(state, rawSchemaIssues)

  // Findings sharing a name and level belong to different containers with the
  // same name; the nth finding takes the nth container's duplicate.
  const duplicateOrdinals = new Map<string, number>()
  const duplicates: DuplicateDiagnostic[] = collectDuplicateFieldIssues(
    candidate
  ).map((duplicate) => {
    const key = JSON.stringify([duplicate.name, duplicate.level])
    const ordinal = duplicateOrdinals.get(key) ?? 0
    duplicateOrdinals.set(key, ordinal + 1)
    const fieldId = resolveDuplicateFields(
      state,
      duplicate.name,
      duplicate.level
    )[ordinal]
    return {
      name: duplicate.name,
      path: duplicate.level,
      ...(fieldId === undefined ? {} : { fieldId }),
    }
  })
  const duplicateColumns: DuplicateColumnDiagnostic[] =
    collectDuplicateColumnIssues(candidate).map((duplicate) => {
      const field = resolveFieldByIndexPath(state, duplicate.path)
      return {
        name: duplicate.name,
        column: duplicate.column,
        path: duplicate.level,
        message: duplicate.message,
        ...(field === undefined ? {} : { fieldId: field.id }),
      }
    })

  const ignored = options.ignoreColumnDecisionFor ?? null
  const columnDecisions = collectColumnDecisions(state.fields, null).filter(
    (decision) => decision.fieldId !== ignored
  )

  const badRegex: BadRegexDiagnostic[] = findUncompilablePatterns(
    candidate
  ).flatMap((bad) => {
    const field = resolveFieldByIndexPath(state, bad.path)
    return field === undefined
      ? []
      : [{ pattern: bad.pattern, message: bad.reason, fieldId: field.id }]
  })
  badRegex.push(...collectEmptyPatterns(state.fields, candidate.fields))

  const badNumber = collectNonFiniteNumericBounds(
    state.fields,
    candidate.fields
  )

  const reservedNames = collectReservedNameCollisions(state, candidate)

  const autoFillPlacement = collectAutoFillPlacement(
    state.fields,
    candidate.fields
  )

  const autoFillMutation = collectAutoFillMutation(state, candidate.fields)

  const companionPartition = collectCompanionPartition(state, candidate.fields)

  const unresolvedPartition = [
    ...collectUnresolvedPartition(state, candidate.fields),
    ...collectDuplicatePartitionKeys(state, candidate.fields),
  ]

  const boundsConflict = collectBoundsConflicts(state, candidate)

  const validForExport =
    parsed.success &&
    duplicates.length === 0 &&
    duplicateColumns.length === 0 &&
    columnDecisions.length === 0 &&
    badRegex.length === 0 &&
    badNumber.length === 0 &&
    reservedNames.length === 0 &&
    autoFillPlacement.length === 0 &&
    autoFillMutation.length === 0 &&
    companionPartition.length === 0 &&
    unresolvedPartition.length === 0 &&
    boundsConflict.length === 0

  return {
    validForExport,
    schemaIssues,
    duplicates,
    duplicateColumns,
    columnDecisions,
    badRegex,
    badNumber,
    reservedNames,
    autoFillPlacement,
    autoFillMutation,
    companionPartition,
    unresolvedPartition,
    boundsConflict,
  }
}

/**
 * Convenience predicate over {@link evaluate}: whether the state may be
 * exported.
 *
 * @param state - The live editor state.
 * @returns `true` when the state is valid for export.
 */
export function isValidForExport(state: EditorState): boolean {
  return evaluate(state).validForExport
}
