import { assert, property, string } from "fast-check"
import { describe, expect, it } from "vitest"

import { quoteIdentifier, quoteQualifiedIdentifier } from "../src/sql-helpers"

/** Parses a quoted identifier under the doubling rule; undefined when malformed. */
function unquote(quoted: string): string | undefined {
  if (!quoted.startsWith('"') || !quoted.endsWith('"') || quoted.length < 2) {
    return undefined
  }
  const body = quoted.slice(1, -1)
  let result = ""
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]
    const next = body[index + 1]
    if (char === '"' || char === "\\") {
      if (next !== char) {
        return undefined
      }
      result += char
      index += 1
    } else {
      result += char
    }
  }
  return result
}

/** True when the value holds a C0 or C1 control character. */
function hasControlChar(value: string): boolean {
  return [...value].some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
  })
}

describe(quoteIdentifier, () => {
  it("wraps a plain name in double quotes", () => {
    expect(quoteIdentifier("order_id")).toBe('"order_id"')
  })

  it("doubles double quotes", () => {
    expect(quoteIdentifier('a"b')).toBe('"a""b"')
  })

  it("doubles backslashes", () => {
    expect(quoteIdentifier(String.raw`a\b`)).toBe(String.raw`"a\\b"`)
  })

  it("doubles a trailing backslash so it cannot escape the closing quote", () => {
    expect(quoteIdentifier("a\\")).toBe(String.raw`"a\\"`)
  })

  it("keeps dots, spaces and backticks inside the segment", () => {
    expect(quoteIdentifier("a.b c`d")).toBe('"a.b c`d"')
  })

  it("rejects the empty string", () => {
    expect(() => quoteIdentifier("")).toThrow("must not be empty")
  })

  it.each(["a\0b", "a\nb", "a\tb", "a\u0085b"])(
    "rejects control characters (%j)",
    (value) => {
      expect(() => quoteIdentifier(value)).toThrow("control characters")
    }
  )

  it("parses back to the input and never holds an unescaped quote", () => {
    assert(
      property(
        string({ minLength: 1 }).filter((value) => !hasControlChar(value)),
        (value) => {
          const quoted = quoteIdentifier(value)
          expect(unquote(quoted)).toBe(value)
        }
      )
    )
  })
})

describe(quoteQualifiedIdentifier, () => {
  it("joins quoted segments with dots", () => {
    expect(quoteQualifiedIdentifier("analytics", "analytics_sales")).toBe(
      '"analytics"."analytics_sales"'
    )
  })

  it("quotes every segment independently", () => {
    expect(quoteQualifiedIdentifier('a"b', "c\\")).toBe(
      String.raw`"a""b"."c\\"`
    )
  })

  it("rejects an empty segment list", () => {
    expect(() => quoteQualifiedIdentifier()).toThrow("at least one segment")
  })
})
