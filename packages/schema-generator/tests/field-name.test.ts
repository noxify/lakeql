// oxlint-disable import/no-named-as-default-member
import fc from "fast-check"
import { describe, expect, it } from "vitest"

import { sanitizeFieldName } from "../src/field-name"

describe(sanitizeFieldName, () => {
  it("collapses and trims underscores", () => {
    expect(sanitizeFieldName("__Order--Line__")).toBe("Order_Line")
    expect(sanitizeFieldName("a___b")).toBe("a_b")
    expect(sanitizeFieldName("___")).toBe("field")
    expect(sanitizeFieldName("2023 sales")).toBe("_2023_sales")
  })

  it.each([
    ["Привет", "Privet"],
    ["日本", "Ri_Ben"],
    ["café", "cafe"],
    ["Ørsted", "Orsted"],
    ["Müller_Größe", "Mueller_Groesse"],
    ["Ärger Öl Übung", "AErger_OEl_UEbung"],
    ["straße", "strasse"],
    ["😀", "field"],
  ])("transliterates %s to %s", (raw, expected) => {
    expect(sanitizeFieldName(raw)).toBe(expected)
  })

  it("returns the same name for NFC and NFD input", () => {
    const nfc = "Käse café"
    const nfd = nfc.normalize("NFD")
    expect(nfd).not.toBe(nfc)
    expect(sanitizeFieldName(nfd)).toBe("Kaese_cafe")
    expect(sanitizeFieldName(nfd)).toBe(sanitizeFieldName(nfc))
  })

  it("truncates to 128 characters", () => {
    expect(sanitizeFieldName("a".repeat(129))).toBe("a".repeat(128))
    expect(sanitizeFieldName("a".repeat(128))).toBe("a".repeat(128))
    expect(sanitizeFieldName("ü".repeat(100))).toBe("ue".repeat(64))
    expect(sanitizeFieldName("1".repeat(128))).toBe(`_${"1".repeat(127)}`)
  })

  it("always returns a name of at most 128 characters", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (input) => {
        const name = sanitizeFieldName(input)
        expect(name.length).toBeLessThanOrEqual(128)
        expect(name).toMatch(/^[a-zA-Z_][a-zA-Z0-9_]*$/u)
      }),
      { numRuns: 300 }
    )
  })

  it("runs in linear time on long runs of separators", () => {
    const hostile = `${"_".repeat(100_000)}x${"-".repeat(100_000)}`
    const started = performance.now()
    expect(sanitizeFieldName(hostile)).toBe("x")
    expect(performance.now() - started).toBeLessThan(500)
  })
})
