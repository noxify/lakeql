/**
 * This oracle owns `transformRecords`' promise that every record comes back
 * keyed by API names, with each value read, normalized and nested the way the
 * schema and the field map say. It is checked on the array that
 * `transformRecords` returns, and it owns
 * `src/transform-records.ts#transformRecords`.
 *
 * ```ts
 * transformRecords({ records: [{ NAME: "x", unk: 1 }], schema, fields })
 *   // → [{ n: "x" }]: renamed to the API name, unknown fields dropped
 * transformRecords({ records: [{ name: null, NAME: "y" }], schema, fields })
 *   // → [{ n: null }]: the exact key wins, even when its value is null
 * transformRecords({ records: [{ a: { z: 1 } }], schema, fields })
 *   // → [{ __proto__: { z: 1 } }] with `__proto__` as an own key, when a node is named `__proto__`
 * transformRecords({ records: [{ a: new Date(0) }], schema, fields })
 *   // → [{ a: Date }] when `a` is an object property: only a plain object is rebuilt
 * transformRecords({ records: [{ NAME: 1, Name: 2 }], schema, fields })
 *   // → throws Error: Malformed adapter response: column "name" matches several keys that differ only in case: "NAME", "Name"
 * ```
 *
 * A field map names a node `__proto__` in only one way: by hand. The endpoint
 * validator rejects the name, so the plain assignment in `transformRecords`
 * works for every validated field map and silently loses the value for that
 * one. A reader who has seen the assignment `result[node.name] = value` knows
 * the other prototype-shaped names (`constructor`, `toString`) behave. The
 * oracle puts `__proto__` into the same grammar as them.
 *
 * Three moving parts decide the result. The schema's properties drive the
 * output: only a property with a node in the field map is emitted, in schema
 * order, named by the node. The record is read by the property's key, the
 * exact key first, otherwise the one key that differs only in case, because
 * Trino and Hive lowercase nested names. The endpoint validator rejects
 * columns that differ only in case, so a record with several such keys and
 * no exact one is a malformed adapter response and is rejected. The schema
 * type then decides the value: a scalar is copied (missing becomes null), a
 * plain object or an array recurses, and a value of the wrong shape is kept
 * as it is. A Date, a Map or a class instance is an object, but it is not a
 * plain one, and it is not rebuilt.
 *
 * - keys: for every record, schema and valid field map, an object that
 *   `transformRecords` builds has exactly one own key per schema property
 *   that has a node, named by the node's API name, in schema order, including
 *   a node named `__proto__`. Nothing else is emitted. Authority:
 *   `transform-records.ts` `fields` doc and the "unknown fields" comment.
 * - lookup: for every such property, a value present under the exact key, or
 *   else under the one key that differs only in case, is the value read, and
 *   an exact key wins even when its value is null or undefined. When no key
 *   matches exactly and several differ only in case, the call throws an
 *   `Error` that names the column and the keys. Authority: `readColumn` doc;
 *   `cte-normalizer.ts`, the "Malformed adapter response" errors. Decision by
 *   Marcus Reinhardt (GitHub noxify), 2026-12-03: the exact key wins, even
 *   when empty, and ambiguous keys throw.
 * - scalars: a scalar property that is missing, null or undefined is null, and
 *   any other value is returned as it is, whether it is 0, false, "" or an
 *   object. Authority: `transformValue` doc, "Scalar values are copied through".
 * - structure: an object or array property that is missing, null or
 *   undefined is null. An object property with an object value, and an array
 *   property with an array value, recurse with the property's children, array
 *   element by element and array of arrays level by level, and an element
 *   that is not an object is null or kept as it is. A value of the wrong
 *   shape is kept as it is, and so is a value that is an object but not a
 *   plain one (a Date, a Map, a class instance). Authority: `transformValue`
 *   doc and its "preserve as-is" comments. Decision by Marcus Reinhardt
 *   (GitHub noxify), 2026-12-03: the rule for a value that is not an object
 *   applies to anything that is not a plain object.
 * - purity: for every input that is not a malformed adapter response, the call
 *   returns without throwing; it leaves its input unchanged, also when it
 *   rejects a record, returns a new array of the same length, and gives the
 *   same record whether it runs on its own or inside a batch. Authority:
 *   `transformRecords` doc, "A new array of transformed records".
 *
 * The model does not read the records the driver builds. It reads the
 * generated plan (the field specs and the cells that the records were built
 * from) and computes the answer from the cell rules above. The grammar
 * builds each record from cells and field specs, in five styles per key:
 * exact, other case only, exact with an other-case decoy, absent, and two
 * other-case keys with no exact one. A cell can hold a Date, a Map or a class
 * instance, which the driver reads as tagged data. It
 * generates nodes without properties and properties without nodes, shape
 * mismatches, and three levels of nesting. The driver calls
 * `transformRecords` on a fresh copy of the input, observes the result, a
 * snapshot of the input before and after, and each record transformed alone.
 * Each law's check reads the observed result at the paths its law covers.
 *
 * Limits. The grammar generates field maps whose columns, compared in lower
 * case, and API names are unique at each level, because the endpoint
 * validator rejects the others. A kept value is compared by its data, not by
 * its identity. A key with a single cased letter has no second other-case
 * spelling, so it cannot be ambiguous. Date and timezone decoding stays with
 * the adapter normalizers.
 */
import type { EndpointFieldNode } from "@lakeql/datasource"
import { differs, oracleProperty, pass } from "@tanstack/oracles"
import type {
  Observation,
  OraclePropertyOptions,
  Verdict,
} from "@tanstack/oracles"
import * as fc from "fast-check"

import { transformRecords } from "../src/transform-records"
import type { TransformSchema } from "../src/transform-records"

type Prim = string | number | boolean
type CellValue =
  | { t: "missing" }
  | { t: "null" }
  | { t: "undef" }
  | { t: "prim"; v: Prim }
  | { t: "obj"; cells: Cell[]; extras: number; bare: boolean }
  | { t: "arr"; items: Cell[] }
  | { t: "date" }
  | { t: "map" }
  | { t: "instance" }
/** One value of a record: how its key is spelled, and what it holds. */
interface Cell {
  s: "exact" | "swap" | "both" | "decoyFirst" | "collide"
  v: CellValue
}
type Kind =
  | "scalar"
  | "scalarArray"
  | "object"
  | "objectArray"
  | "objectArrayArray"
interface FieldSpec {
  key: string
  nodeCase: "same" | "upper" | "lower"
  nameMode: "same" | "renamed" | "proto"
  presence: "both" | "schemaOnly" | "nodeOnly"
  kind: Kind
  children?: FieldSpec[]
}
interface Row {
  cells: Cell[]
  extras: number
}
interface History {
  fields: FieldSpec[]
  rows: Row[]
}
interface ResolvedField extends Omit<FieldSpec, "children"> {
  apiName: string
  children: ResolvedField[]
}
interface Plan {
  fields: ResolvedField[]
  rows: Row[]
}
type PathSegment = string | number
type EntryCheck =
  | { kind: "equals"; value: unknown }
  | { kind: "keys"; keys: string[] }
  | { kind: "plainObject" }
  | { kind: "array"; length: number }
interface Entry {
  law: "keys" | "lookup" | "scalars" | "structure"
  path: PathSegment[]
  check: EntryCheck
}
interface Expected {
  count: number
  rejected: string | null
  entries: Entry[]
  states: string[]
}

const MISSING: Cell = { s: "exact", v: { t: "missing" } }
const DECOY: CellValue = { t: "prim", v: "decoy" }

// ---------------------------------------------------------------------------
// Grammar: the field maps, and the records built from cells.
// ---------------------------------------------------------------------------

const keyStems = [
  "a",
  "B",
  "id",
  "Name",
  "user name",
  "Zip-Code",
  "constructor",
  "toString",
  "__proto__",
  "café",
] as const

const primArb: fc.Arbitrary<Prim> = fc.oneof(
  fc.string({ maxLength: 5, unit: "binary" }),
  fc.integer({ min: -10, max: 10 }),
  fc.constantFrom(-0, 1.5, 1e21),
  fc.boolean()
)

const { cell: cellArb } = fc.letrec<{ cell: Cell; cellValue: CellValue }>(
  (tie) => ({
    cell: fc.record({
      s: fc.constantFrom(
        "exact" as const,
        "swap" as const,
        "both" as const,
        "decoyFirst" as const,
        "collide" as const
      ),
      v: tie("cellValue"),
    }),
    cellValue: fc.oneof(
      { depthIdentifier: "cell", maxDepth: 4 },
      fc.record({ t: fc.constant("missing" as const) }),
      fc.record({ t: fc.constant("null" as const) }),
      fc.record({ t: fc.constant("undef" as const) }),
      fc.record({ t: fc.constant("prim" as const), v: primArb }),
      fc.record({
        t: fc.constant("obj" as const),
        bare: fc.boolean(),
        cells: fc.array(tie("cell"), { maxLength: 3 }),
        extras: fc.integer({ min: 0, max: 2 }),
      }),
      fc.record({
        t: fc.constant("arr" as const),
        items: fc.array(tie("cell"), { maxLength: 4 }),
      }),
      fc.record({ t: fc.constant("date" as const) }),
      fc.record({ t: fc.constant("map" as const) }),
      fc.record({ t: fc.constant("instance" as const) })
    ),
  })
)

const fieldBase = {
  key: fc.constantFrom(...keyStems),
  nodeCase: fc.constantFrom(
    "same" as const,
    "upper" as const,
    "lower" as const
  ),
  nameMode: fc.constantFrom(
    "same" as const,
    "renamed" as const,
    "proto" as const
  ),
  presence: fc.constantFrom(
    "both" as const,
    "both" as const,
    "both" as const,
    "schemaOnly" as const,
    "nodeOnly" as const
  ),
}
const allKinds = fc.constantFrom(
  "scalar" as const,
  "scalarArray" as const,
  "object" as const,
  "objectArray" as const,
  "objectArrayArray" as const
)
const leafField: fc.Arbitrary<FieldSpec> = fc.record({
  ...fieldBase,
  kind: fc.constantFrom("scalar" as const, "scalarArray" as const),
})
const requiredKeys = [
  "key",
  "nodeCase",
  "nameMode",
  "presence",
  "kind",
] as const
const midField: fc.Arbitrary<FieldSpec> = fc.record(
  {
    ...fieldBase,
    kind: allKinds,
    children: fc.array(leafField, { maxLength: 2 }),
  },
  { requiredKeys: [...requiredKeys] }
)
const topField: fc.Arbitrary<FieldSpec> = fc.record(
  {
    ...fieldBase,
    kind: allKinds,
    children: fc.array(midField, { maxLength: 2 }),
  },
  { requiredKeys: [...requiredKeys] }
)
const rowArb: fc.Arbitrary<Row> = fc.record({
  cells: fc.array(cellArb, { maxLength: 5 }),
  extras: fc.integer({ min: 0, max: 2 }),
})
const historyArb: fc.Arbitrary<History> = fc.record({
  fields: fc.array(topField, { maxLength: 5 }),
  rows: fc.array(rowArb, { maxLength: 3 }),
})

/**
 * Drops fields whose lower-cased key repeats at a level, and gives every
 * field an API name that is unique at its level: the endpoint validator
 * rejects the other field maps. A `proto` field takes the name `__proto__`
 * when no earlier field already holds it.
 */
function resolveFields(fields: readonly FieldSpec[]): ResolvedField[] {
  const keys = new Set<string>()
  const names = new Set<string>()
  const out: ResolvedField[] = []
  for (const field of fields) {
    const lowered = field.key.toLowerCase()
    if (keys.has(lowered)) {
      continue
    }
    keys.add(lowered)
    let apiName =
      field.nameMode === "renamed" ? `${field.key}Renamed` : field.key
    if (field.nameMode === "proto") {
      apiName = "__proto__"
    }
    if (names.has(apiName)) {
      apiName = `${field.key}Renamed`
    }
    names.add(apiName)
    out.push({
      ...field,
      apiName,
      children: resolveFields(field.children ?? []),
    })
  }
  return out
}

function resolve(history: History): Plan {
  return { fields: resolveFields(history.fields), rows: history.rows }
}

// ---------------------------------------------------------------------------
// Building the input the driver hands to production.
// ---------------------------------------------------------------------------

/** Defines an own enumerable property, so `__proto__` stays a plain key. */
function put(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  })
}

/** The key spelled in the other case. */
function variant(key: string): string {
  return key === key.toUpperCase() ? key.toLowerCase() : key.toUpperCase()
}

/** The plain value of a cell, whatever the schema says about it. */
/** A class instance, which is not a plain object. */
class Opaque {
  readonly a = "x"
}

/**
 * The spellings of a key that differ from it only in case. Two of them make a
 * record ambiguous; a key with fewer cannot be made ambiguous.
 */
function caseVariants(key: string): string[] {
  const capitalized = key.charAt(0).toUpperCase() + key.slice(1).toLowerCase()
  const inverted = key.charAt(0).toLowerCase() + key.slice(1).toUpperCase()
  return [
    ...new Set([key.toUpperCase(), key.toLowerCase(), capitalized, inverted]),
  ].filter((spelling) => spelling !== key)
}

/** The style of a cell: a key that cannot collide is spelled in the other case. */
function styleOf(cell: Cell, key: string): Cell["s"] {
  return cell.s === "collide" && caseVariants(key).length < 2 ? "swap" : cell.s
}

function rawOf(value: CellValue): unknown {
  switch (value.t) {
    case "date": {
      return new Date(86_400_000)
    }
    case "map": {
      return new Map([["a", 1]])
    }
    case "instance": {
      return new Opaque()
    }
    case "missing":
    case "undef": {
      return undefined
    }
    case "null": {
      return null
    }
    case "prim": {
      return value.v
    }
    case "obj": {
      // An object without a prototype is a plain object too.
      const out = value.bare ? Object.create(null) : {}
      for (const [index, child] of value.cells.entries()) {
        if (child.v.t !== "missing") {
          put(out, `k${index}`, rawOf(child.v))
        }
      }
      for (let extra = 0; extra < value.extras; extra += 1) {
        put(out, `x${extra}`, extra)
      }
      return out
    }
    default: {
      return value.items.map((item) => rawOf(item.v))
    }
  }
}

function buildRecord(
  fields: readonly ResolvedField[],
  cells: readonly Cell[],
  extras: number,
  bare = false
): Record<string, unknown> {
  const record: Record<string, unknown> = bare ? Object.create(null) : {}
  for (const [index, field] of fields.entries()) {
    const cell = cells[index] ?? MISSING
    const style = styleOf(cell, field.key)
    if (style === "collide") {
      // Two keys that differ from the column only in case, and no exact key.
      const [first = "", second = ""] = caseVariants(field.key)
      put(
        record,
        first,
        cell.v.t === "missing" ? "decoy" : buildValue(field, cell.v)
      )
      put(record, second, "decoy")
      continue
    }
    if (cell.v.t === "missing") {
      if (style === "both" || style === "decoyFirst") {
        put(record, variant(field.key), "decoy")
      }
      continue
    }
    const value = buildValue(field, cell.v)
    if (style === "exact") {
      put(record, field.key, value)
    } else if (style === "swap") {
      put(record, variant(field.key), value)
    } else if (style === "both") {
      put(record, field.key, value)
      put(record, variant(field.key), "decoy")
    } else {
      put(record, variant(field.key), "decoy")
      put(record, field.key, value)
    }
  }
  for (let extra = 0; extra < extras; extra += 1) {
    put(record, `unk${extra}`, extra)
  }
  return record
}

function buildElement(field: ResolvedField, value: CellValue): unknown {
  return value.t === "obj"
    ? buildRecord(field.children, value.cells, value.extras, value.bare)
    : rawOf(value)
}

function buildValue(field: ResolvedField, value: CellValue): unknown {
  switch (field.kind) {
    case "object": {
      return buildElement(field, value)
    }
    case "objectArray": {
      return value.t === "arr"
        ? value.items.map((item) => buildElement(field, item.v))
        : rawOf(value)
    }
    case "objectArrayArray": {
      return value.t === "arr"
        ? value.items.map((item) =>
            item.v.t === "arr"
              ? item.v.items.map((inner) => buildElement(field, inner.v))
              : rawOf(item.v)
          )
        : rawOf(value)
    }
    default: {
      return rawOf(value)
    }
  }
}

function buildObjectSchema(fields: readonly ResolvedField[]): TransformSchema {
  const properties: Record<string, TransformSchema> = {}
  for (const field of fields) {
    if (field.presence !== "nodeOnly") {
      put(properties, field.key, buildFieldSchema(field))
    }
  }
  return { properties, type: "object" }
}

function buildFieldSchema(field: ResolvedField): TransformSchema {
  switch (field.kind) {
    case "scalar": {
      return { type: "string" }
    }
    case "scalarArray": {
      return { items: { type: "string" }, type: "array" }
    }
    case "object": {
      return buildObjectSchema(field.children)
    }
    case "objectArray": {
      return { items: buildObjectSchema(field.children), type: "array" }
    }
    default: {
      return {
        items: { items: buildObjectSchema(field.children), type: "array" },
        type: "array",
      }
    }
  }
}

function buildNodes(fields: readonly ResolvedField[]): EndpointFieldNode[] {
  return fields
    .filter((field) => field.presence !== "schemaOnly")
    .map((field) => {
      const column =
        field.nodeCase === "upper"
          ? field.key.toUpperCase()
          : field.nodeCase === "lower"
            ? field.key.toLowerCase()
            : field.key
      const node: EndpointFieldNode = {
        column,
        name: field.apiName,
        type: "String",
      }
      return field.kind === "scalar" || field.kind === "scalarArray"
        ? node
        : { ...node, children: buildNodes(field.children) }
    })
}

// ---------------------------------------------------------------------------
// The model: what each cell is owed, computed from the plan alone.
// ---------------------------------------------------------------------------

const prototypeKeys = new Set(["constructor", "toString", "__proto__"])

/** A Date, a Map or a class instance: an object that is not a plain one. */
function isNonPlain(value: CellValue): boolean {
  return value.t === "date" || value.t === "map" || value.t === "instance"
}

function isNullish(value: CellValue): boolean {
  return value.t === "missing" || value.t === "null" || value.t === "undef"
}

/** The value that a lookup reads for a cell: an exact key wins over a decoy. */
function source(cell: Cell | undefined, key: string): CellValue {
  if (cell === undefined) {
    return MISSING.v
  }
  const style = styleOf(cell, key)
  return style !== "exact" && style !== "swap" && cell.v.t === "missing"
    ? DECOY
    : cell.v
}

function expectObject(
  fields: readonly ResolvedField[],
  cells: readonly Cell[],
  extras: number,
  path: PathSegment[],
  entries: Entry[],
  states: Set<string>,
  rejected: string[]
): void {
  const emitted = fields.filter((field) => field.presence === "both")
  entries.push({
    check: { keys: emitted.map((field) => field.apiName), kind: "keys" },
    law: "keys",
    path,
  })
  if (extras > 0) {
    states.add("unknown record field")
  }
  if (path.length >= 3) {
    states.add("nested object")
  }
  for (const [index, field] of fields.entries()) {
    if (field.presence === "schemaOnly") {
      states.add("property without node")
    } else if (field.presence === "nodeOnly") {
      states.add("node without property")
    }
    if (prototypeKeys.has(field.key)) {
      states.add("prototype-named key")
    }
    if (field.presence !== "both") {
      continue
    }
    if (field.apiName === "__proto__") {
      states.add("api name __proto__")
    }
    const cell = cells[index]
    if (cell !== undefined && styleOf(cell, field.key) === "collide") {
      states.add("keys that differ only in case")
      const [first = "", second = ""] = caseVariants(field.key)
      rejected.push(
        `Error: Malformed adapter response: column "${field.key}" matches several keys that differ only in case: "${first}", "${second}"`
      )
    }
    if (cell !== undefined && cell.v.t !== "missing") {
      const style = styleOf(cell, field.key)
      if (style === "swap") {
        states.add("case-variant key")
      } else if (style === "both" || style === "decoyFirst") {
        states.add(
          isNullish(cell.v)
            ? "null exact key beats other-case key"
            : "exact key beats other-case key"
        )
      }
    }
    expectField(
      field,
      source(cell, field.key),
      [...path, field.apiName],
      entries,
      states,
      rejected
    )
  }
}

function expectElement(
  field: ResolvedField,
  value: CellValue,
  path: PathSegment[],
  entries: Entry[],
  states: Set<string>,
  rejected: string[]
): void {
  if (isNullish(value)) {
    states.add("array element not an object")
    entries.push({
      check: { kind: "equals", value: null },
      law: "structure",
      path,
    })
  } else if (value.t === "obj") {
    states.add("array of objects")
    if (value.bare) {
      states.add("object without a prototype")
    }
    entries.push({ check: { kind: "plainObject" }, law: "structure", path })
    expectObject(
      field.children,
      value.cells,
      value.extras,
      path,
      entries,
      states,
      rejected
    )
  } else {
    states.add("array element not an object")
    if (isNonPlain(value)) {
      states.add("non-plain object where an object is expected")
    }
    entries.push({
      check: { kind: "equals", value: rawOf(value) },
      law: "structure",
      path,
    })
  }
}

function expectField(
  field: ResolvedField,
  value: CellValue,
  path: PathSegment[],
  entries: Entry[],
  states: Set<string>,
  rejected: string[]
): void {
  const equals = (expected: unknown, law: Entry["law"]) =>
    entries.push({ check: { kind: "equals", value: expected }, law, path })
  if (field.kind === "scalar") {
    if (value.t === "prim") {
      equals(value.v, "lookup")
    } else {
      equals(isNullish(value) ? null : rawOf(value), "scalars")
    }
    return
  }
  if (isNullish(value)) {
    states.add("nullish structure")
    equals(null, "structure")
    return
  }
  if (field.kind === "scalarArray") {
    equals(rawOf(value), "structure")
    return
  }
  if (field.kind === "object") {
    if (value.t === "obj") {
      if (value.bare) {
        states.add("object without a prototype")
      }
      entries.push({ check: { kind: "plainObject" }, law: "structure", path })
      expectObject(
        field.children,
        value.cells,
        value.extras,
        path,
        entries,
        states,
        rejected
      )
    } else {
      states.add("shape mismatch preserved")
      if (isNonPlain(value)) {
        states.add("non-plain object where an object is expected")
      }
      equals(rawOf(value), "structure")
    }
    return
  }
  if (value.t !== "arr") {
    states.add("shape mismatch preserved")
    equals(rawOf(value), "structure")
    return
  }
  entries.push({
    check: { kind: "array", length: value.items.length },
    law: "structure",
    path,
  })
  for (const [index, item] of value.items.entries()) {
    const itemPath = [...path, index]
    if (field.kind === "objectArray") {
      expectElement(field, item.v, itemPath, entries, states, rejected)
    } else if (isNullish(item.v)) {
      entries.push({
        check: { kind: "equals", value: null },
        law: "structure",
        path: itemPath,
      })
    } else if (item.v.t === "arr") {
      states.add("array of arrays")
      entries.push({
        check: { kind: "array", length: item.v.items.length },
        law: "structure",
        path: itemPath,
      })
      for (const [innerIndex, inner] of item.v.items.entries()) {
        expectElement(
          field,
          inner.v,
          [...itemPath, innerIndex],
          entries,
          states,
          rejected
        )
      }
    } else {
      states.add("shape mismatch preserved")
      entries.push({
        check: { kind: "equals", value: rawOf(item.v) },
        law: "structure",
        path: itemPath,
      })
    }
  }
}

function model(plan: Plan): Expected {
  const entries: Entry[] = []
  const states = new Set<string>()
  if (plan.rows.length === 0) {
    states.add("no records")
  }
  const rejected: string[] = []
  for (const [index, row] of plan.rows.entries()) {
    expectObject(
      plan.fields,
      row.cells,
      row.extras,
      [index],
      entries,
      states,
      rejected
    )
  }
  return {
    count: plan.rows.length,
    entries,
    // The first ambiguous record the call reaches is the one it names.
    rejected: rejected[0] ?? null,
    states: [...states],
  }
}

// ---------------------------------------------------------------------------
// The driver: calls production on a fresh copy of the input.
// ---------------------------------------------------------------------------

function buildInput(plan: Plan) {
  return {
    fields: buildNodes(plan.fields),
    records: plan.rows.map((row) =>
      buildRecord(plan.fields, row.cells, row.extras)
    ),
    schema: buildObjectSchema(plan.fields),
  }
}

/**
 * Copies a value as plain data: every object keeps its own enumerable keys
 * and loses its prototype, and the paths of objects that had a prototype
 * other than `Object.prototype` are recorded, so that a changed prototype is
 * a finding and not a driver error.
 */
function toData(
  value: unknown,
  path: readonly PathSegment[],
  foreign: string[]
): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => toData(item, [...path, index], foreign))
  }
  if (typeof value !== "object" || value === null) {
    return value
  }
  // Values that are not plain objects are kept as they are, so they are read
  // as tagged data, and their prototype is not a finding.
  if (value instanceof Date) {
    return { $date: value.getTime() }
  }
  if (value instanceof Map) {
    return {
      $map: [...value].map(([key, item]) => [
        key,
        toData(item, [...path, String(key)], foreign),
      ]),
    }
  }
  if (value instanceof Opaque) {
    return { $opaque: value.a }
  }
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) {
    foreign.push(path.join("."))
  }
  const copy = {}
  for (const key of Object.keys(value)) {
    put(
      copy,
      key,
      toData((value as Record<string, unknown>)[key], [...path, key], foreign)
    )
  }
  return copy
}

function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void
): void {
  const input = buildInput(plan)
  observe("inputBefore", toData(input.records, [], []))
  let result: Record<string, unknown>[]
  try {
    result = transformRecords(input)
  } catch (error) {
    // A malformed adapter response is rejected by an Error.
    observe("rejected", String(error))
    observe("threw", null)
    observe("inputAfter", toData(input.records, [], []))
    return
  }
  const foreign: string[] = []
  observe("rejected", null)
  observe("threw", null)
  observe("result", toData(result, [], foreign))
  observe("prototypes", foreign)
  observe("fresh", Array.isArray(result) && result !== input.records)
  observe("inputAfter", toData(input.records, [], []))
  observe(
    "single",
    input.records.map((record) => {
      const [only] = transformRecords({ ...input, records: [record] })
      return toData(only, [], [])
    })
  )
}

// ---------------------------------------------------------------------------
// The checks: each law reads the observed result at the paths it covers.
// ---------------------------------------------------------------------------

const ABSENT = "<absent>"

function observed(
  observations: readonly Observation[],
  checkpoint: string
): unknown {
  return observations.find((entry) => entry.checkpoint === checkpoint)?.value
}

function getAt(value: unknown, path: readonly PathSegment[]): unknown {
  let current = value
  for (const segment of path) {
    if (
      typeof current !== "object" ||
      current === null ||
      !Object.hasOwn(current, segment)
    ) {
      return ABSENT
    }
    current = (current as Record<PathSegment, unknown>)[segment]
  }
  return current
}

/** Compares the observed result with one entry of the model. */
function checkEntry(
  entry: Entry,
  law: Entry["law"],
  result: unknown
): Verdict | undefined {
  const at = getAt(result, entry.path)
  const label = `result.${entry.path.join(".")}`
  const isObject = typeof at === "object" && at !== null && !Array.isArray(at)
  switch (entry.check.kind) {
    case "equals": {
      return differs(label, law, at, toData(entry.check.value, [], []))
    }
    case "keys": {
      return differs(
        label,
        law,
        isObject ? Object.keys(at) : ABSENT,
        entry.check.keys,
        "the object's own keys differ from the owed keys"
      )
    }
    case "plainObject": {
      return differs(label, law, isObject, true, "the value is not an object")
    }
    default: {
      return differs(
        label,
        law,
        Array.isArray(at) ? at.length : ABSENT,
        entry.check.length,
        "the value is not an array of the owed length"
      )
    }
  }
}

function checkEntries(
  law: Entry["law"],
  expected: Expected,
  observations: readonly Observation[]
): Verdict {
  const threw = differs(
    "threw",
    law,
    observed(observations, "threw"),
    null,
    "production threw"
  )
  if (threw !== undefined) {
    return threw
  }
  // The lookup law judges whether a record is rejected; the others judge the
  // result of a record that is not.
  const rejected = observed(observations, "rejected") ?? null
  if (law === "lookup") {
    const verdict = differs(
      "rejected",
      law,
      rejected,
      expected.rejected,
      "a record whose keys differ from a column only in case is not rejected as owed"
    )
    if (verdict !== undefined) {
      return verdict
    }
  }
  if (rejected !== null || expected.rejected !== null) {
    return pass
  }
  const result = observed(observations, "result")
  const foreign =
    law === "keys"
      ? differs(
          "prototypes",
          law,
          observed(observations, "prototypes"),
          [],
          "an object that transformRecords built has a changed prototype"
        )
      : undefined
  if (foreign !== undefined) {
    return foreign
  }
  for (const entry of expected.entries) {
    if (entry.law !== law) {
      continue
    }
    const verdict = checkEntry(entry, law, result)
    if (verdict !== undefined) {
      return verdict
    }
  }
  return pass
}

function checkPurity(
  expected: Expected,
  observations: readonly Observation[]
): Verdict {
  const law = "purity"
  const result = observed(observations, "result")
  if (expected.rejected !== null) {
    return (
      differs(
        "rejected",
        law,
        observed(observations, "rejected") ?? null,
        expected.rejected,
        "production did not reject the record as owed"
      ) ??
      differs(
        "inputAfter",
        law,
        observed(observations, "inputAfter"),
        observed(observations, "inputBefore"),
        "the call changed its input"
      ) ??
      pass
    )
  }
  return (
    differs(
      "threw",
      law,
      observed(observations, "threw"),
      null,
      "production threw"
    ) ??
    differs(
      "rejected",
      law,
      observed(observations, "rejected") ?? null,
      null,
      "production rejected a record that is not malformed"
    ) ??
    differs(
      "result length",
      law,
      Array.isArray(result) ? result.length : ABSENT,
      expected.count,
      "the result is not an array of one record per input record"
    ) ??
    differs(
      "fresh",
      law,
      observed(observations, "fresh"),
      true,
      "the result is not a new array"
    ) ??
    differs(
      "inputAfter",
      law,
      observed(observations, "inputAfter"),
      observed(observations, "inputBefore"),
      "the call changed its input"
    ) ??
    differs(
      "single",
      law,
      observed(observations, "single"),
      result,
      "a record transformed alone differs from the same record in a batch"
    ) ??
    pass
  )
}

// ---------------------------------------------------------------------------
// Calibrations: wrong answers that each law must reject.
// ---------------------------------------------------------------------------

function setAt(
  value: unknown,
  path: readonly PathSegment[],
  replacement: unknown
): void {
  let current = value as Record<PathSegment, unknown>
  for (const segment of path.slice(0, -1)) {
    current = current[segment] as Record<PathSegment, unknown>
  }
  const last = path.at(-1)
  if (last !== undefined) {
    put(current, String(last), replacement)
  }
}

/** A trace whose result carries `replacement` at the first entry of a law. */
function corruptResult(
  law: Entry["law"],
  kind: EntryCheck["kind"],
  replacement: (entry: Entry) => unknown,
  at: (entry: Entry) => PathSegment[] = (entry) => entry.path
) {
  return (
    trace: readonly Observation[],
    plan: Plan
  ): readonly Observation[] | undefined => {
    const entry = model(plan).entries.find(
      (candidate) => candidate.law === law && candidate.check.kind === kind
    )
    if (entry === undefined) {
      return undefined
    }
    const result = structuredClone(observed(trace, "result"))
    setAt(result, at(entry), replacement(entry))
    return trace.map((item) =>
      item.checkpoint === "result" ? { ...item, value: result } : item
    )
  }
}

function spec(
  key: string,
  kind: Kind,
  extra: Partial<FieldSpec> = {}
): FieldSpec {
  return {
    key,
    kind,
    nameMode: "same",
    nodeCase: "same",
    presence: "both",
    ...extra,
  }
}
const prim = (v: Prim, s: Cell["s"] = "exact"): Cell => ({
  s,
  v: { t: "prim", v },
})
const absent = (s: Cell["s"] = "exact"): Cell => ({ s, v: { t: "missing" } })
const nul = (s: Cell["s"] = "exact"): Cell => ({ s, v: { t: "null" } })
const obj = (cells: Cell[], extras = 0, bare = false): Cell => ({
  s: "exact",
  v: { bare, cells, extras, t: "obj" },
})
const arr = (items: Cell[]): Cell => ({ s: "exact", v: { items, t: "arr" } })
const nonPlain = (t: "date" | "map" | "instance"): Cell => ({
  s: "exact",
  v: { t },
})
const colliding = (value: Cell): Cell => ({ ...value, s: "collide" })

const constructed = [
  {
    build: (): History => ({
      fields: [
        spec("Name", "scalar", { nameMode: "renamed", nodeCase: "lower" }),
        spec("id", "scalar"),
        spec("user name", "scalar", { nodeCase: "upper" }),
      ],
      rows: [
        { cells: [prim("x", "swap"), prim(7), prim(0, "swap")], extras: 1 },
        { cells: [prim("", "swap"), absent(), nul()], extras: 0 },
      ],
    }),
    enters: ["case-variant key", "unknown record field"],
    name: "case-variant keys",
  },
  {
    build: (): History => ({
      fields: [spec("a", "scalar"), spec("B", "scalar"), spec("id", "scalar")],
      rows: [
        {
          cells: [prim("exact", "both"), nul("both"), absent("both")],
          extras: 0,
        },
        {
          cells: [
            { s: "both", v: { t: "undef" } },
            prim(false, "both"),
            prim(1, "swap"),
          ],
          extras: 0,
        },
        {
          cells: [nul("decoyFirst"), prim("exact", "decoyFirst"), absent()],
          extras: 0,
        },
      ],
    }),
    enters: [
      "exact key beats other-case key",
      "null exact key beats other-case key",
    ],
    name: "exact key and other-case decoy",
  },
  {
    build: (): History => ({
      fields: [
        spec("a", "object", { children: [spec("id", "scalar")] }),
        spec("B", "object", { children: [spec("id", "scalar")] }),
        spec("Name", "objectArray", { children: [spec("id", "scalar")] }),
        spec("id", "scalarArray"),
        spec("café", "scalar"),
      ],
      rows: [
        {
          cells: [
            prim("s"),
            arr([prim(1)]),
            obj([prim(1)]),
            obj([prim(2)]),
            nul(),
          ],
          extras: 0,
        },
        {
          cells: [nul(), absent(), nul(), arr([prim("z"), nul()]), obj([])],
          extras: 0,
        },
      ],
    }),
    enters: ["shape mismatch preserved", "nullish structure"],
    name: "shape mismatches and nulls",
  },
  {
    build: (): History => ({
      fields: [
        spec("a", "object", {
          children: [
            spec("Zip-Code", "scalar", { nameMode: "renamed" }),
            spec("B", "object", { children: [spec("id", "scalar")] }),
          ],
        }),
        spec("Name", "objectArray", {
          children: [spec("id", "scalar"), spec("a", "scalar")],
        }),
        spec("id", "objectArrayArray", { children: [spec("a", "scalar")] }),
      ],
      rows: [
        {
          cells: [
            obj([prim("10115", "swap"), obj([prim(5)], 1)], 1),
            arr([obj([prim(1), prim(2)], 1), nul(), prim("p"), absent()]),
            arr([arr([obj([prim("v")]), nul()]), nul(), prim(3), arr([])]),
          ],
          extras: 0,
        },
      ],
    }),
    enters: [
      "nested object",
      "array of objects",
      "array element not an object",
      "array of arrays",
    ],
    name: "nested objects and arrays",
  },
  {
    build: (): History => ({
      fields: [
        spec("constructor", "scalar"),
        spec("toString", "scalar"),
        spec("__proto__", "scalar", { nameMode: "renamed" }),
        spec("a", "scalar"),
      ],
      rows: [
        { cells: [prim("c"), prim("t"), prim("p"), prim("a")], extras: 0 },
      ],
    }),
    enters: ["prototype-named key"],
    name: "prototype-named keys",
  },
  {
    build: (): History => ({
      fields: [spec("a", "scalar", { nameMode: "proto" }), spec("B", "scalar")],
      rows: [{ cells: [prim("v"), prim("w")], extras: 0 }],
    }),
    enters: ["api name __proto__"],
    name: "api name __proto__ on a scalar",
  },
  {
    build: (): History => ({
      fields: [
        spec("a", "object", {
          children: [spec("id", "scalar")],
          nameMode: "proto",
        }),
      ],
      rows: [{ cells: [obj([prim(1)])], extras: 0 }],
    }),
    enters: ["api name __proto__"],
    name: "api name __proto__ on an object",
  },
  {
    build: (): History => ({
      fields: [spec("a", "scalar")],
      rows: [],
    }),
    enters: ["no records"],
    name: "no records",
  },
  {
    build: (): History => ({
      fields: [
        spec("a", "object", { children: [spec("id", "scalar")] }),
        spec("B", "objectArray", { children: [spec("id", "scalar")] }),
        spec("Name", "objectArrayArray", { children: [spec("id", "scalar")] }),
        spec("id", "scalar"),
      ],
      rows: [
        {
          cells: [
            nonPlain("date"),
            arr([nonPlain("instance"), obj([prim(1)]), nonPlain("map")]),
            arr([arr([nonPlain("date")]), nonPlain("map")]),
            nonPlain("instance"),
          ],
          extras: 0,
        },
        {
          cells: [nonPlain("map"), nonPlain("date"), nonPlain("instance")],
          extras: 0,
        },
      ],
    }),
    enters: ["non-plain object where an object is expected"],
    name: "non-plain objects",
  },
  {
    build: (): History => ({
      fields: [
        spec("a", "object", { children: [spec("id", "scalar")] }),
        spec("B", "objectArray", { children: [spec("id", "scalar")] }),
      ],
      rows: [
        {
          cells: [
            obj([prim("v", "swap")], 1, true),
            arr([obj([prim(2)], 0, true), nonPlain("date")]),
          ],
          extras: 0,
        },
      ],
    }),
    enters: ["object without a prototype"],
    name: "objects without a prototype",
  },
  {
    build: (): History => ({
      fields: [spec("Name", "scalar"), spec("id", "scalar")],
      rows: [
        { cells: [prim("x"), prim(1)], extras: 0 },
        { cells: [prim("y"), colliding(prim(2))], extras: 0 },
      ],
    }),
    enters: ["keys that differ only in case"],
    name: "keys that differ only in case",
  },
  {
    build: (): History => ({
      fields: [
        spec("a", "object", { children: [spec("id", "scalar")] }),
        spec("B", "scalar"),
      ],
      rows: [
        { cells: [obj([colliding(absent())]), colliding(prim(1))], extras: 0 },
      ],
    }),
    enters: ["keys that differ only in case"],
    name: "keys that differ only in case in a nested object",
  },
  {
    build: (): History => ({
      fields: [
        spec("a", "scalar", { presence: "schemaOnly" }),
        spec("B", "scalar", { presence: "nodeOnly" }),
        spec("id", "scalar"),
      ],
      rows: [{ cells: [prim("x"), prim("y"), prim("z")], extras: 0 }],
    }),
    enters: ["property without node", "node without property"],
    name: "properties and nodes that do not pair",
  },
] as const

const states = [
  "case-variant key",
  "unknown record field",
  "exact key beats other-case key",
  "null exact key beats other-case key",
  "shape mismatch preserved",
  "nullish structure",
  "nested object",
  "array of objects",
  "array element not an object",
  "array of arrays",
  "prototype-named key",
  "api name __proto__",
  "no records",
  "property without node",
  "node without property",
  "non-plain object where an object is expected",
  "keys that differ only in case",
  "object without a prototype",
]

const shared = {
  driver,
  histories: {
    arbitrary: historyArb,
    constructed: constructed.map((item) => ({
      build: item.build,
      enters: [...item.enters],
      name: item.name,
    })),
    fixedSeeds: [20_261_203],
    runs: 60,
    states,
  },
  model,
  reached: (_plan: Plan, _trace: readonly Observation[], expected: Expected) =>
    expected.states,
  resolve,
} satisfies Partial<OraclePropertyOptions<History, Expected, Plan>>

const lawLimits =
  "Field maps are generated with unique lower-cased columns and API names at each level. Values that are kept are compared by their data, not by their identity."

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: corruptResult(
        "keys",
        "keys",
        () => 1,
        (entry) => [...entry.path, "leaked"]
      ),
      history: { constructed: "case-variant keys" },
      law: "keys",
      name: "a record gains a key",
    },
  ],
  check: (_plan, observations, expected) =>
    checkEntries("keys", expected, observations),
  id: "transform-records keys",
  law: {
    authority:
      "packages/response-transformer/src/transform-records.ts: the `fields` doc of TransformRecordsInput and the unknown-fields comment in transformObjectRecord. Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: a node named `__proto__` is an own key of the result.",
    limits: lawLimits,
    statement:
      "For every record, schema and valid field map, each object transformRecords builds has exactly one own key per schema property that has a node, named by the node's API name, in schema order, and no other key.",
  },
  owns: ["src/transform-records.ts#transformRecords"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: corruptResult("lookup", "equals", () => "WRONG"),
      history: { constructed: "case-variant keys" },
      law: "lookup",
      name: "a case-variant value is read wrongly",
    },
    {
      corrupt: corruptResult("lookup", "equals", () => "decoy"),
      history: { constructed: "exact key and other-case decoy" },
      law: "lookup",
      name: "the decoy is read instead of the exact key",
    },
    {
      corrupt: (trace) =>
        trace.map((item) =>
          item.checkpoint === "rejected"
            ? { ...item, value: "Error: another error" }
            : item
        ),
      history: { constructed: "keys that differ only in case" },
      law: "lookup",
      name: "the rejection names something else",
    },
  ],
  check: (_plan, observations, expected) =>
    checkEntries("lookup", expected, observations),
  id: "transform-records lookup",
  law: {
    authority:
      "packages/response-transformer/src/transform-records.ts: the readColumn doc (exact key first, then a case-insensitive match); packages/response-transformer/src/cte-normalizer.ts: the Malformed adapter response errors. Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: the exact key wins, even when its value is null or undefined, and keys that differ only in case, with no exact one, throw.",
    limits: lawLimits,
    statement:
      "For every schema property with a node, the value read is the one under the record's exact key if it has one, otherwise the one under the key that differs only in case, and a primitive value read this way is returned unchanged. When no key matches exactly and several differ from the column only in case, the call throws an Error that names the column and the keys.",
  },
  owns: ["src/transform-records.ts#transformRecords"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: corruptResult("scalars", "equals", () => "WRONG"),
      history: { constructed: "case-variant keys" },
      law: "scalars",
      name: "a null scalar is not normalized",
    },
    {
      corrupt: corruptResult("scalars", "equals", () => "decoy"),
      history: { constructed: "exact key and other-case decoy" },
      law: "scalars",
      name: "a null exact key yields the decoy",
    },
  ],
  check: (_plan, observations, expected) =>
    checkEntries("scalars", expected, observations),
  id: "transform-records scalars",
  law: {
    authority:
      "packages/response-transformer/src/transform-records.ts: the transformValue doc, scalar values are copied through and null or undefined becomes null.",
    limits: lawLimits,
    statement:
      "For every scalar schema property, a missing, null or undefined value is null, and any other value, including 0, false, an empty string, an object or an array, is returned unchanged.",
  },
  owns: ["src/transform-records.ts#transformRecords"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: corruptResult("structure", "equals", () => "WRONG"),
      history: { constructed: "shape mismatches and nulls" },
      law: "structure",
      name: "a preserved value is replaced",
    },
    {
      corrupt: corruptResult("structure", "array", () => "WRONG"),
      history: { constructed: "nested objects and arrays" },
      law: "structure",
      name: "an array of objects is not an array",
    },
    {
      corrupt: corruptResult("structure", "equals", () => ({ a: null })),
      history: { constructed: "non-plain objects" },
      law: "structure",
      name: "a kept object is rebuilt",
    },
  ],
  check: (_plan, observations, expected) =>
    checkEntries("structure", expected, observations),
  id: "transform-records structure",
  law: {
    authority:
      "packages/response-transformer/src/transform-records.ts: the transformValue doc and its comments, object values recurse via schema.properties, array values via schema.items, and a value of the wrong shape is preserved as-is. Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: the rule for a value that is not an object applies to anything that is not a plain object.",
    limits: lawLimits,
    statement:
      "For every object or array schema property, a missing, null or undefined value is null, a value of the schema's shape is transformed with the property's children (an array element by element, an array of arrays level by level), and a value of another shape, including an object that is not a plain one (a Date, a Map, a class instance), is returned unchanged.",
  },
  owns: ["src/transform-records.ts#transformRecords"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) =>
        trace.map((item) =>
          item.checkpoint === "fresh" ? { ...item, value: false } : item
        ),
      history: { constructed: "case-variant keys" },
      law: "purity",
      name: "the result is the input array",
    },
    {
      corrupt: (trace) =>
        trace.map((item) =>
          item.checkpoint === "inputAfter"
            ? { ...item, value: [{ changed: true }] }
            : item
        ),
      history: { constructed: "case-variant keys" },
      law: "purity",
      name: "the call changes its input",
    },
    {
      corrupt: (trace) =>
        trace.map((item) =>
          item.checkpoint === "single" ? { ...item, value: [] } : item
        ),
      history: { constructed: "case-variant keys" },
      law: "purity",
      name: "a record alone differs from the batch",
    },
  ],
  check: (_plan, observations, expected) => checkPurity(expected, observations),
  id: "transform-records purity",
  law: {
    authority:
      "packages/response-transformer/src/transform-records.ts: the transformRecords doc, `@returns A new array of transformed records keyed by API names`.",
    limits: lawLimits,
    statement:
      "For every valid input, transformRecords returns without throwing, leaves its input unchanged, returns a new array with one record per input record in order, and gives each record the same result alone as inside a batch.",
  },
  owns: ["src/transform-records.ts#transformRecords"],
})
