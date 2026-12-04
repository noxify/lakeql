/**
 * This oracle owns the promise that a `Where` filter keeps its meaning on the
 * way to SQL: `generateQuery` compiles it into a `WHERE` that accepts the rows
 * the filter accepts, binds every value, and `normalizeUserQuery` and
 * `normalizeFilter` reshape it without changing it. It is checked on the
 * compiled statement, with its parameters, and on the normalized filter. It
 * owns `src/index.ts#createWhereBuilder`, which `generateQuery` runs once for
 * both CTEs, and `#normalizeUserQuery` and `#normalizeFilter`.
 *
 * ```ts
 * generateQuery({ userQuery: { total: { gte: "1", lte: "5" } }, … })
 *   // → WHERE "total_col" >= $1 AND "total_col" <= $2: every operator holds
 * generateQuery({ userQuery: { name: { like: "50%" } }, … })
 *   // → WHERE "name" LIKE $1 ESCAPE '\' with $1 = '%50\%%': a % in the value is literal
 * generateQuery({ userQuery: { name: { eq: null } }, … })
 *   // → WHERE "name" IS NULL
 * generateQuery({ userQuery: { or: [{ a: …, b: … }] }, … })
 *   // → WHERE a OR b: the same as or: [{ a: … }, { b: … }]
 * generateQuery({ userQuery: { total: { typo: "1" } }, … })
 *   // → throws Error: Unknown filter operator "typo"
 * normalizeFilter(normalizeUserQuery({ AND: [{ a: …, b: … }] }))
 *   // → { and: [{ and: [{ a: … }, { b: … }] }] }: lower case keys, one field per entry
 * ```
 *
 * The compiled statement is only text, so the driver reads it back. It parses
 * the `WHERE` of the `total_count` and the `records` CTE into a predicate
 * and evaluates both on the same generated rows, with SQL's three-valued
 * logic: a comparison with a bound null is unknown and rejects the row, so
 * `"a" = NULL` does not mean `IS NULL`. A reader who trusts the SQL text
 * alone would miss that, and would miss that a field's second operator is
 * not in the text at all.
 *
 * A group key combines everything directly below it, so the number of
 * entries it spreads its keys over cannot matter: `or: [{ a, b }]` is `a` OR
 * `b`, and an AND inside an OR has to be written as an `and` group. A reader
 * who knows GraphQL filter inputs expects `a` AND `b` there.
 *
 * Three parts decide the result. The field map renames API names to quoted
 * columns. The normalizers split a multi-key object into one entry per field,
 * and lower-case the group keys. The condition builder turns each entry into
 * one comparison, groups into AND and OR, and drops an entry that carries no
 * condition.
 *
 * - meaning: for every filter, with each group key in any case, any number of
 *   operators per field, and every row, the `WHERE` of both CTEs accepts the
 *   row exactly when the filter does. The operators of a field all hold,
 *   also inside an `or`. An object without a group, such as the root, holds
 *   when all its keys do. A group key `and` or `or` combines everything
 *   directly below it. A field with no operator is no condition, an
 *   empty `and` accepts every row and an empty `or` none. `like` and `notLike`
 *   mean "contains the value as written", so `%`, `_` and `\` in the value
 *   are literal, and so is `[` on a dialect that declares it as pattern
 *   syntax (T-SQL), while Trino rejects an escape before it. `eq` with null means `IS NULL` and `neq` with null
 *   means `IS NOT NULL`. An operator that is not known is rejected with an
 *   `Error` that names it. Authority: `filtering.mdx` ("Field Operators",
 *   "Combining Conditions"). Decision by Marcus Reinhardt (GitHub noxify),
 *   2026-12-03: all operators of a field hold; group keys are case
 *   insensitive; a group key combines everything directly below it;
 *   `like` escapes its wildcards; null comparisons are `IS NULL`; an
 *   unknown operator throws.
 * - binding: for every filter, no value appears in the statement text, every
 *   parameter is one of the values, and the statement binds two parameters
 *   per operand (one per CTE), none for a null. Authority: `filtering.mdx`
 *   "Bind Parameters".
 * - normal form: for every filter, `normalizeFilter(normalizeUserQuery(w))`
 *   has one `and` or `or` key at the root, lower-case group keys everywhere,
 *   and each field alone in its entry. Authority: `normalizeFilter` JSDoc;
 *   `filtering.mdx` "Combining Conditions". The group keys decision is
 *   Marcus Reinhardt's (GitHub noxify), 2026-12-03.
 * - equivalent forms: for every filter and row, the filter, the form with
 *   every key of every group in an entry of its own, and the normalized
 *   filter accept the same rows. Authority: `filtering.mdx`, "Equivalent at
 *   runtime". Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03:
 *   `or: [{ a, b }]` is `or: [{ a }, { b }]`.
 * - purity: for every filter, `generateQuery`, `normalizeUserQuery` and
 *   `normalizeFilter` return without throwing and leave the filter
 *   unchanged. Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03:
 *   `generateQuery` normalizes the filter once and shares the result between
 *   both CTEs.
 *
 * The grammar builds filters from field entries and group entries, with the
 * group key in lower, upper or mixed case, nested three deep, and rows from
 * a small alphabet of marked values with wildcard characters in it. Every
 * value starts with `~`, a character that no generated SQL contains, so the
 * binding law can look for it.
 *
 * Limits. Two group keys that differ only in case do not share one object. `in` and `notIn` lists are not empty. Rows have no null cells.
 * The ordering operators compare by JavaScript string order, not by the
 * engine's collation. Both engines are test doubles: the statement is the
 * Postgres-style one, and the engines differ only in how they read a LIKE
 * pattern. Sorting,
 * paging and the selected columns belong to another oracle.
 */
import { differs, oracleProperty, pass } from "@tanstack/oracles"
import type {
  Observation,
  OraclePropertyOptions,
  Verdict,
} from "@tanstack/oracles"
import * as fc from "fast-check"

import {
  generateQuery,
  getFieldQuery,
  normalizeFilter,
  normalizeUserQuery,
} from "../src"
import type { Where } from "../src"
import { initDb } from "../src/db"
import { testTrinoDialect } from "./test-dialect"
import { testTsqlDialect } from "./test-tsql-dialect"

type FieldName = "alpha" | "beta" | "gamma"
type OpName =
  | "eq"
  | "neq"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "in"
  | "notIn"
  | "like"
  | "notLike"
  | "isNull"
  | "notNull"
  | "ltNull"
  | "unknown"
interface Op {
  op: OpName
  v: string[]
}
interface FieldEntry {
  t: "field"
  f: FieldName
  ops: Op[]
}
interface GroupEntry {
  t: "group"
  k: "and" | "or"
  c: "lower" | "upper" | "mixed"
  items: Entry[][]
}
type Entry = FieldEntry | GroupEntry
interface Row {
  alpha: string
  beta: string
  gamma: string
}
type Engine = "trino" | "tsql"
interface History {
  where: Entry[]
  rows: Row[]
  dialect: Engine
}
interface Plan {
  where: Entry[]
  rows: Row[]
  dialect: Engine
}
interface Expected {
  accepted: boolean[]
  /** The parameter of a direct `getFieldQuery` call without a dialect. */
  directLike: string | null
  operands: number
  rejected: string | null
  rootKey: "and" | "or"
  states: string[]
}

const VALUES = [
  "~a",
  "~b",
  "~ab",
  "~a%",
  "~a_",
  "~%",
  "~_",
  "~\\",
  "~",
  "~[a]",
  "~[",
] as const
const FIELD_NAMES: FieldName[] = ["alpha", "beta", "gamma"]
const COLUMNS: Record<FieldName, string> = {
  alpha: "alpha_col",
  beta: "beta",
  gamma: 'ga"mma',
}
const FIELDS = FIELD_NAMES.map((name) => ({
  column: COLUMNS[name],
  name,
  type: "String" as const,
}))

// ---------------------------------------------------------------------------
// Grammar
// ---------------------------------------------------------------------------

const valueArb = fc.constantFrom(...VALUES)
const opArb: fc.Arbitrary<Op> = fc.record({
  op: fc.constantFrom(
    "eq" as const,
    "neq" as const,
    "lt" as const,
    "lte" as const,
    "gt" as const,
    "gte" as const,
    "in" as const,
    "notIn" as const,
    "like" as const,
    "notLike" as const,
    "isNull" as const,
    "notNull" as const,
    "ltNull" as const,
    "unknown" as const
  ),
  v: fc.array(valueArb, { maxLength: 3 }),
})
const fieldEntryArb: fc.Arbitrary<FieldEntry> = fc.record({
  f: fc.constantFrom(...FIELD_NAMES),
  ops: fc.array(opArb, { maxLength: 3 }),
  t: fc.constant("field" as const),
})
const { entry: entryArb } = fc.letrec<{ entry: Entry; group: GroupEntry }>(
  (tie) => ({
    entry: fc.oneof(
      { depthIdentifier: "entry", maxDepth: 3 },
      fieldEntryArb,
      tie("group")
    ),
    group: fc.record({
      c: fc.constantFrom("lower" as const, "upper" as const, "mixed" as const),
      items: fc.array(fc.array(tie("entry"), { maxLength: 3 }), {
        maxLength: 3,
      }),
      k: fc.constantFrom("and" as const, "or" as const),
      t: fc.constant("group" as const),
    }),
  })
)
const rowArb: fc.Arbitrary<Row> = fc.record({
  alpha: valueArb,
  beta: valueArb,
  gamma: valueArb,
})
const historyArb: fc.Arbitrary<History> = fc.record({
  dialect: fc.constantFrom("trino" as const, "tsql" as const),
  rows: fc.array(rowArb, { maxLength: 5 }),
  where: fc.array(entryArb, { maxLength: 3 }),
})

/** The key an operator is written under in a field's options. */
function emittedKey(op: OpName): string {
  if (op === "isNull") {
    return "eq"
  }
  if (op === "notNull") {
    return "neq"
  }
  if (op === "ltNull") {
    return "lt"
  }
  return op === "unknown" ? "typo" : op
}

/**
 * Makes a legal filter: one entry per field and per group kind in an object,
 * and one operator per written key.
 */
function resolveNode(entries: readonly Entry[]): Entry[] {
  const fields = new Set<string>()
  const groups = new Set<string>()
  const out: Entry[] = []
  for (const entry of entries) {
    if (entry.t === "field") {
      if (fields.has(entry.f)) {
        continue
      }
      fields.add(entry.f)
      const keys = new Set<string>()
      const ops = entry.ops
        .filter((op) => {
          const key = emittedKey(op.op)
          if (keys.has(key)) {
            return false
          }
          keys.add(key)
          return true
        })
        // Only a list operator can have no value.
        .map((op) =>
          op.v.length === 0 && op.op !== "in" && op.op !== "notIn"
            ? { ...op, v: ["~"] }
            : op
        )
      out.push({ ...entry, ops })
    } else {
      if (groups.has(entry.k)) {
        continue
      }
      groups.add(entry.k)
      out.push({
        ...entry,
        items: entry.items.map((item) => resolveNode(item)),
      })
    }
  }
  return out
}

function resolve(history: History): Plan {
  return {
    dialect: history.dialect,
    rows: history.rows,
    where: resolveNode(history.where),
  }
}

// ---------------------------------------------------------------------------
// The filter as the caller writes it
// ---------------------------------------------------------------------------

function groupKey(entry: GroupEntry): string {
  if (entry.c === "lower") {
    return entry.k
  }
  if (entry.c === "upper") {
    return entry.k.toUpperCase()
  }
  return entry.k === "and" ? "And" : "Or"
}

function opValue(op: Op): unknown {
  if (op.op === "isNull" || op.op === "notNull" || op.op === "ltNull") {
    return null
  }
  return op.op === "in" || op.op === "notIn" ? [...op.v] : op.v[0]
}

function buildNode(entries: readonly Entry[]): Record<string, unknown> {
  const node: Record<string, unknown> = {}
  for (const entry of entries) {
    if (entry.t === "field") {
      const options: Record<string, unknown> = {}
      for (const op of entry.ops) {
        options[emittedKey(op.op)] = opValue(op)
      }
      node[entry.f] = options
    } else {
      node[groupKey(entry)] = entry.items.map((item) => buildNode(item))
    }
  }
  return node
}

// ---------------------------------------------------------------------------
// The model: what a filter accepts
// ---------------------------------------------------------------------------

function holds(op: Op, cell: string): boolean {
  const [value = ""] = op.v
  switch (op.op) {
    case "eq": {
      return cell === value
    }
    case "neq": {
      return cell !== value
    }
    case "lt": {
      return cell < value
    }
    case "lte": {
      return cell <= value
    }
    case "gt": {
      return cell > value
    }
    case "gte": {
      return cell >= value
    }
    case "in": {
      return op.v.includes(cell)
    }
    case "notIn": {
      return !op.v.includes(cell)
    }
    case "like": {
      return cell.includes(value)
    }
    case "notLike": {
      return !cell.includes(value)
    }
    case "isNull": {
      return false
    }
    default: {
      return true
    }
  }
}

/** The condition of one entry: undefined when it carries none. */
function evalEntry(entry: Entry, row: Row): boolean | undefined {
  if (entry.t === "field") {
    // A null with an operator other than eq and neq is no condition.
    const counted = entry.ops.filter((op) => op.op !== "ltNull")
    return counted.length === 0
      ? undefined
      : counted.every((op) => holds(op, row[entry.f]))
  }
  // A group combines everything directly below it, whether the keys sit in
  // one object or in separate ones: `or: [{ a, b }]` is `or: [{ a }, { b }]`.
  const members = entry.items
    .flat()
    .map((member) => evalEntry(member, row))
    .filter((value): value is boolean => value !== undefined)
  return entry.k === "and" ? members.every(Boolean) : members.some(Boolean)
}

/** The condition of an object: its keys hold together. */
function evalNode(entries: readonly Entry[], row: Row): boolean | undefined {
  const conditions = entries
    .map((entry) => evalEntry(entry, row))
    .filter((value): value is boolean => value !== undefined)
  return conditions.length === 0 ? undefined : conditions.every(Boolean)
}

/** The first like operator of a filter, if it has one. */
function findLike(entries: readonly Entry[]): Op | undefined {
  for (const entry of entries) {
    const found =
      entry.t === "field"
        ? entry.ops.find((candidate) => candidate.op === "like")
        : entry.items.map((item) => findLike(item)).find(Boolean)
    if (found !== undefined) {
      return found
    }
  }
  return undefined
}

function hasUnknownOperator(entries: readonly Entry[]): boolean {
  return entries.some((entry) =>
    entry.t === "field"
      ? entry.ops.some((op) => op.op === "unknown")
      : entry.items.some((item) => hasUnknownOperator(item))
  )
}

function countOperands(entries: readonly Entry[]): number {
  let total = 0
  for (const entry of entries) {
    if (entry.t === "field") {
      for (const op of entry.ops) {
        if (op.op === "in" || op.op === "notIn") {
          total += op.v.length
        } else if (
          op.op !== "isNull" &&
          op.op !== "notNull" &&
          op.op !== "ltNull"
        ) {
          total += 1
        }
      }
    } else {
      for (const item of entry.items) {
        total += countOperands(item)
      }
    }
  }
  return total
}

function collectFieldStates(entry: FieldEntry, states: Set<string>): void {
  if (entry.f === "gamma") {
    states.add("quoted column")
  }
  if (entry.ops.length === 0) {
    states.add("empty field options")
  }
  if (entry.ops.length >= 2) {
    states.add("multiple operators on one field")
  }
  for (const operator of entry.ops) {
    if (operator.op === "isNull" || operator.op === "notNull") {
      states.add("null comparison")
    }
    if (operator.op === "ltNull") {
      states.add("null with a comparison operator")
    }
    if (operator.op === "unknown") {
      states.add("unknown operator")
    }
    if (operator.op === "in" || operator.op === "notIn") {
      states.add(operator.v.length === 0 ? "empty in list" : "in list")
    }
    if (
      (operator.op === "like" || operator.op === "notLike") &&
      /[%_\\]/u.test(operator.v[0] ?? "")
    ) {
      states.add("like value with wildcard characters")
    }
    if (
      (operator.op === "like" || operator.op === "notLike") &&
      (operator.v[0] ?? "").includes("[")
    ) {
      states.add("like value with a bracket")
    }
  }
}

function collectStates(
  entries: readonly Entry[],
  states: Set<string>,
  depth: number,
  inItem: boolean
): void {
  if (
    inItem &&
    entries.some((entry) => entry.t === "field") &&
    entries.some((entry) => entry.t === "group")
  ) {
    states.add("and item with a field and a group")
  }
  for (const entry of entries) {
    if (entry.t === "field") {
      collectFieldStates(entry, states)
      continue
    }
    if (entry.c !== "lower") {
      states.add(`${entry.c} case group key`)
    }
    if (entry.items.length === 0) {
      states.add("empty group")
    }
    if (entry.k === "or" && entry.items.some((item) => item.length >= 2)) {
      states.add("several keys in an or entry")
    }
    if (depth >= 1) {
      states.add("nested groups")
    }
    for (const item of entry.items) {
      collectStates(item, states, depth + 1, entry.k === "and")
    }
  }
}

function model(plan: Plan): Expected {
  const states = new Set<string>()
  collectStates(plan.where, states, 0, false)
  if (plan.where.length === 0) {
    states.add("no filter")
  }
  if (plan.where.length >= 2) {
    states.add("root with several keys")
  }
  const [only] = plan.where
  const like = findLike(plan.where)
  return {
    accepted: plan.rows.map((row) => evalNode(plan.where, row) ?? true),
    // Without a dialect, % _ and \ are the characters LIKE reads as syntax.
    directLike:
      like === undefined
        ? null
        : `%${(like.v[0] ?? "").replaceAll(/[%_\\]/gu, "\\$&")}%`,
    operands: countOperands(plan.where),
    rejected: hasUnknownOperator(plan.where)
      ? 'Error: Unknown filter operator "typo"'
      : null,
    // A root that is a single group stays that group; anything else is
    // wrapped in an and.
    rootKey: plan.where.length === 1 && only?.t === "group" ? only.k : "and",
    states: [...states],
  }
}

// ---------------------------------------------------------------------------
// The driver: reads the compiled statement back
// ---------------------------------------------------------------------------

type Tri = boolean | null
type Cells = Readonly<Record<string, string>>
type Pred = (cells: Cells) => Tri

interface Token {
  kind: "id" | "param" | "str" | "num" | "op" | "punct" | "word"
  text: string
}

function tokenize(text: string): Token[] {
  const pattern =
    /\s*(?:(?<id>"(?:[^"]|"")*")|(?<param>\$\d+)|(?<str>'(?:[^']|'')*')|(?<num>\d+)|(?<op><=|>=|!=|<>|=|<|>)|(?<punct>[(),])|(?<word>[A-Za-z_]+))/uy
  const tokens: Token[] = []
  let at = 0
  while (at < text.length) {
    pattern.lastIndex = at
    const match = pattern.exec(text)
    if (match === null) {
      if (text.slice(at).trim() === "") {
        break
      }
      throw new Error(
        `cannot read the statement at: ${text.slice(at, at + 30)}`
      )
    }
    at = pattern.lastIndex
    const { id, param, str, num, op, punct, word } = match.groups ?? {}
    if (id !== undefined) {
      tokens.push({ kind: "id", text: id.slice(1, -1).replaceAll('""', '"') })
    } else if (param !== undefined) {
      tokens.push({ kind: "param", text: param.slice(1) })
    } else if (str !== undefined) {
      tokens.push({ kind: "str", text: str.slice(1, -1).replaceAll("''", "'") })
    } else if (num !== undefined) {
      tokens.push({ kind: "num", text: num })
    } else if (op !== undefined) {
      tokens.push({ kind: "op", text: op })
    } else if (punct !== undefined) {
      tokens.push({ kind: "punct", text: punct })
    } else if (word !== undefined) {
      tokens.push({ kind: "word", text: word.toLowerCase() })
    }
  }
  return tokens
}

function triAnd(values: readonly Tri[]): Tri {
  if (values.includes(false)) {
    return false
  }
  return values.includes(null) ? null : true
}
function triOr(values: readonly Tri[]): Tri {
  if (values.includes(true)) {
    return true
  }
  return values.includes(null) ? null : false
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, "\\$&")
}

/**
 * Reads a LIKE pattern the way the engine does. Trino accepts the escape
 * character only before `%`, `_` or itself, and reads `[` as a letter. T-SQL
 * reads an unescaped `[...]` as a character class.
 */
function likeToRegExp(
  pattern: string,
  escape: string | undefined,
  engine: Engine
): RegExp {
  let source = ""
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern.charAt(index)
    if (escape !== undefined && char === escape) {
      index += 1
      if (index >= pattern.length) {
        throw new Error("a LIKE pattern ends with its escape character")
      }
      const escaped = pattern.charAt(index)
      if (engine === "trino" && !["%", "_", escape].includes(escaped)) {
        throw new Error(
          "Escape character must be followed by '%', '_' or the escape character"
        )
      }
      source += escapeRegExp(escaped)
    } else if (char === "%") {
      source += ".*"
    } else if (char === "_") {
      source += "."
    } else if (
      engine === "tsql" &&
      char === "[" &&
      pattern.includes("]", index)
    ) {
      const end = pattern.indexOf("]", index)
      source += `[${escapeRegExp(pattern.slice(index + 1, end))}]`
      index = end
    } else {
      source += escapeRegExp(char)
    }
  }
  return new RegExp(`^${source}$`, "su")
}
function compare(symbol: string, left: string, right: string): boolean {
  switch (symbol) {
    case "=": {
      return left === right
    }
    case "!=":
    case "<>": {
      return left !== right
    }
    case "<": {
      return left < right
    }
    case "<=": {
      return left <= right
    }
    case ">": {
      return left > right
    }
    default: {
      return left >= right
    }
  }
}

/** Reads a `WHERE` clause of the compiled statement into a predicate. */
function parseWhere(
  text: string,
  params: readonly unknown[],
  columns: ReadonlyMap<string, string>,
  engine: Engine
): Pred {
  const tokens = tokenize(text)
  let at = 0
  const peek = () => tokens[at]
  const isWord = (word: string) =>
    peek()?.kind === "word" && peek()?.text === word
  const take = (kind: Token["kind"], expected?: string): Token => {
    const token = tokens[at]
    if (
      token?.kind !== kind ||
      (expected !== undefined && token.text !== expected)
    ) {
      throw new Error(
        `expected ${expected ?? kind} but found ${token?.text ?? "the end"}`
      )
    }
    at += 1
    return token
  }
  const param = (): unknown => {
    const index = Number(take("param").text)
    if (index < 1 || index > params.length) {
      throw new Error(`placeholder $${index} has no parameter`)
    }
    return params[index - 1]
  }
  const column = (token: Token): ((cells: Cells) => string) => {
    const name = columns.get(token.text)
    if (name === undefined) {
      throw new Error(`unknown column ${token.text}`)
    }
    return (cells) => cells[name] ?? ""
  }
  const condition = (): Pred => {
    const first = tokens[at]
    if (first?.kind === "num") {
      at += 1
      const symbol = take("op").text
      const right = take("num").text
      const result = compare(symbol, first.text, right)
      return () => result
    }
    const read = column(take("id"))
    const negated = isWord("not")
    if (negated) {
      at += 1
    }
    if (isWord("in")) {
      at += 1
      take("punct", "(")
      const values = [param()]
      while (peek()?.text === ",") {
        at += 1
        values.push(param())
      }
      take("punct", ")")
      return (cells) => {
        if (values.includes(null)) {
          return null
        }
        return values.includes(read(cells)) !== negated
      }
    }
    if (isWord("like")) {
      at += 1
      const pattern = param()
      let escape: string | undefined
      if (isWord("escape")) {
        at += 1
        escape = take("str").text
      }
      return (cells) =>
        typeof pattern === "string"
          ? likeToRegExp(pattern, escape, engine).test(read(cells))
          : null
    }
    if (isWord("is")) {
      at += 1
      const not = isWord("not")
      if (not) {
        at += 1
      }
      if (!isWord("null")) {
        throw new Error("only IS NULL and IS NOT NULL are read")
      }
      at += 1
      return () => not
    }
    const symbol = take("op").text
    const value = param()
    return (cells) =>
      typeof value === "string" ? compare(symbol, read(cells), value) : null
  }
  const primary = (): Pred => {
    if (peek()?.text === "(" && peek()?.kind === "punct") {
      at += 1
      const inner = disjunction()
      take("punct", ")")
      return inner
    }
    return condition()
  }
  const negation = (): Pred => {
    if (isWord("not")) {
      at += 1
      const inner = negation()
      return (cells) => {
        const value = inner(cells)
        return value === null ? null : !value
      }
    }
    return primary()
  }
  const conjunction = (): Pred => {
    const parts = [negation()]
    while (isWord("and")) {
      at += 1
      parts.push(negation())
    }
    return parts.length === 1
      ? (parts[0] as Pred)
      : (cells) => triAnd(parts.map((part) => part(cells)))
  }
  const disjunction = (): Pred => {
    const parts = [conjunction()]
    while (isWord("or")) {
      at += 1
      parts.push(conjunction())
    }
    return parts.length === 1
      ? (parts[0] as Pred)
      : (cells) => triOr(parts.map((part) => part(cells)))
  }
  const predicate = disjunction()
  if (at !== tokens.length) {
    throw new Error(`cannot read the statement at: ${tokens[at]?.text}`)
  }
  return predicate
}

/** The text after ` where ` in a part of the statement, or null. */
function clauseOf(part: string): string | null {
  const at = part.indexOf(" where ")
  return at === -1 ? null : part.slice(at + " where ".length)
}

/** The `WHERE` text of the `total_count` and `records` CTEs, or null. */
function whereClauses(sql: string): [string | null, string | null] {
  const split = sql.indexOf('), "records" as (')
  const total = sql.slice(0, split)
  const records = sql.slice(split, sql.search(/ fetch first /iu))
  return [clauseOf(total), clauseOf(records)]
}

/** The same filter with every key of every group in an entry of its own. */
function splitEntry(entry: Entry): Entry {
  return entry.t === "field"
    ? entry
    : {
        ...entry,
        items: entry.items.flatMap((item) =>
          item.map((member) => [splitEntry(member)])
        ),
      }
}

interface Accepted {
  sql: string
  params: unknown[]
  total: boolean[]
  records: boolean[]
}

/** Compiles a filter. */
function compileFilter(filter: Where, engine: Engine) {
  return generateQuery<Record<string, unknown>>({
    catalog: "c",
    dialect: engine === "tsql" ? testTsqlDialect : testTrinoDialect,
    fields: FIELDS,
    schema: "s",
    selectFields: ["alpha"],
    sorting: [],
    table: "t",
    userQuery: filter,
  })
}

/** Compiles a filter, and reads the `WHERE` of both CTEs back on the rows. */
function compileAccepted(
  filter: Where,
  rows: readonly Row[],
  engine: Engine
): Accepted {
  return readAccepted(compileFilter(filter, engine), rows, engine)
}

function readAccepted(
  compiled: { sql: string; parameters: readonly unknown[] },
  rows: readonly Row[],
  engine: Engine
): Accepted {
  const columns = new Map(FIELD_NAMES.map((name) => [COLUMNS[name], name]))
  const [total, records] = whereClauses(compiled.sql)
  const accepted = (clause: string | null) => {
    if (clause === null) {
      return rows.map(() => true)
    }
    const predicate = parseWhere(clause, compiled.parameters, columns, engine)
    return rows.map((row) => predicate({ ...row }) === true)
  }
  return {
    params: [...compiled.parameters],
    records: accepted(records),
    sql: compiled.sql,
    total: accepted(total),
  }
}

function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void
): void {
  const filter = buildNode(plan.where)
  observe("inputBefore", structuredClone(filter))
  // A filter with an operator that is not known is rejected, by an Error.
  let accepted: Accepted | undefined
  let compiled: ReturnType<typeof compileFilter> | undefined
  try {
    compiled = compileFilter(filter as Where, plan.dialect)
    observe("rejected", null)
  } catch (error) {
    observe("rejected", String(error))
  }
  if (compiled !== undefined) {
    try {
      accepted = readAccepted(compiled, plan.rows, plan.dialect)
    } catch (error) {
      observe("threw", `the statement cannot be read: ${String(error)}`)
      return
    }
  }
  if (accepted !== undefined) {
    observe("sql", accepted.sql)
    observe("params", accepted.params)
    observe("acceptedTotal", accepted.total)
    observe("acceptedRecords", accepted.records)
    try {
      const split = compileAccepted(
        buildNode(plan.where.map((entry) => splitEntry(entry))) as Where,
        plan.rows,
        plan.dialect
      )
      observe("acceptedSplit", split.total)
    } catch (error) {
      observe("threw", `split form: ${String(error)}`)
      return
    }
  }
  const like = findLike(plan.where)
  if (like !== undefined && accepted !== undefined) {
    try {
      const direct = initDb<{ t: Record<string, unknown> }>(testTrinoDialect)
        .selectFrom("t")
        .selectAll()
        .where((eb) =>
          getFieldQuery({
            eb: eb as never,
            fieldName: "x",
            operator: "like",
            value: like.v[0],
          })
        )
        .compile()
      observe("directLike", direct.parameters[0])
    } catch (error) {
      observe("threw", `direct call: ${String(error)}`)
      return
    }
  }
  try {
    observe(
      "normalized",
      structuredClone(normalizeFilter(normalizeUserQuery(filter as Where)))
    )
  } catch (error) {
    observe("threw", `normalize: ${String(error)}`)
    return
  }
  observe("threw", null)
  observe("inputAfter", filter)
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

function observed(
  observations: readonly Observation[],
  checkpoint: string
): unknown {
  return observations.find((entry) => entry.checkpoint === checkpoint)?.value
}

function threwVerdict(
  law: string,
  observations: readonly Observation[]
): Verdict | undefined {
  return differs(
    "threw",
    law,
    observed(observations, "threw") ?? null,
    null,
    "production threw, or its statement could not be read"
  )
}

const KNOWN_OPERATORS = new Set([
  "eq",
  "neq",
  "lt",
  "lte",
  "gt",
  "gte",
  "in",
  "notIn",
  "like",
  "notLike",
])

/** The condition of one key of a raw filter object. */
function evalRawEntry(
  key: string,
  value: unknown,
  row: Row
): boolean | undefined {
  const lower = key.toLowerCase()
  if (lower === "and" || lower === "or") {
    const members = (Array.isArray(value) ? value : [])
      .flatMap((item: unknown) =>
        typeof item === "object" && item !== null ? Object.entries(item) : []
      )
      .map(([name, member]) => evalRawEntry(name, member, row))
      .filter((member): member is boolean => member !== undefined)
    return lower === "and" ? members.every(Boolean) : members.some(Boolean)
  }
  if (typeof value !== "object" || value === null) {
    return undefined
  }
  const ops: boolean[] = []
  for (const [name, operand] of Object.entries(value)) {
    const cell = row[key as FieldName]
    if (operand === null) {
      if (name === "eq") {
        ops.push(false)
      } else if (name === "neq") {
        ops.push(true)
      }
    } else if (operand !== undefined && KNOWN_OPERATORS.has(name)) {
      ops.push(
        holds(
          {
            op: name as OpName,
            v: Array.isArray(operand)
              ? (operand as string[])
              : [String(operand)],
          },
          cell
        )
      )
    }
  }
  return ops.length === 0 ? undefined : ops.every(Boolean)
}

/** The same filter, read straight from the normalized object. */
function evalRaw(node: unknown, row: Row): boolean | undefined {
  if (typeof node !== "object" || node === null) {
    return undefined
  }
  const conditions = Object.entries(node)
    .map(([key, value]) => evalRawEntry(key, value, row))
    .filter((value): value is boolean => value !== undefined)
  return conditions.length === 0 ? undefined : conditions.every(Boolean)
}

function shapeProblem(
  node: unknown,
  path: string,
  root: boolean
): string | null {
  if (typeof node !== "object" || node === null || Array.isArray(node)) {
    return `${path} is not an object`
  }
  const entries = Object.entries(node)
  const logical = entries.filter(([key]) =>
    ["and", "or"].includes(key.toLowerCase())
  )
  if (root && (entries.length !== 1 || logical.length !== 1)) {
    return `${path} does not have exactly one and or or key`
  }
  if (!root && entries.length > 1 && logical.length !== entries.length) {
    return `${path} holds a field next to other keys`
  }
  for (const [key, value] of entries) {
    if (["and", "or"].includes(key.toLowerCase())) {
      if (key !== key.toLowerCase()) {
        return `${path}.${key} is not lower case`
      }
      if (!Array.isArray(value)) {
        return `${path}.${key} is not an array`
      }
      for (const [index, item] of value.entries()) {
        const problem = shapeProblem(item, `${path}.${key}[${index}]`, false)
        if (problem !== null) {
          return problem
        }
      }
    }
  }
  return null
}

/** A filter that is rejected is judged by the meaning law alone. */
function isRejected(expected: Expected): boolean {
  return expected.rejected !== null
}

function checkMeaning(
  _plan: Plan,
  observations: readonly Observation[],
  expected: Expected
): Verdict {
  return (
    differs(
      "rejected",
      "meaning",
      observed(observations, "rejected") ?? null,
      expected.rejected,
      "an operator that is not known is not rejected with an Error naming it"
    ) ??
    (isRejected(expected)
      ? pass
      : (threwVerdict("meaning", observations) ??
        differs(
          "acceptedTotal",
          "meaning",
          observed(observations, "acceptedTotal"),
          expected.accepted,
          "the WHERE of the total_count CTE accepts other rows than the filter"
        ) ??
        differs(
          "acceptedRecords",
          "meaning",
          observed(observations, "acceptedRecords"),
          expected.accepted,
          "the WHERE of the records CTE accepts other rows than the filter"
        ) ??
        differs(
          "directLike",
          "meaning",
          observed(observations, "directLike") ?? null,
          expected.directLike,
          "getFieldQuery without a dialect does not escape %, _ and the escape character"
        ) ??
        pass))
  )
}

function checkBinding(
  _plan: Plan,
  observations: readonly Observation[],
  expected: Expected
): Verdict {
  if (isRejected(expected)) {
    return pass
  }
  const sql = observed(observations, "sql")
  const params = observed(observations, "params")
  return (
    threwVerdict("binding", observations) ??
    differs(
      "sql",
      "binding",
      typeof sql === "string" && sql.includes("~"),
      false,
      "a value appears in the statement text"
    ) ??
    differs(
      "params",
      "binding",
      Array.isArray(params) ? params.length : -1,
      expected.operands * 2,
      "the statement binds another number of parameters than the operands"
    ) ??
    differs(
      "params",
      "binding",
      Array.isArray(params) &&
        params.every(
          (value) => typeof value === "string" && value.includes("~")
        ),
      true,
      "a parameter is not one of the values"
    ) ??
    pass
  )
}

function checkShape(
  _plan: Plan,
  observations: readonly Observation[],
  expected: Expected
): Verdict {
  const normalized = observed(observations, "normalized")
  return (
    threwVerdict("normal form", observations) ??
    differs(
      "normalized",
      "normal form",
      typeof normalized === "object" && normalized !== null
        ? Object.keys(normalized)
        : null,
      [expected.rootKey],
      "the root of the normalized filter is not the one the filter has"
    ) ??
    differs(
      "normalized",
      "normal form",
      shapeProblem(observed(observations, "normalized"), "normalized", true),
      null,
      "the normalized filter is not in normal form"
    ) ??
    pass
  )
}

function checkEquivalentForms(
  plan: Plan,
  observations: readonly Observation[],
  expected: Expected
): Verdict {
  if (isRejected(expected)) {
    return pass
  }
  const normalized = observed(observations, "normalized")
  return (
    threwVerdict("equivalent forms", observations) ??
    differs(
      "acceptedSplit",
      "equivalent forms",
      observed(observations, "acceptedSplit"),
      expected.accepted,
      "the form with every key in an entry of its own accepts other rows"
    ) ??
    differs(
      "normalized",
      "equivalent forms",
      plan.rows.map((row) => evalRaw(normalized, row) ?? true),
      expected.accepted,
      "the normalized filter accepts other rows than the filter"
    ) ??
    pass
  )
}

function checkPurity(
  _plan: Plan,
  observations: readonly Observation[]
): Verdict {
  return (
    threwVerdict("purity", observations) ??
    differs(
      "inputAfter",
      "purity",
      observed(observations, "inputAfter"),
      observed(observations, "inputBefore"),
      "a call changed the filter"
    ) ??
    pass
  )
}

// ---------------------------------------------------------------------------
// Constructed histories and calibrations
// ---------------------------------------------------------------------------

const ROWS: Row[] = [
  { alpha: "~a", beta: "~b", gamma: "~ab" },
  { alpha: "~ab", beta: "~a%", gamma: "~a_" },
  { alpha: "~%", beta: "~_", gamma: "~\\" },
  { alpha: "~", beta: "~b", gamma: "~a" },
  { alpha: "~[a]", beta: "~[", gamma: "~a" },
]
const field = (f: FieldName, ops: Op[]): FieldEntry => ({ f, ops, t: "field" })
const op = (name: OpName, ...v: string[]): Op => ({
  op: name,
  v: v.length === 0 ? ["~"] : v,
})
/** A list operator without a value. */
const emptyList = (name: "in" | "notIn"): Op => ({ op: name, v: [] })
const group = (
  k: "and" | "or",
  c: "lower" | "upper" | "mixed",
  ...items: Entry[][]
): GroupEntry => ({ c, items, k, t: "group" })

const constructed = [
  {
    enters: ["multiple operators on one field", "empty field options"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        field("alpha", [op("gte", "~a"), op("lte", "~ab")]),
        field("beta", []),
      ],
    }),
    name: "several operators and empty options",
  },
  {
    enters: ["like value with wildcard characters"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        field("alpha", [op("like", "~a%")]),
        field("beta", [op("notLike", "~_")]),
      ],
    }),
    name: "like with wildcard characters",
  },
  {
    enters: ["like value with wildcard characters"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [field("gamma", [op("like", "~\\")])],
    }),
    name: "like with the escape character",
  },
  {
    enters: ["like value with a bracket"],
    history: (): History => ({
      dialect: "tsql",
      rows: ROWS,
      where: [field("alpha", [op("like", "~[a]")])],
    }),
    name: "like with a bracket on T-SQL",
  },
  {
    enters: ["like value with a bracket"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [field("alpha", [op("notLike", "~[")])],
    }),
    name: "like with a bracket on Trino",
  },
  {
    enters: ["null comparison"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [field("alpha", [op("notNull"), op("gt", "~")])],
    }),
    name: "null comparisons",
  },
  {
    enters: ["null comparison"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [field("beta", [op("isNull")])],
    }),
    name: "is null",
  },
  {
    enters: ["upper case group key", "mixed case group key", "nested groups"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        group(
          "and",
          "upper",
          [field("alpha", [op("eq", "~a")])],
          [group("or", "mixed", [field("beta", [op("eq", "~b")])])]
        ),
      ],
    }),
    name: "upper and mixed case group keys",
  },
  {
    enters: ["and item with a field and a group"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        group("and", "lower", [
          field("alpha", [op("eq", "~a")]),
          group(
            "or",
            "lower",
            [field("beta", [op("eq", "~b")])],
            [field("gamma", [op("eq", "~ab")])]
          ),
        ]),
      ],
    }),
    name: "a field and a group in one item",
  },
  {
    enters: ["empty group"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [group("or", "lower"), group("and", "upper")],
    }),
    name: "empty groups",
  },
  {
    enters: ["empty in list"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        field("alpha", [emptyList("in")]),
        field("beta", [emptyList("notIn")]),
      ],
    }),
    name: "empty in and notIn lists",
  },
  {
    enters: ["empty in list"],
    history: (): History => ({
      dialect: "tsql",
      rows: ROWS,
      where: [
        group(
          "or",
          "lower",
          [field("alpha", [emptyList("in")])],
          [field("gamma", [op("eq", "~a")])]
        ),
        group("and", "lower", [field("beta", [emptyList("notIn")])]),
      ],
    }),
    name: "empty lists in groups",
  },
  {
    enters: ["in list", "quoted column"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        field("gamma", [op("in", "~ab", "~a")]),
        field("alpha", [op("notIn", "~%")]),
      ],
    }),
    name: "in lists and a quoted column",
  },
  {
    enters: ["empty field options", "null with a comparison operator"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        group(
          "or",
          "lower",
          [field("alpha", [])],
          [field("beta", [op("ltNull"), op("eq", "~b")])]
        ),
      ],
    }),
    name: "empty options and a null in an or item",
  },
  {
    enters: ["several keys in an or entry"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        group(
          "or",
          "lower",
          [field("alpha", [op("eq", "~a")]), field("beta", [op("eq", "~a%")])],
          [field("gamma", [op("eq", "~\\")])]
        ),
      ],
    }),
    name: "several fields in an or entry",
  },
  {
    enters: ["several keys in an or entry", "nested groups"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        group("or", "lower", [
          group("and", "lower", [
            field("alpha", [op("eq", "~ab")]),
            field("beta", [op("eq", "~a%")]),
          ]),
          group("or", "upper", [field("gamma", [op("eq", "~a")])]),
        ]),
      ],
    }),
    name: "several groups in an or entry",
  },
  {
    enters: ["unknown operator"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [field("alpha", [op("unknown", "~a"), op("eq", "~a")])],
    }),
    name: "an unknown operator",
  },
  {
    enters: ["no filter"],
    history: (): History => ({ dialect: "trino", rows: ROWS, where: [] }),
    name: "no filter",
  },
  {
    enters: ["root with several keys"],
    history: (): History => ({
      dialect: "trino",
      rows: ROWS,
      where: [
        field("alpha", [op("neq", "~%")]),
        field("beta", [op("lt", "~b")]),
        field("gamma", [op("gt", "~")]),
      ],
    }),
    name: "root with several keys",
  },
] as const

const states = [
  "multiple operators on one field",
  "empty field options",
  "like value with wildcard characters",
  "like value with a bracket",
  "null comparison",
  "null with a comparison operator",
  "upper case group key",
  "mixed case group key",
  "nested groups",
  "and item with a field and a group",
  "empty group",
  "in list",
  "empty in list",
  "quoted column",
  "no filter",
  "root with several keys",
  "several keys in an or entry",
  "unknown operator",
]

const shared = {
  driver,
  histories: {
    arbitrary: historyArb,
    constructed: constructed.map((item) => ({
      build: item.history,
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

function withValue(
  trace: readonly Observation[],
  checkpoint: string,
  value: (old: unknown) => unknown
): readonly Observation[] {
  return trace.map((item) =>
    item.checkpoint === checkpoint
      ? { ...item, value: value(item.value) }
      : item
  )
}

const lawLimits =
  "Two group keys that differ only in case do not share an object. Rows have no null cells. Ordering compares by JavaScript string order. The two engines are test doubles that differ only in how they read a LIKE pattern."

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace, plan) =>
        plan.rows.length === 0
          ? undefined
          : withValue(trace, "acceptedTotal", (old) =>
              (old as boolean[]).map((flag, index) =>
                index === 0 ? !flag : flag
              )
            ),
      history: { constructed: "several operators and empty options" },
      law: "meaning",
      name: "the first row is wrongly decided",
    },
    {
      corrupt: (trace, plan) =>
        plan.rows.length === 0
          ? undefined
          : withValue(trace, "acceptedRecords", (old) =>
              (old as boolean[]).map((flag, index) =>
                index === 1 ? !flag : flag
              )
            ),
      history: { constructed: "like with wildcard characters" },
      law: "meaning",
      name: "the records CTE disagrees",
    },
  ],
  check: checkMeaning,
  id: "query-filter meaning",
  law: {
    authority:
      "apps/docs/content/packages/02.query-builder/01.filtering.mdx: Field Operators and Combining Conditions. Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: all operators of a field hold, group keys are case insensitive, a group key combines everything directly below it, like escapes the pattern characters of its dialect, eq and neq with null are IS NULL and IS NOT NULL, and an unknown operator throws an Error.",
    limits: lawLimits,
    statement:
      "For every filter, row and number of operators per field, the WHERE of both CTEs accepts the row exactly when the filter does: the operators of a field all hold, an object without a group holds when all its keys do, a group key and or or combines everything directly below it, a field with no operator is no condition, an empty and accepts everything and an empty or nothing, like means contains the value as written, and a null with eq or neq means IS NULL or IS NOT NULL. An operator that is not known is rejected with an Error that names it.",
  },
  owns: ["src/index.ts#createWhereBuilder"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) =>
        withValue(trace, "params", (old) => [...(old as unknown[]), "~extra"]),
      history: { constructed: "like with wildcard characters" },
      law: "binding",
      name: "a parameter too many",
    },
    {
      corrupt: (trace) =>
        withValue(trace, "sql", (old) => `${String(old)} /* ~a */`),
      history: { constructed: "like with wildcard characters" },
      law: "binding",
      name: "a value in the statement text",
    },
  ],
  check: checkBinding,
  id: "query-filter binding",
  law: {
    authority:
      "apps/docs/content/packages/02.query-builder/01.filtering.mdx: Bind Parameters, filter values never become part of the statement text.",
    limits: lawLimits,
    statement:
      "For every filter, no value appears in the statement text, every parameter is one of the values, and the statement binds two parameters per operand, one for each CTE, and none for a null.",
  },
  owns: ["src/index.ts#createWhereBuilder"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) =>
        withValue(trace, "normalized", () => ({
          and: [{ alpha: { eq: "~a" }, beta: { eq: "~b" } }],
        })),
      history: { constructed: "root with several keys" },
      law: "normal form",
      name: "two fields share an entry",
    },
    {
      corrupt: (trace) => withValue(trace, "normalized", () => ({ AND: [] })),
      history: { constructed: "root with several keys" },
      law: "normal form",
      name: "an upper case group key",
    },
  ],
  check: checkShape,
  id: "query-filter normal form",
  law: {
    authority:
      "packages/query-builder/src/index.ts: the normalizeFilter JSDoc; apps/docs/content/packages/02.query-builder/01.filtering.mdx: Combining Conditions. Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: group keys are lower-cased once, at the entry of the normalizers.",
    limits: lawLimits,
    statement:
      "For every filter, normalizeFilter(normalizeUserQuery(filter)) has one and or or key at the root, lower-case group keys at every depth, and every field alone in its entry.",
  },
  owns: ["src/index.ts#normalizeUserQuery", "src/index.ts#normalizeFilter"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) => withValue(trace, "normalized", () => ({ or: [] })),
      history: { constructed: "root with several keys" },
      law: "equivalent forms",
      name: "the normalized filter accepts nothing",
    },
    {
      corrupt: (trace, plan) =>
        plan.rows.length === 0
          ? undefined
          : withValue(trace, "acceptedSplit", (old) =>
              (old as boolean[]).map((flag, index) =>
                index === 0 ? !flag : flag
              )
            ),
      history: { constructed: "several fields in an or entry" },
      law: "equivalent forms",
      name: "the split form decides a row differently",
    },
  ],
  check: checkEquivalentForms,
  id: "query-filter equivalent forms",
  law: {
    authority:
      "apps/docs/content/packages/02.query-builder/01.filtering.mdx: Combining Conditions, the two forms are equivalent at runtime. Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: a group key combines everything directly below it, whether the keys sit in one entry or in separate entries, so or: [{ a, b }] is or: [{ a }, { b }].",
    limits: lawLimits,
    statement:
      "For every filter and row, the filter, the form with every key of every group in an entry of its own, and the normalized filter accept the same rows: a group key combines everything below it, so or: [{ a, b }] is or: [{ a }, { b }].",
  },
  owns: ["src/index.ts#normalizeUserQuery", "src/index.ts#normalizeFilter"],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  calibrations: [
    {
      corrupt: (trace) =>
        withValue(trace, "inputAfter", () => ({ changed: true })),
      history: { constructed: "root with several keys" },
      law: "purity",
      name: "a call changes the filter",
    },
  ],
  check: checkPurity,
  id: "query-filter purity",
  law: {
    authority:
      "Decision by Marcus Reinhardt (GitHub noxify), 2026-12-03: generateQuery normalizes the filter once and shares the result between both CTEs, so no call may change the filter it reads.",
    limits: lawLimits,
    statement:
      "For every filter, generateQuery, normalizeUserQuery and normalizeFilter return without throwing and leave the filter unchanged.",
  },
  owns: [
    "src/index.ts#createWhereBuilder",
    "src/index.ts#normalizeUserQuery",
    "src/index.ts#normalizeFilter",
  ],
})
