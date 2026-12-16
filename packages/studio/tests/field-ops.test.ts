import { describe, expect, it } from "vitest"

import {
  addField,
  changeArrayItemType,
  changeFieldType,
  createField,
  fieldNamePath,
  findFieldPath,
  removeField,
  renameField,
  setArrayItemOptions,
  setFieldOptions,
} from "@/core/field-ops"
import { fromDefinition } from "@/core/mapping"
import type { EditorState } from "@/core/model"
import { createFreshState } from "@/core/model"
import { isValidForExport } from "@/core/validation"

import { defined } from "./helpers"

function baseState(): EditorState {
  return { ...createFreshState(), tableName: "t", catalog: "c", schema: "s" }
}

function namedObjectWithChildren(): EditorState {
  return fromDefinition({
    version: "2.0",
    tableName: "t",
    catalog: "c",
    schema: "s",
    fields: [
      {
        name: "obj",
        type: "Object",
        fields: [{ name: "inner", type: "String" }],
        options: { required: true },
      },
    ],
    mutation: false,
  })
}

function arrayOfObject(): EditorState {
  return fromDefinition({
    version: "2.0",
    tableName: "t",
    catalog: "c",
    schema: "s",
    fields: [
      {
        name: "items",
        type: "Array",
        items: {
          type: "Object",
          fields: [{ name: "sku", type: "String" }],
        },
      },
    ],
    mutation: false,
  })
}

describe("add / remove at any nesting level", () => {
  it("adds a top-level field", () => {
    const state = addField(baseState(), [], createField("String"))
    expect(state.fields).toHaveLength(1)
  })

  it("adds a child to an Object and a grandchild below it", () => {
    let state = addField(baseState(), [], createField("Object"))
    state = addField(state, [0], createField("Object"))
    state = addField(state, [0, 0], createField("String"))
    const [child] = defined(defined(state.fields[0]).fields)
    expect(defined(defined(child).fields)).toHaveLength(1)
  })

  it("adds a child to an Array-of-Object item", () => {
    let state = addField(baseState(), [], createField("Array"))
    // Make the array item an Object first.
    const retyped = changeArrayItemType(state, [0], "Object")
    state = addField(retyped.state, [0], createField("String"))
    const { items } = defined(state.fields[0])
    expect(defined(defined(items).fields)).toHaveLength(1)
  })

  it("removes a nested field", () => {
    let state = addField(baseState(), [], createField("Object"))
    state = addField(state, [0], createField("String"))
    state = addField(state, [0], createField("Integer"))
    state = removeField(state, [0, 0])
    const fields = defined(defined(state.fields[0]).fields)
    expect(fields).toHaveLength(1)
    expect(defined(fields[0]).type).toBe("Integer")
  })
})

describe("rename at any nesting level", () => {
  it("renames a top-level field, preserving type and options", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "old", type: "Integer", options: { required: true } }],
      mutation: false,
    })
    const next = renameField(state, [0], "renamed")
    const field = defined(next.fields[0])
    expect(field.name).toBe("renamed")
    expect(field.type).toBe("Integer")
    expect(field.options).toStrictEqual({ required: true })
  })

  it("renames a nested Object child without touching siblings", () => {
    let state = addField(baseState(), [], {
      ...createField("Object"),
      name: "obj",
    })
    state = addField(state, [0], { ...createField("String"), name: "a" })
    state = addField(state, [0], { ...createField("String"), name: "b" })
    const next = renameField(state, [0, 1], "b_renamed")
    const children = defined(defined(next.fields[0]).fields)
    expect(defined(children[0]).name).toBe("a")
    expect(defined(children[1]).name).toBe("b_renamed")
  })

  it("renames a child inside an Array-of-Object item", () => {
    const state = arrayOfObject()
    const next = renameField(state, [0, 0], "sku_renamed")
    const items = defined(defined(next.fields[0]).items)
    expect(defined(defined(items.fields)[0]).name).toBe("sku_renamed")
  })

  it("does not mutate the input state", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "old", type: "String" }],
      mutation: false,
    })
    const next = renameField(state, [0], "new")
    expect(defined(state.fields[0]).name).toBe("old")
    expect(defined(next.fields[0]).name).toBe("new")
  })

  it("throws on an empty path", () => {
    expect(() => renameField(baseState(), [], "x")).toThrow(
      "requires a non-empty path"
    )
  })
})

describe("setting field options", () => {
  it("sets options on a field", () => {
    const state = addField(baseState(), [], {
      ...createField("String"),
      name: "x",
    })
    const next = setFieldOptions(state, [0], { required: true })
    expect(defined(next.fields[0]).options).toStrictEqual({ required: true })
  })

  it("clears options with undefined", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "x", type: "String", options: { required: true } }],
      mutation: false,
    })
    const next = setFieldOptions(state, [0], undefined)
    expect(defined(next.fields[0]).options).toBeUndefined()
  })

  it("sets options on a nested field without touching siblings", () => {
    let state = addField(baseState(), [], {
      ...createField("Object"),
      name: "obj",
    })
    state = addField(state, [0], { ...createField("String"), name: "a" })
    state = addField(state, [0], { ...createField("String"), name: "b" })
    const next = setFieldOptions(state, [0, 1], {
      validations: [{ type: "email" }],
    })
    const children = defined(defined(next.fields[0]).fields)
    expect(defined(children[0]).options).toBeUndefined()
    expect(defined(children[1]).options).toStrictEqual({
      validations: [{ type: "email" }],
    })
  })

  it("throws on an empty path", () => {
    expect(() => setFieldOptions(baseState(), [], undefined)).toThrow(
      "requires a non-empty path"
    )
  })
})

describe("finding a field path by id", () => {
  it("finds a top-level field by id", () => {
    const field = { ...createField("String"), name: "x" }
    const state = addField(baseState(), [], field)
    expect(findFieldPath(state.fields, field.id)).toStrictEqual([0])
  })

  it("finds a deeply nested Object child by id", () => {
    const leaf = { ...createField("String"), name: "leaf" }
    let state = addField(baseState(), [], {
      ...createField("Object"),
      name: "obj",
    })
    state = addField(state, [0], { ...createField("Object"), name: "inner" })
    state = addField(state, [0, 0], leaf)
    expect(findFieldPath(state.fields, leaf.id)).toStrictEqual([0, 0, 0])
  })

  it("finds a child inside an Array-of-Object item", () => {
    const state = arrayOfObject()
    const [child] = defined(defined(defined(state.fields[0]).items).fields)
    expect(findFieldPath(state.fields, defined(child).id)).toStrictEqual([0, 0])
  })

  it("returns undefined for an unknown id", () => {
    const state = addField(baseState(), [], createField("String"))
    expect(findFieldPath(state.fields, "missing")).toBeUndefined()
  })
})

describe("empty-Object validity", () => {
  it("a newly added Object with no children is invalid", () => {
    const state = addField(baseState(), [], {
      ...createField("Object"),
      name: "obj",
    })
    expect(isValidForExport(state)).toBeFalsy()
  })

  it("empty top-level fields is valid", () => {
    expect(isValidForExport(baseState())).toBeTruthy()
  })
})

describe("type-change transition matrix", () => {
  it("primitive → primitive is no-loss and preserves name + options", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "x", type: "String", options: { required: true } }],
      mutation: false,
    })
    const result = changeFieldType(state, [0], "Integer")
    expect(result.plan.needsConfirmation).toBeFalsy()
    const field = defined(result.state.fields[0])
    expect(field.type).toBe("Integer")
    expect(field.name).toBe("x")
    expect(field.options).toStrictEqual({ required: true })
  })

  it("Object → primitive is refused without confirmation and leaves state untouched", () => {
    const state = namedObjectWithChildren()
    const dry = changeFieldType(state, [0], "String")
    expect(dry.plan.needsConfirmation).toBeTruthy()
    expect(dry.plan.lostDescription).toContain("child field")
    expect(dry.applied).toBeFalsy()
    expect(dry.state).toBe(state)
  })

  it("Object → primitive on confirm drops fields but keeps name + options", () => {
    const state = namedObjectWithChildren()
    const applied = changeFieldType(state, [0], "String", { confirm: true })
    const field = defined(applied.state.fields[0])
    expect(field.type).toBe("String")
    expect(field.name).toBe("obj")
    expect(field.options).toStrictEqual({ required: true })
    expect(field.fields).toBeUndefined()
  })

  it("Object → Object keeps children (no prompt)", () => {
    const state = namedObjectWithChildren()
    const result = changeFieldType(state, [0], "Object")
    expect(result.plan.needsConfirmation).toBeFalsy()
    expect(defined(defined(result.state.fields[0]).fields)).toHaveLength(1)
  })

  it("Object → Array is lossy and drops fields on confirm", () => {
    const state = namedObjectWithChildren()
    const dry = changeFieldType(state, [0], "Array")
    expect(dry.plan.needsConfirmation).toBeTruthy()
    const applied = changeFieldType(state, [0], "Array", { confirm: true })
    const field = defined(applied.state.fields[0])
    expect(field.type).toBe("Array")
    expect(field.fields).toBeUndefined()
    expect(field.items).toStrictEqual({ type: "String" })
  })

  it("empty Object → primitive is no-loss (no children to drop)", () => {
    const state = addField(baseState(), [], {
      ...createField("Object"),
      name: "e",
    })
    const result = changeFieldType(state, [0], "String")
    expect(result.plan.needsConfirmation).toBeFalsy()
    expect(result.applied).toBeTruthy()
    expect(defined(result.state.fields[0]).type).toBe("String")
  })

  it("Array → primitive is lossy and drops items on confirm", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "arr", type: "Array", items: { type: "String" } }],
      mutation: false,
    })
    const dry = changeFieldType(state, [0], "Integer")
    expect(dry.plan.needsConfirmation).toBeTruthy()
    const applied = changeFieldType(state, [0], "Integer", { confirm: true })
    const field = defined(applied.state.fields[0])
    expect(field.type).toBe("Integer")
    expect(field.items).toBeUndefined()
  })
})

describe("array item type-change", () => {
  it("Array<Object> → Array<String> is refused without confirmation", () => {
    const state = arrayOfObject()
    const dry = changeArrayItemType(state, [0], "String")
    expect(dry.plan.needsConfirmation).toBeTruthy()
    expect(dry.plan.lostDescription).toContain("child field")
    expect(dry.applied).toBeFalsy()
    expect(dry.state).toBe(state)
  })

  it("Array<Object> → Array<String> drops item fields on confirm", () => {
    const state = arrayOfObject()
    const applied = changeArrayItemType(state, [0], "String", {
      confirm: true,
    })
    expect(applied.applied).toBeTruthy()
    expect(defined(applied.state.fields[0]).items).toStrictEqual({
      type: "String",
    })
  })

  it("Array<String> → Array<Integer> is no-loss", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "a", type: "Array", items: { type: "String" } }],
      mutation: false,
    })
    const result = changeArrayItemType(state, [0], "Integer")
    expect(result.plan.needsConfirmation).toBeFalsy()
    expect(defined(result.state.fields[0]).items).toStrictEqual({
      type: "Integer",
    })
  })

  it("Array<String> → Array<Object> starts with empty object item (no prompt)", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "a", type: "Array", items: { type: "String" } }],
      mutation: false,
    })
    const result = changeArrayItemType(state, [0], "Object")
    expect(result.plan.needsConfirmation).toBeFalsy()
    expect(defined(result.state.fields[0]).items).toStrictEqual({
      type: "Object",
      fields: [],
    })
  })
})

describe("fieldNamePath — id → ancestry of names", () => {
  it("resolves a top-level field to a single-name path", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "id", type: "String" }],
      mutation: false,
    })
    const { id } = defined(state.fields[0])
    expect(fieldNamePath(state, id)).toStrictEqual(["id"])
  })

  it("resolves a nested Object child to its ancestry of names", () => {
    const state = namedObjectWithChildren()
    const inner = defined(defined(defined(state.fields[0]).fields)[0])
    expect(fieldNamePath(state, inner.id)).toStrictEqual(["obj", "inner"])
  })

  it("resolves an Array-of-Object item field through the array's name", () => {
    const state = arrayOfObject()
    const [sku] = defined(defined(defined(state.fields[0]).items).fields)
    expect(fieldNamePath(state, defined(sku).id)).toStrictEqual([
      "items",
      "sku",
    ])
  })

  it("returns undefined for an unknown id", () => {
    const state = namedObjectWithChildren()
    expect(fieldNamePath(state, "does-not-exist")).toBeUndefined()
  })

  it("keeps an empty name as an empty crumb (resolved, not unknown)", () => {
    const state = addField(baseState(), [], {
      ...createField("String"),
      name: "",
    })
    const { id } = defined(state.fields[0])
    expect(fieldNamePath(state, id)).toStrictEqual([""])
  })
})
const decimalState = (): EditorState =>
  fromDefinition({
    version: "2.0",
    tableName: "t",
    catalog: "c",
    schema: "s",
    fields: [
      {
        name: "price",
        type: "Decimal",
        options: { required: true, precision: 10, scale: 2 },
      },
      {
        name: "prices",
        type: "Array",
        items: { type: "Decimal", options: { precision: 5, scale: 1 } },
      },
    ],
    mutation: false,
  })

describe("Decimal precision and scale", () => {
  it("removes precision and scale when the type leaves Decimal, keeping other options", () => {
    const result = changeFieldType(decimalState(), [0], "Float")
    expect(result.applied).toBeTruthy()
    expect(result.state.fields[0]?.options).toStrictEqual({ required: true })
  })

  it("drops the options key when only precision and scale were set", () => {
    const state = setFieldOptions(decimalState(), [0], {
      precision: 10,
      scale: 2,
    })
    const result = changeFieldType(state, [0], "String")
    expect(result.state.fields[0]).not.toHaveProperty("options")
  })

  it("starts without precision and scale when the type becomes Decimal", () => {
    const state = fromDefinition({
      version: "2.0",
      tableName: "t",
      catalog: "c",
      schema: "s",
      fields: [{ name: "x", type: "Float", options: { required: true } }],
      mutation: false,
    })
    const result = changeFieldType(state, [0], "Decimal")
    expect(result.state.fields[0]?.options).toStrictEqual({ required: true })
  })

  it("sets, replaces and clears the precision and scale of array items", () => {
    const set = setArrayItemOptions(decimalState(), [1], {
      precision: 12,
      scale: 3,
    })
    expect(set.fields[1]?.items).toStrictEqual({
      type: "Decimal",
      options: { precision: 12, scale: 3 },
    })
    const cleared = setArrayItemOptions(set, [1], undefined)
    expect(cleared.fields[1]?.items).toStrictEqual({ type: "Decimal" })
  })

  it("refuses array item options on a field that is not an array", () => {
    expect(() =>
      setArrayItemOptions(decimalState(), [0], { precision: 1, scale: 0 })
    ).toThrow(/Array/u)
  })

  it("drops item options when the item type changes, keeps them when it stays", () => {
    const changed = changeArrayItemType(decimalState(), [1], "String")
    expect(changed.state.fields[1]?.items).toStrictEqual({ type: "String" })
    const kept = changeArrayItemType(decimalState(), [1], "Decimal")
    expect(kept.state.fields[1]?.items).toStrictEqual({
      type: "Decimal",
      options: { precision: 5, scale: 1 },
    })
  })
})
