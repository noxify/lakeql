import { describe, expect, it } from "vitest"

import { resolveHref } from "./resolve-href"

describe(resolveHref, () => {
  it("keeps a value with a bad percent escape instead of throwing", () => {
    expect(resolveHref("/docs/a?x=%E0%A4%A")).toBe("/docs/a?x=%25E0%25A4%25A")
  })

  it("keeps a key with a bad percent escape instead of throwing", () => {
    expect(resolveHref("/docs/a?%=1")).toBe("/docs/a?%25=1")
  })

  it("still decodes valid escapes", () => {
    expect(resolveHref("/docs/a?x=%C3%A4")).toBe("/docs/a?x=%C3%A4")
  })

  // A plain object drops `__proto__` as a key and reads inherited members for
  // `constructor` or `toString`; every query key must survive as written.
  it.each([
    ["/docs/a?__proto__=x", "/docs/a?__proto__=x"],
    ["/docs/a?constructor=1", "/docs/a?constructor=1"],
    ["/docs/a?toString=a&toString=b", "/docs/a?toString=a&toString=b"],
  ])("keeps the query key in %s", (href, expected) => {
    expect(resolveHref(href)).toBe(expected)
  })
})
