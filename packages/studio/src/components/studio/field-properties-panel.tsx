import type {
  FieldOptions,
  FieldValidation,
} from "@lakeql/schema-generator/endpoint-schema"
import { LockIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useId } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import type { ColumnDecisionDiagnostic, EditorField, FieldPath } from "@/core"
import { columnDecisionMessage, findFieldPath } from "@/core"

import { columnNameError } from "./field-meta"
import { useEditorContext } from "./use-editor"
import { columnDecisionNoticeId } from "./use-issue-jump"
import type { ValidationKind } from "./validation-meta"
import {
  createValidation,
  validationError,
  validationKindLabels,
  validationKindsForType,
} from "./validation-meta"
import { readableIssuesForField } from "./validation-readable"

/**
 * Normalizes the `options` of a field for editing: always returns an object the
 * panel can read, even when the field has no options yet.
 */
function readOptions(field: EditorField): FieldOptions {
  return field.options ?? {}
}

/**
 * Collapses an options object back to `undefined` when nothing meaningful is
 * set, so the mapping layer omits the `options` key on export and the live
 * state stays minimal.
 */
function normalizeOptions(options: FieldOptions): FieldOptions | undefined {
  const hasRequired = options.required === true
  const hasReadOnly = options.readOnly === true
  const hasValidations =
    options.validations !== undefined && options.validations.length > 0
  const hasAutoFill = options.autoFill !== undefined
  const hasDecimalParameters =
    options.precision !== undefined || options.scale !== undefined
  if (
    !hasRequired &&
    !hasReadOnly &&
    !hasValidations &&
    !hasAutoFill &&
    !hasDecimalParameters
  ) {
    return undefined
  }
  const next: FieldOptions = {}
  if (hasRequired) {
    next.required = true
  }
  if (hasReadOnly) {
    next.readOnly = true
  }
  if (hasValidations) {
    next.validations = options.validations
  }
  if (hasAutoFill) {
    next.autoFill = options.autoFill
  }
  if (options.precision !== undefined) {
    next.precision = options.precision
  }
  if (options.scale !== undefined) {
    next.scale = options.scale
  }
  return next
}

/**
 * One editable validation row: its kind label, the value input for
 * `min`/`max`/`regex`, an inline error, and a remove button.
 */
const ValidationRow = ({
  validation,
  onChange,
  onRemove,
}: {
  validation: FieldValidation
  onChange: (next: FieldValidation) => void
  onRemove: () => void
}) => {
  const valueId = useId()
  const errorId = `${valueId}-error`
  const error = validationError(validation)

  return (
    <div className="grid gap-1 rounded-md border p-2">
      <div className="flex items-center gap-2">
        <span className="min-w-14 text-sm font-medium">
          {validationKindLabels[validation.type]}
        </span>

        {(validation.type === "min" || validation.type === "max") && (
          <Input
            id={valueId}
            type="number"
            className="h-8"
            aria-label={`${validationKindLabels[validation.type]} value`}
            aria-invalid={error !== undefined}
            aria-describedby={error === undefined ? undefined : errorId}
            value={Number.isNaN(validation.value) ? "" : validation.value}
            onChange={(event) => {
              onChange({
                type: validation.type,
                value:
                  event.target.value === ""
                    ? Number.NaN
                    : Number(event.target.value),
              })
            }}
          />
        )}

        {validation.type === "regex" && (
          <Input
            id={valueId}
            className="h-8 font-mono"
            placeholder="^[a-z]+$"
            aria-label="Regex pattern"
            aria-invalid={error !== undefined}
            aria-describedby={error === undefined ? undefined : errorId}
            value={validation.pattern}
            onChange={(event) => {
              onChange({ type: "regex", pattern: event.target.value })
            }}
          />
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Remove validation"
          className="ml-auto"
          onClick={onRemove}
        >
          <Trash2Icon />
        </Button>
      </div>

      {error !== undefined && (
        <p id={errorId} className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * Narrows a value emitted by the add-validation picker to a kind that is valid
 * for the current field type. Rejects `null`, the empty string, and any kind
 * not offered for this type.
 *
 * @param value - The raw value from the picker's `onValueChange`.
 * @param available - The kinds offered for the field's type.
 * @returns `true` when `value` is one of `available`.
 */
function isAvailableKind(
  value: unknown,
  available: readonly ValidationKind[]
): value is ValidationKind {
  return (
    typeof value === "string" &&
    (available as readonly string[]).includes(value)
  )
}

/**
 * The per-field validations editor (task 13): lists the field's refinements,
 * each editable and removable, with an "add" picker restricted to the kinds
 * valid for the field's type.
 *
 * Every change is written back through the editor's `setFieldOptions`, so the
 * validity gate re-evaluates — an unconstructible `regex` surfaces both inline
 * here and as a blocking field error.
 */
const ValidationsEditor = ({
  field,
  path,
}: {
  field: EditorField
  path: FieldPath
}) => {
  const editor = useEditorContext()
  const addId = useId()
  const validations = field.options?.validations ?? []
  const available = validationKindsForType(field.type)

  const writeValidations = (next: FieldValidation[]): void => {
    const options = readOptions(field)
    editor.setFieldOptions(
      path,
      normalizeOptions({
        ...options,
        validations: next,
      })
    )
  }

  const addValidation = (kind: ValidationKind): void => {
    writeValidations([...validations, createValidation(kind)])
  }

  const updateValidation = (index: number, next: FieldValidation): void => {
    writeValidations(validations.map((v, i) => (i === index ? next : v)))
  }

  const removeValidation = (index: number): void => {
    writeValidations(validations.filter((_, i) => i !== index))
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        <Label htmlFor={addId}>Validations</Label>
      </div>

      {validations.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          {available.length === 0
            ? `No validations apply to a ${field.type} field.`
            : "No validations yet."}
        </p>
      ) : (
        <div className="grid gap-2">
          {validations.map((validation, index) => (
            <ValidationRow
              // Index-keyed: refinements are an ordered list with no stable id.
              key={index}
              validation={validation}
              onChange={(next) => updateValidation(index, next)}
              onRemove={() => removeValidation(index)}
            />
          ))}
        </div>
      )}

      {available.length > 0 && (
        <Select
          value=""
          onValueChange={(kind) => {
            // The picker is an action menu, not a stored value: only a real,
            // type-valid kind adds a refinement. Base UI can emit `null` (for
            // example when the item set changes), which must never be added.
            if (isAvailableKind(kind, available)) {
              addValidation(kind)
            }
          }}
        >
          <SelectTrigger id={addId} size="sm" className="w-full">
            <span className="text-muted-foreground inline-flex items-center gap-1.5">
              <PlusIcon className="size-4" />
              <SelectValue placeholder="Add validation" />
            </span>
          </SelectTrigger>
          <SelectContent>
            {available.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {validationKindLabels[kind]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}

const parse = (text: string): number | undefined => {
  const value = Number(text)
  return text.trim() === "" || !Number.isFinite(value) ? undefined : value
}
const build = (
  nextPrecision: number | undefined,
  nextScale: number | undefined
): { precision?: number; scale?: number } => ({
  ...(nextPrecision === undefined ? {} : { precision: nextPrecision }),
  ...(nextScale === undefined ? {} : { scale: nextScale }),
})
/**
 * The `precision` and `scale` inputs of a `Decimal` field or of the `Decimal`
 * items of an array. An empty input clears its value. The rules (both or
 * neither, `scale` not above `precision`, 1 to 76 digits) come from the shared
 * schema and show up as the field's validation issues.
 */
const DecimalParametersInputs = ({
  precision,
  scale,
  onChange,
}: {
  precision: number | undefined
  scale: number | undefined
  onChange: (next: { precision?: number; scale?: number }) => void
}) => {
  const precisionId = useId()
  const scaleId = useId()
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="grid gap-1.5">
        <Label htmlFor={precisionId}>Precision</Label>
        <Input
          id={precisionId}
          type="number"
          inputMode="numeric"
          min={1}
          max={76}
          step={1}
          value={precision ?? ""}
          onChange={(event) =>
            onChange(build(parse(event.target.value), scale))
          }
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={scaleId}>Scale</Label>
        <Input
          id={scaleId}
          type="number"
          inputMode="numeric"
          min={0}
          max={76}
          step={1}
          value={scale ?? ""}
          onChange={(event) =>
            onChange(build(precision, parse(event.target.value)))
          }
        />
      </div>
      <span className="text-muted-foreground col-span-2 text-xs">
        Digits and fraction digits of the column. Required to write the field.
      </span>
    </div>
  )
}
/**
 * A labeled option toggle (`required` / `readOnly`).
 */
const OptionToggle = ({
  label,
  description,
  checked,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  onChange: (next: boolean) => void
}) => {
  const id = useId()
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="grid gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-muted-foreground text-xs">{description}</span>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={(next) => onChange(next)}
      />
    </div>
  )
}

/**
 * The "Column name" input of the selected field: the real column in the data
 * source when it differs from the API name. Empty means the field name is the
 * column. Typing is a continuous edit that settles on blur; entering a column
 * by hand also settles a pending column decision of an imported field.
 */
const ColumnNameInput = ({
  field,
  path,
}: {
  field: EditorField
  path: FieldPath
}) => {
  const editor = useEditorContext()
  const inputId = useId()
  const hintId = `${inputId}-hint`
  const errorId = `${inputId}-error`
  const value = field.column ?? ""
  const error = columnNameError(value)

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={inputId}>Column name</Label>
      <Input
        id={inputId}
        value={value}
        placeholder={field.name}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? hintId : `${hintId} ${errorId}`}
        onChange={(event) => editor.setFieldColumn(path, event.target.value)}
        onBlur={() => editor.commitEdits()}
      />
      <span id={hintId} className="text-muted-foreground text-xs">
        The real column in the data source. Leave empty to use the field name.
      </span>
      {error !== undefined && (
        <p id={errorId} className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * The column-decision notice of an imported field that was renamed or moved:
 * explains what no longer matches and offers the two ways to settle it. It is
 * focusable, so a blocked export or a Validations jump can land on it. Each
 * action flushes pending edits and commits one history snapshot.
 */
const ColumnDecisionNotice = ({
  field,
  decision,
}: {
  field: EditorField
  decision: ColumnDecisionDiagnostic
}) => {
  const editor = useEditorContext()
  const moved = decision.variant === "move"

  return (
    <div
      id={columnDecisionNoticeId(field.id)}
      role="group"
      aria-label="Column decision"
      tabIndex={-1}
      className="border-destructive/40 bg-destructive/5 grid gap-2 rounded-md border p-2 outline-none focus-visible:ring-3"
    >
      <span className="text-destructive text-xs font-medium">
        {columnDecisionMessage(decision)}
      </span>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => editor.resolveColumnDecision(field.id, "keep")}
        >
          {moved
            ? `Keep column "${decision.importedColumn}" anyway`
            : `Keep column "${decision.importedColumn}"`}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => editor.resolveColumnDecision(field.id, "new")}
        >
          {moved ? "Treat as new column" : `Use "${field.name}" as column`}
        </Button>
      </div>
    </div>
  )
}

/**
 * The field properties panel (task 13), targeting the selected field: the
 * `required`/`readOnly` toggles and the validations editor.
 *
 * Options and validations are edited through the editor's `setFieldOptions`
 * (core single-source rule) and feed the validity gate directly. Only controls
 * valid for the field's type are shown. When no field is selected, or the
 * selection no longer resolves (for example after a remove), a hint is shown
 * instead.
 */
export const FieldPropertiesPanel = () => {
  const editor = useEditorContext()
  const selectedId = editor.selectedFieldId

  const path =
    selectedId === null
      ? undefined
      : findFieldPath(editor.state.fields, selectedId)

  if (selectedId === null || path === undefined) {
    return (
      <p className="text-muted-foreground p-1 text-sm">
        Select a field to edit its options and validations.
      </p>
    )
  }

  // `path` resolved, so the field exists.
  const field = resolveField(editor.state.fields, path)
  if (field === undefined) {
    return (
      <p className="text-muted-foreground p-1 text-sm">
        Select a field to edit its options and validations.
      </p>
    )
  }

  const options = readOptions(field)
  const isAutoFill = options.autoFill !== undefined

  const setOption = (key: "required" | "readOnly", value: boolean): void => {
    editor.setFieldOptions(path, normalizeOptions({ ...options, [key]: value }))
  }

  // The selected field's own validity-gate issues, in readable terms, derived
  // live from the same result the canvas badge reads (Req 4.3).
  const fieldIssues = readableIssuesForField(
    editor.state,
    editor.validation,
    field.id
  ).filter((issue) => issue.target !== "column-decision")
  const decision = editor.validation.columnDecisions.find(
    (entry) => entry.fieldId === field.id
  )

  return (
    // Keyed by field id so per-field UI state (the open add-validation picker,
    // index-keyed validation rows) never carries over to the next selection.
    <div key={field.id} className="grid gap-4">
      <div className="grid gap-0.5">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">
            {field.name === "" ? "(unnamed field)" : field.name}
          </h3>
          {isAutoFill && (
            <span
              className="bg-accent text-accent-foreground inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium"
              aria-label="Auto-filled field (server-populated, read-only)"
            >
              <LockIcon className="size-3" aria-hidden="true" />
              Auto-fill
            </span>
          )}
        </div>
        <span className="text-muted-foreground text-xs">
          Type: {field.type}
        </span>
        {isAutoFill && (
          <span className="text-muted-foreground text-xs">
            Server-populated on every write; excluded from the mutation input.
            Derived _year and _month columns are added automatically.
          </span>
        )}
      </div>

      {decision !== undefined && (
        <ColumnDecisionNotice field={field} decision={decision} />
      )}

      <ColumnNameInput field={field} path={path} />

      {fieldIssues.length > 0 && (
        <div
          role="note"
          aria-label="Field validation issues"
          className="border-destructive/40 bg-destructive/5 grid gap-1 rounded-md border p-2"
        >
          <span className="text-destructive text-xs font-medium">
            {fieldIssues.length === 1
              ? "1 validation issue"
              : `${fieldIssues.length} validation issues`}
          </span>
          <ul className="grid gap-0.5">
            {fieldIssues.map((issue) => (
              <li key={issue.id} className="text-destructive text-xs">
                {issue.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-3">
        <OptionToggle
          label="Required"
          description="Required in the mutation input."
          checked={options.required === true}
          onChange={(next) => setOption("required", next)}
        />
        <OptionToggle
          label="Read-only"
          description="Excluded from the mutation input type."
          checked={options.readOnly === true}
          onChange={(next) => setOption("readOnly", next)}
        />
      </div>

      {field.type === "Decimal" && (
        <DecimalParametersInputs
          precision={options.precision}
          scale={options.scale}
          onChange={(next) =>
            editor.setFieldOptions(
              path,
              normalizeOptions({
                ...options,
                precision: next.precision,
                scale: next.scale,
              })
            )
          }
        />
      )}
      {field.type === "Array" && field.items?.type === "Decimal" && (
        <DecimalParametersInputs
          precision={field.items.options?.precision}
          scale={field.items.options?.scale}
          onChange={(next) =>
            editor.setArrayItemOptions(
              path,
              next.precision === undefined && next.scale === undefined
                ? undefined
                : next
            )
          }
        />
      )}
      <ValidationsEditor field={field} path={path} />
    </div>
  )
}

/**
 * Resolves the field at `path` for rendering. Mirrors the core descent
 * (`Object.fields` / `Array`-of-`Object` `items.fields`) read-only.
 */
function resolveField(
  fields: EditorField[],
  path: FieldPath
): EditorField | undefined {
  let current: EditorField | undefined
  let container: EditorField[] | undefined = fields
  for (const index of path) {
    if (container === undefined) {
      return undefined
    }
    current = container[index]
    if (current === undefined) {
      return undefined
    }
    container =
      current.type === "Object"
        ? current.fields
        : current.type === "Array" && current.items?.type === "Object"
          ? current.items.fields
          : undefined
  }
  return current
}
