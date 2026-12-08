import { describe, expect, it } from "vitest"

import type { LlmsTreeItem } from "@/collection-helpers"

import { renderLlmsTree } from "./llms-tree"

function item(overrides: Partial<LlmsTreeItem>): LlmsTreeItem {
  return {
    title: "T",
    description: undefined,
    docsHref: "/docs/a",
    rawHref: "/raw/a.md",
    isDirectory: false,
    children: [],
    ...overrides,
  }
}

describe(renderLlmsTree, () => {
  it("renders a plain item as a link with a raw reference", () => {
    expect(
      renderLlmsTree([item({ title: "A", description: "d" })], "https://x")
    ).toBe("- [A](https://x/docs/a): d (raw: https://x/raw/a.md)")
  })

  it("renders one line per item for a hostile title and description", () => {
    const out = renderLlmsTree(
      [
        item({
          title: "A ] b\n# injected",
          description: "d\n- fake",
        }),
      ],
      "https://x"
    )
    expect(out.split("\n")).toHaveLength(1)
    expect(out).toContain("[A \\] b # injected](https://x/docs/a)")
    expect(out).toContain(": d - fake")
  })

  it("escapes an opening bracket in link text", () => {
    expect(renderLlmsTree([item({ title: "[x" })], "")).toContain("[\\[x](")
  })

  it("indents children and renders directories without a link", () => {
    const out = renderLlmsTree(
      [item({ title: "Dir", isDirectory: true, children: [item({})] })],
      ""
    )
    expect(out.split("\n")).toStrictEqual([
      "- Dir (raw: /raw/a.md)",
      "  - [T](/docs/a) (raw: /raw/a.md)",
    ])
  })
})
