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

  it("adds the slash to a dotted last segment whose suffix is only digits", () => {
    expect(normalizeInternalHref("/docs/v1.2")).toBe("/docs/v1.2/")
    expect(normalizeInternalHref("/docs/v1.2?q=1#h")).toBe("/docs/v1.2/?q=1#h")
  })

  it("leaves real file links alone", () => {
    for (const href of [
      "/a/logo.png",
      "/a/doc.pdf",
      "/a/v1.2.json",
      "/a/b.7z",
    ]) {
      expect(normalizeInternalHref(href)).toBe(href)
    }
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
