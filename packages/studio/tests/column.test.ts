import { printEndpointSource } from "@lakeql/endpoint/print"
import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"
import {
  endpointDefinitionSchema,
  validateEndpointDefinition,
} from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it } from "vitest"

import {
  changeFieldType,
  columnDecisionVariant,
  createField,
  evaluate,
  exportToJson,
  findParentId,
  fromDefinition,
  moveField,
  removeField,
  renameField,
  resolveColumnDecision,
  setFieldColumn,
  toDefinition,
  toSource,
} from "@/core"
import type { EditorState } from "@/core"
import { createPersistence } from "@/core/persistence"
import type { StorageLike } from "@/core/persistence"

import { defined, expectErr, expectOk } from "./helpers"

/**
 * A definition with a column at every level: a transformed root column, an
 * `Object` with a transformed child and an `Array` of `Object` with a plain
 * child.
 */
const definition: EndpointDefinitionFormat = {
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  fields: [
    { name: "order_line", column: "Order-Line", type: "String" },
    { name: "status", type: "String" },
    {
      name: "address",
      type: "Object",
      fields: [
        { name: "zip_code", column: "Zip Code", type: "String" },
        { name: "city", type: "String" },
      ],
    },
    {
      name: "tags",
      type: "Array",
      items: { type: "Object", fields: [{ name: "label", type: "String" }] },
    },
  ],
}

/** The top-level field `index` of a state. */
function top(state: EditorState, index: number) {
  return defined(state.fields[index])
}

/** The nested field `child` of the top-level `Object` field `index`. */
function nested(state: EditorState, index: number, child: number) {
  return defined(top(state, index).fields?.[child])
}

describe("column in the editor model", () => {
  it("carries column through import and export, at every level", () => {
    const state = fromDefinition(definition)
    expect(top(state, 0).column).toBe("Order-Line")
    expect(top(state, 1).column).toBeUndefined()
    expect(nested(state, 2, 0).column).toBe("Zip Code")
    expect(toDefinition(state)).toStrictEqual({
      ...definition,
      mutation: false,
    })
  })

  it("omits an empty column and puts column between name and type", () => {
    const state = setFieldColumn(fromDefinition(definition), [1], "")
    const { fields } = toDefinition(state)
    expect(Object.keys(defined(fields[0]))).toStrictEqual([
      "name",
      "column",
      "type",
    ])
    expect(Object.keys(defined(fields[1]))).toStrictEqual(["name", "type"])
  })

  it("records importedColumn and importedParentId on import", () => {
    const state = fromDefinition(definition)
    expect(top(state, 0)).toMatchObject({
      importedColumn: "Order-Line",
      importedParentId: null,
    })
    expect(top(state, 1)).toMatchObject({
      importedColumn: "status",
      importedParentId: null,
    })
    expect(nested(state, 2, 0)).toMatchObject({
      importedColumn: "Zip Code",
      importedParentId: top(state, 2).id,
    })
    const item = defined(top(state, 3).items?.fields?.[0])
    expect(item).toMatchObject({
      importedColumn: "label",
      importedParentId: top(state, 3).id,
    })
  })

  it("never exports importedColumn or importedParentId", () => {
    const json = JSON.stringify(toDefinition(fromDefinition(definition)))
    expect(json).not.toContain("imported")
  })

  it("gives Studio-created fields no import data", () => {
    const field = createField("String")
    expect(field.importedColumn).toBeUndefined()
    expect(field.importedParentId).toBeUndefined()
    expect(field.column).toBeUndefined()
  })

  it("keeps column and import data through a type change", () => {
    const state = fromDefinition(definition)
    const { state: retyped } = changeFieldType(state, [0], "Integer")
    expect(top(retyped, 0)).toMatchObject({
      type: "Integer",
      column: "Order-Line",
      importedColumn: "Order-Line",
      importedParentId: null,
    })
  })

  it("survives a draft round trip and restores drafts without the new keys", () => {
    const store = new Map<string, string>()
    const storage: StorageLike = {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        store.set(key, value)
      },
      removeItem: (key) => {
        store.delete(key)
      },
    }
    const writer = createPersistence({ storage, eventTarget: undefined })
    const imported = fromDefinition(definition)
    writer.save(imported)
    writer.flush()
    writer.dispose()

    const reader = createPersistence({ storage, eventTarget: undefined })
    const restored = reader.restore()
    reader.dispose()
    // Restoring keeps what was persisted; it does not re-derive import data.
    expect(top(restored, 0)).toMatchObject({
      column: "Order-Line",
      importedColumn: "Order-Line",
      importedParentId: null,
    })

    // A draft saved before these keys existed loads unchanged.
    const legacy: EditorState = {
      ...imported,
      fields: [{ id: "f_legacy", name: "order_id", type: "String" }],
    }
    const legacyWriter = createPersistence({
      storage,
      eventTarget: undefined,
      draftId: "legacy",
    })
    legacyWriter.save(legacy)
    legacyWriter.flush()
    legacyWriter.dispose()
    const legacyReader = createPersistence({
      storage,
      eventTarget: undefined,
      draftId: "legacy",
    })
    const loaded = legacyReader.restore()
    legacyReader.dispose()
    expect(top(loaded, 0)).toStrictEqual({
      id: "f_legacy",
      name: "order_id",
      type: "String",
    })
    expect(evaluate(loaded).columnDecisions).toHaveLength(0)
  })
})

describe("column-decision: rename variant", () => {
  it("is raised when an imported field without column is renamed", () => {
    const state = renameField(fromDefinition(definition), [1], "state")
    const result = evaluate(state)
    expect(result.columnDecisions).toStrictEqual([
      {
        variant: "rename",
        name: "state",
        importedColumn: "status",
        fieldId: top(state, 1).id,
      },
    ])
    expect(result.validForExport).toBeFalsy()
  })

  it("is not raised for a field that has a column", () => {
    const state = renameField(fromDefinition(definition), [0], "order_ref")
    expect(evaluate(state).columnDecisions).toHaveLength(0)
    expect(evaluate(state).validForExport).toBeTruthy()
  })

  it("goes away when the name is changed back", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const back = renameField(renamed, [1], "status")
    expect(evaluate(back).columnDecisions).toHaveLength(0)
    expect(evaluate(back).validForExport).toBeTruthy()
  })

  it("does not apply to a nested field of an imported parent", () => {
    const state = renameField(
      renameField(fromDefinition(definition), [2], "location"),
      [2, 1],
      "town"
    )
    const decisions = evaluate(state).columnDecisions
    // The parent and the renamed child each raise their own rename decision,
    // the untouched sibling raises none.
    expect(decisions.map((decision) => decision.name).toSorted()).toStrictEqual(
      ["location", "town"]
    )
  })

  it("keeps the imported column and exports it", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const decided = resolveColumnDecision(renamed, top(renamed, 1).id, "keep")
    expect(top(decided, 1).column).toBe("status")
    expect(evaluate(decided).validForExport).toBeTruthy()
    expect(toDefinition(decided).fields[1]).toStrictEqual({
      name: "state",
      column: "status",
      type: "String",
    })
  })

  it("uses the new name as column and forgets the import", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const decided = resolveColumnDecision(renamed, top(renamed, 1).id, "new")
    expect(top(decided, 1).column).toBeUndefined()
    expect(top(decided, 1).importedColumn).toBeUndefined()
    expect(top(decided, 1).importedParentId).toBeUndefined()
    expect(evaluate(decided).validForExport).toBeTruthy()
    expect(toDefinition(decided).fields[1]).toStrictEqual({
      name: "state",
      type: "String",
    })
  })

  it("raises nothing when a new column is renamed again", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const decided = resolveColumnDecision(renamed, top(renamed, 1).id, "new")
    expect(
      evaluate(renameField(decided, [1], "state_code")).columnDecisions
    ).toHaveLength(0)
  })

  it("leaves a state without a pending decision unchanged", () => {
    const state = fromDefinition(definition)
    expect(resolveColumnDecision(state, top(state, 1).id, "keep")).toBe(state)
    expect(resolveColumnDecision(state, "f_missing", "new")).toBe(state)
  })
})

/** Moves the root field `status` into the `address` object. */
function moveStatusIntoAddress(state: EditorState): EditorState {
  return moveField(state, top(state, 1).id, {
    containerId: top(state, 2).id,
    beforeId: null,
  })
}

describe("column-decision: move variant", () => {
  it("is raised when an imported field moves to another level", () => {
    const state = fromDefinition(definition)
    const moved = moveStatusIntoAddress(state)
    const result = evaluate(moved)
    expect(result.columnDecisions).toStrictEqual([
      {
        variant: "move",
        name: "status",
        importedColumn: "status",
        fieldId: top(state, 1).id,
      },
    ])
    expect(result.validForExport).toBeFalsy()
  })

  it("goes away when the field moves back", () => {
    const state = fromDefinition(definition)
    const moved = moveStatusIntoAddress(state)
    const back = moveField(moved, top(state, 1).id, {
      containerId: null,
      beforeId: null,
    })
    expect(evaluate(back).columnDecisions).toHaveLength(0)
  })

  it("raises nothing for the descendants of a moved parent", () => {
    const state = fromDefinition(definition)
    // Move the whole `address` object into the `tags` item container.
    const moved = moveField(state, top(state, 2).id, {
      containerId: top(state, 3).id,
      beforeId: null,
    })
    const names = evaluate(moved).columnDecisions.map(
      (decision) => decision.name
    )
    expect(names).toStrictEqual(["address"])
  })

  it("wins over the rename variant", () => {
    const state = fromDefinition(definition)
    const moved = renameField(moveStatusIntoAddress(state), [1, 2], "state")
    expect(defined(evaluate(moved).columnDecisions[0]).variant).toBe("move")
  })

  it("keeps the imported column anyway and adopts the new level", () => {
    const state = fromDefinition(definition)
    const moved = moveStatusIntoAddress(state)
    const decided = resolveColumnDecision(moved, top(state, 1).id, "keep")
    expect(evaluate(decided).validForExport).toBeTruthy()
    const field = defined(decided.fields[1]?.fields?.at(-1))
    expect(field.importedParentId).toBe(top(state, 2).id)
    // A later move away raises the decision again.
    const away = moveField(decided, field.id, {
      containerId: null,
      beforeId: null,
    })
    expect(evaluate(away).columnDecisions).toHaveLength(1)
  })

  it("keeps a renamed column anyway", () => {
    const state = fromDefinition(definition)
    const moved = renameField(moveStatusIntoAddress(state), [1, 2], "state")
    const decided = resolveColumnDecision(moved, top(state, 1).id, "keep")
    const field = defined(decided.fields[1]?.fields?.[2])
    expect(field).toMatchObject({ name: "state", column: "status" })
  })

  it("treats the field as a new column", () => {
    const state = fromDefinition(definition)
    const moved = moveStatusIntoAddress(state)
    const decided = resolveColumnDecision(moved, top(state, 1).id, "new")
    expect(evaluate(decided).columnDecisions).toHaveLength(0)
    const field = defined(decided.fields[1]?.fields?.[2])
    expect(field.importedColumn).toBeUndefined()
    expect(field.importedParentId).toBeUndefined()
  })
})

describe("column-decision: manual column", () => {
  it("resolves the rename variant", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const decided = setFieldColumn(renamed, [1], "State_Code")
    expect(evaluate(decided).columnDecisions).toHaveLength(0)
    expect(top(decided, 1)).toMatchObject({
      column: "State_Code",
      importedColumn: "State_Code",
      importedParentId: null,
    })
  })

  it("resolves the move variant", () => {
    const state = fromDefinition(definition)
    const moved = moveField(state, top(state, 1).id, {
      containerId: top(state, 2).id,
      beforeId: null,
    })
    const decided = setFieldColumn(moved, [1, 2], "status_code")
    expect(evaluate(decided).columnDecisions).toHaveLength(0)
    expect(defined(decided.fields[1]?.fields?.[2])).toMatchObject({
      column: "status_code",
      importedColumn: "status_code",
      importedParentId: top(state, 2).id,
    })
  })

  it("clearing the column of an imported field settles on the name", () => {
    const cleared = setFieldColumn(fromDefinition(definition), [0], "")
    expect(top(cleared, 0).column).toBeUndefined()
    expect(top(cleared, 0).importedColumn).toBe("order_line")
    expect(evaluate(cleared).columnDecisions).toHaveLength(0)
  })

  it("does not give a Studio-created field import data", () => {
    const state: EditorState = {
      ...fromDefinition(definition),
      fields: [createField("String")],
    }
    const set = setFieldColumn(state, [0], "raw")
    expect(top(set, 0).column).toBe("raw")
    expect(top(set, 0).importedColumn).toBeUndefined()
  })
})

describe("column-decision: the typing view", () => {
  it("drops the decision of the field being typed and recomputes validity", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const { id } = top(renamed, 1)
    const live = evaluate(renamed)
    const typing = evaluate(renamed, { ignoreColumnDecisionFor: id })
    expect(live.validForExport).toBeFalsy()
    expect(typing.columnDecisions).toHaveLength(0)
    expect(typing.validForExport).toBeTruthy()
    // The state is untouched: evaluating it plainly finds the decision again.
    expect(evaluate(renamed).columnDecisions).toHaveLength(1)
  })

  it("only drops the field being typed, not other decisions", () => {
    const state = renameField(
      renameField(fromDefinition(definition), [1], "state"),
      [2, 1],
      "town"
    )
    const typing = evaluate(state, {
      ignoreColumnDecisionFor: top(state, 1).id,
    })
    expect(
      typing.columnDecisions.map((decision) => decision.name)
    ).toStrictEqual(["town"])
    expect(typing.validForExport).toBeFalsy()
  })

  it("does not hide other diagnostics of the typed field", () => {
    const renamed = renameField(fromDefinition(definition), [1], "bad name")
    const typing = evaluate(renamed, {
      ignoreColumnDecisionFor: top(renamed, 1).id,
    })
    expect(typing.validForExport).toBeFalsy()
    expect(typing.schemaIssues.length).toBeGreaterThan(0)
  })

  it("keeps evaluate pure", () => {
    const state = renameField(fromDefinition(definition), [1], "state")
    expect(evaluate(state)).toStrictEqual(evaluate(state))
  })
})

describe("duplicate_column", () => {
  it("is attributed to the field and blocks export", () => {
    const state = fromDefinition({
      ...definition,
      fields: [
        { name: "first", column: "Same", type: "String" },
        { name: "second", column: "same", type: "String" },
      ],
    })
    const result = evaluate(state)
    expect(result.duplicateColumns).toHaveLength(1)
    expect(defined(result.duplicateColumns[0])).toMatchObject({
      name: "second",
      column: "same",
      path: [],
      fieldId: top(state, 1).id,
    })
    expect(defined(result.duplicateColumns[0]).message).toContain("Same")
    expect(result.validForExport).toBeFalsy()
  })

  it("covers a collision between a name and another field's column", () => {
    const state = fromDefinition({
      ...definition,
      fields: [
        { name: "a", type: "String" },
        { name: "b", column: "a", type: "String" },
      ],
    })
    expect(evaluate(state).duplicateColumns).toHaveLength(1)
  })

  it("covers a nested level and an auto-fill companion column", () => {
    const nestedState = fromDefinition({
      ...definition,
      fields: [
        {
          name: "address",
          type: "Object",
          fields: [
            { name: "a", type: "String" },
            { name: "b", column: "A", type: "String" },
          ],
        },
      ],
    })
    const nestedResult = evaluate(nestedState)
    expect(defined(nestedResult.duplicateColumns[0]).path).toStrictEqual([
      "address",
    ])

    const companion = fromDefinition({
      ...definition,
      fields: [
        {
          name: "created_at",
          type: "DateTime",
          options: { autoFill: "write_timestamp" },
        },
        {
          name: "year_of_creation",
          column: "created_at_year",
          type: "Integer",
        },
      ],
      mutation: {
        loadStrategy: "append",
        writeMethod: "storage",
        basePath: "x",
        partitioning: false,
      },
    })
    expect(evaluate(companion).duplicateColumns.length).toBeGreaterThan(0)
  })

  it("is not reported for distinct columns", () => {
    expect(evaluate(fromDefinition(definition)).duplicateColumns).toHaveLength(
      0
    )
  })

  it("is reported with its message by the JSON export", () => {
    const state = fromDefinition({
      ...definition,
      fields: [
        { name: "first", column: "Same", type: "String" },
        { name: "second", column: "same", type: "String" },
      ],
    })
    const { errors } = expectErr(exportToJson(state))
    expect(errors.some((line) => line.includes('"same"'))).toBeTruthy()
  })
})

describe("exports are gated by the column decision", () => {
  it("reports the decision as an export error", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const { errors } = expectErr(exportToJson(renamed))
    expect(errors).toStrictEqual([
      'Field "state": Imported field was renamed; its data source column is "status"',
    ])
    expect(expectErr(toSource(renamed)).errors).toStrictEqual(errors)
  })

  it("exports again once the decision is settled", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const decided = resolveColumnDecision(renamed, top(renamed, 1).id, "keep")
    expect(expectOk(exportToJson(decided)).json).toContain('"column": "status"')
  })
})

describe("printed source of a state", () => {
  it("equals printEndpointSource of the parsed definition", () => {
    const state = fromDefinition(definition)
    const { source } = expectOk(toSource(state))
    const parsed = endpointDefinitionSchema.parse(toDefinition(state))
    expect(source).toBe(printEndpointSource(parsed))
  })

  it("equals the source the CLI prints for the same definition", () => {
    const withMutation: EndpointDefinitionFormat = {
      ...definition,
      dataSource: "warehouse",
      fields: [...definition.fields, { name: "created_at", type: "DateTime" }],
      mutation: {
        loadStrategy: "append",
        writeMethod: "storage",
        basePath: "order_line_items",
        partitioning: "created_at:year/status",
      },
    }
    const state = fromDefinition(withMutation)
    const cli = validateEndpointDefinition(withMutation)
    const printedByCli = printEndpointSource(
      expectOk(cli as { ok: true; definition: EndpointDefinitionFormat })
        .definition
    )
    expect(expectOk(toSource(state)).source).toBe(printedByCli)
  })

  it("prints column and keeps it out of fields without one", () => {
    const { source } = expectOk(toSource(fromDefinition(definition)))
    expect(source).toContain('column: "Order-Line"')
    expect(source).toContain('column: "Zip Code"')
    expect(source.match(/column:/gu)).toHaveLength(2)
  })
})

describe("parent ids", () => {
  it("finds the container of a field at every level", () => {
    const state = fromDefinition(definition)
    expect(findParentId(state.fields, top(state, 0).id)).toBeNull()
    expect(findParentId(state.fields, nested(state, 2, 0).id)).toBe(
      top(state, 2).id
    )
    const item = defined(top(state, 3).items?.fields?.[0])
    expect(findParentId(state.fields, item.id)).toBe(top(state, 3).id)
    expect(findParentId(state.fields, "f_missing")).toBeUndefined()
  })

  it("applies the decision rule to one field and its container", () => {
    const state = fromDefinition(definition)
    const field = top(state, 1)
    expect(columnDecisionVariant(field, null)).toBeUndefined()
    expect(columnDecisionVariant(field, "f_other")).toBe("move")
    expect(columnDecisionVariant({ ...field, name: "x" }, null)).toBe("rename")
    expect(
      columnDecisionVariant({ ...field, name: "x", column: "status" }, null)
    ).toBeUndefined()
    expect(
      columnDecisionVariant({ ...createField("String"), name: "x" }, null)
    ).toBeUndefined()
  })

  it("drops a decision with its field", () => {
    const renamed = renameField(fromDefinition(definition), [1], "state")
    const removed = removeField(renamed, [1])
    expect(evaluate(removed).columnDecisions).toHaveLength(0)
  })
})
