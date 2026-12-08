import { describe, expect, it } from "vitest"

import { normalizeInternalHref } from "./normalize-internal-href"

describe(normalizeInternalHref, () => {
  it("keeps text after a second # in the hash", () => {
    expect(normalizeInternalHref("/docs/a#x#y")).toBe("/docs/a/#x#y")
  })

  it("keeps text after a second ? in the search", () => {
    expect(normalizeInternalHref("/docs/a?x?y")).toBe("/docs/a/?x?y")
  })

  it("keeps a ? that follows the first #", () => {
    expect(normalizeInternalHref("/docs/a#x?y")).toBe("/docs/a/#x?y")
  })

  it("adds the trailing slash before search and hash", () => {
    expect(normalizeInternalHref("/docs/a?q=1#h")).toBe("/docs/a/?q=1#h")
  })

  it("leaves a dotted last segment alone", () => {
    expect(normalizeInternalHref("/docs/v1.2")).toBe("/docs/v1.2")
  })

  it("leaves absolute URLs alone", () => {
    expect(normalizeInternalHref("https://example.com/a/")).toBe(
      "https://example.com/a/"
    )
  })

  it("leaves the root alone", () => {
    expect(normalizeInternalHref("/")).toBe("/")
  })
})
