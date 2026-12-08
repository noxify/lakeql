import type { Table } from "mdast"
import { describe, expect, it } from "vitest"

import { parseMarkdownFragment, tableCell } from "./mdast-helpers"

function parseBodyRow(cell: string) {
  const tree = parseMarkdownFragment(
    `| h1 | h2 |\n| --- | --- |\n| ${tableCell(cell)} | x |`
  )
  expect(tree.children).toHaveLength(1)
  const table = tree.children[0] as Table
  expect(table.type).toBe("table")
  return table.children.slice(1)
}

describe(tableCell, () => {
  it.each([
    ["pipe", "a|b"],
    ["pipe after a backslash", "a\\|b"],
    ["pipe after two backslashes", "a\\\\|b"],
    ["pipe after a lone carriage return", "a\r|b"],
    ["lone carriage return", "a\rb"],
    ["line feed", "a\nb"],
    ["carriage return line feed", "a\r\nb"],
  ])("keeps %s inside one cell of one row", (_name, input) => {
    const rows = parseBodyRow(input)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.children).toHaveLength(2)
  })

  it("collapses line breaks to one space", () => {
    expect(tableCell("a \r\n b\rc")).toBe("a b c")
  })

  it("leaves other backslashes untouched", () => {
    expect(tableCell("a\\*b")).toBe("a\\*b")
  })
})
