import { describe, expect, it } from "vitest"

import { current } from "./helpers"
import type { TreeItem } from "./navigation"

const item = (url: string, children: TreeItem[] = []): TreeItem =>
  ({ url, children }) as unknown as TreeItem

describe(current, () => {
  it("does not treat * in an item url as a glob", () => {
    expect(
      current({ pathname: "/docs/axxb", item: item("/docs/a*b") })
    ).toBeFalsy()
  })

  it("matches an item url with glob characters on itself", () => {
    expect(
      current({ pathname: "/docs/[a]", item: item("/docs/[a]") })
    ).toBeTruthy()
  })

  it("ignores a trailing slash on the pathname", () => {
    expect(
      current({ pathname: "/docs/a/", item: item("/docs/a") })
    ).toBeTruthy()
  })

  it("ignores a trailing slash on the item url", () => {
    expect(
      current({ pathname: "/docs/a", item: item("/docs/a/") })
    ).toBeTruthy()
  })

  it("matches descendants by whole segment", () => {
    expect(
      current({ pathname: "/docs/a/b", item: item("/docs/a") })
    ).toBeTruthy()
    expect(current({ pathname: "/docs/ab", item: item("/docs/a") })).toBeFalsy()
  })

  it("matches a child item url", () => {
    expect(
      current({
        pathname: "/docs/a/b/",
        item: item("/docs/x", [item("/docs/a/b")]),
      })
    ).toBeTruthy()
  })

  it("matches the root only for an item url of / or empty", () => {
    for (const url of ["/", ""]) {
      expect(current({ pathname: "/", item: item(url) })).toBeTruthy()
      expect(current({ pathname: "/docs/zzz", item: item(url) })).toBeFalsy()
    }
  })
})
