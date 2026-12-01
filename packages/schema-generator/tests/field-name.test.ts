// oxlint-disable import/no-named-as-default-member
import replaceSpecialCharacters from "@lakeql/helpers/special-characters"
import fc from "fast-check"
import { describe, expect, it } from "vitest"

import { sanitizeFieldName } from "../src/field-name"

/** The implementation before the change, kept as the reference. */
function legacySanitizeFieldName(rawFieldName: string): string {
  const normalizedFieldName = replaceSpecialCharacters(rawFieldName)
    .replaceAll(/[^a-zA-Z0-9_]/gu, "_")
    .replaceAll(/_+/gu, "_")
    .replaceAll(/^_+|_+$/gu, "")
  if (normalizedFieldName.length === 0) {
    return "field"
  }
  return normalizedFieldName.replace(/^(?<digit>\d)/u, "_$<digit>")
}

describe(sanitizeFieldName, () => {
  it("collapses and trims underscores", () => {
    expect(sanitizeFieldName("__Order--Line__")).toBe("Order_Line")
    expect(sanitizeFieldName("a___b")).toBe("a_b")
    expect(sanitizeFieldName("___")).toBe("field")
    expect(sanitizeFieldName("2023 sales")).toBe("_2023_sales")
  })

  it("returns the same name as the former regex implementation", () => {
    const alphabet = fc.constantFrom(
      "_",
      "-",
      " ",
      "a",
      "Z",
      "9",
      "ä",
      ".",
      "ß"
    )
    fc.assert(
      fc.property(fc.array(alphabet, { maxLength: 40 }), (chars) => {
        const input = chars.join("")
        expect(sanitizeFieldName(input)).toBe(legacySanitizeFieldName(input))
      }),
      { numRuns: 500 }
    )
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (input) => {
        expect(sanitizeFieldName(input)).toBe(legacySanitizeFieldName(input))
      }),
      { numRuns: 500 }
    )
  })

  it("runs in linear time on long runs of separators", () => {
    const hostile = `${"_".repeat(100_000)}x${"-".repeat(100_000)}`
    const started = performance.now()
    expect(sanitizeFieldName(hostile)).toBe("x")
    expect(performance.now() - started).toBeLessThan(500)
  })
})
