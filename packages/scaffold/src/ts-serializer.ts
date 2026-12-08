import { compareCodeUnits } from "./compare"

/**
 * TypeScript value serializer that supports code expressions via `expr()`.
 * Used to generate lakeql.config.ts with references like `env.TRINO_HOST`
 * without wrapping them in quotes.
 */

/**
 * Values made by `expr()` and `comment()`. Plain data that merely has a
 * `__type` key is not in this set and serializes as data.
 */
const codeValues = new WeakSet<object>()

/** True for a value made by `expr()` or `comment()`. Not part of the public API. */
export function isCodeValue(value: unknown): boolean {
  return typeof value === "object" && value !== null && codeValues.has(value)
}
export interface TsExpr {
  __type: "expr"
  code: string
}

export function expr(code: string): TsExpr {
  const value: TsExpr = { __type: "expr", code }
  codeValues.add(value)
  return value
}

/**
 * Line comments emitted in place of an object property or array item, for
 * example a commented-out option with a short explanation.
 */
export interface TsComment {
  __type: "comment"
  lines: string[]
}

/**
 * Emits `lines` as `//` comments instead of a value. In an object, the key is
 * not printed: the comment takes the property's place, sorted by its key.
 *
 * @param lines - Comment text, one entry per line, without `//`.
 * @returns A value that serializes to the comment lines.
 */
export function comment(lines: string[]): TsComment {
  const value: TsComment = { __type: "comment", lines }
  codeValues.add(value)
  return value
}

type Primitive = string | number | boolean | null | TsExpr | TsComment
export type TsValue = Primitive | TsValue[] | { [k: string]: TsValue }

function isExpr(value: unknown): value is TsExpr {
  return (
    typeof value === "object" &&
    value !== null &&
    codeValues.has(value) &&
    (value as TsExpr).__type === "expr"
  )
}

function isComment(value: unknown): value is TsComment {
  return (
    typeof value === "object" &&
    value !== null &&
    codeValues.has(value) &&
    (value as TsComment).__type === "comment"
  )
}

/** Renders comment lines at the given indentation, without a trailing comma. */
function printComment(value: TsComment, padding: string): string {
  return value.lines
    .flatMap((line) => line.split(/\r?\n/u))
    .map((line) => (line === "" ? `${padding}//` : `${padding}// ${line}`))
    .join("\n")
}

function isValidIdentifier(key: string): boolean {
  return /^[A-Za-z_$][\w$]*$/u.test(key)
}

/**
 * Renders an object key as source text. `__proto__` is printed as a computed
 * key, so it defines an own property.
 *
 * @param key - The property name.
 * @returns The key as written in an object literal.
 */
export function printKey(key: string): string {
  if (key === "__proto__") {
    // A bare or quoted `__proto__:` sets the prototype; a computed key defines
    // an own property.
    return `[${JSON.stringify(key)}]`
  }
  return isValidIdentifier(key) ? key : JSON.stringify(key)
}

/**
 * Sort object entries with 'adapter' first, then alphabetically.
 */
function sortEntries(entries: [string, TsValue][]): [string, TsValue][] {
  return entries.toSorted(([a], [b]) => {
    if (a === "adapter") {
      return -1
    }
    if (b === "adapter") {
      return 1
    }
    return compareCodeUnits(a, b)
  })
}

/**
 * Serialize a TsValue into a TypeScript source string.
 * - Primitives become their literal representation
 * - TsExpr values are emitted as raw code (no quotes)
 * - Objects/arrays are indented recursively
 */
export function serializeTs(
  value: TsValue,
  indent = 0,
  indentStr = "  "
): string {
  const pad = (n: number) => indentStr.repeat(n)

  if (isExpr(value)) {
    return value.code
  }

  if (isComment(value)) {
    return printComment(value, "")
  }

  if (
    value === null ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return String(value)
  }

  if (typeof value === "string") {
    return JSON.stringify(value)
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]"
    }
    const items = value.map((v) =>
      isComment(v)
        ? printComment(v, pad(indent + 1))
        : `${pad(indent + 1)}${serializeTs(v, indent + 1, indentStr)},`
    )
    return `[\n${items.join("\n")}\n${pad(indent)}]`
  }

  const entries = sortEntries(Object.entries(value))
  if (entries.length === 0) {
    return "{}"
  }

  const body = entries
    .map(([k, v]) =>
      isComment(v)
        ? printComment(v, pad(indent + 1))
        : `${pad(indent + 1)}${printKey(k)}: ${serializeTs(v, indent + 1, indentStr)},`
    )
    .join("\n")

  return `{\n${body}\n${pad(indent)}}`
}
