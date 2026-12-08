import { describe, expect, it } from "vitest"

import { cellText, formatCsv, formatJson, formatTable } from "../src/format"

describe(cellText, () => {
  it("prints null and undefined as empty", () => {
    expect(cellText(null)).toBe("")
    expect(cellText(undefined)).toBe("")
  })

  it("prints bigint, date, object and array cells readably", () => {
    expect(cellText(10n)).toBe("10")
    expect(cellText(new Date(0))).toBe("1970-01-01T00:00:00.000Z")
    expect(cellText({ x: 1 })).toBe('{"x":1}')
    expect(cellText([{ y: 2 }])).toBe('[{"y":2}]')
    expect(cellText({ big: 2n ** 70n })).toBe(
      '{"big":"1180591620717411303424"}'
    )
  })

  it("keeps primitives as String", () => {
    expect(cellText(1.5)).toBe("1.5")
    expect(cellText(false)).toBe("false")
    expect(cellText("a")).toBe("a")
  })
})

describe(formatCsv, () => {
  it("prints object and date cells as quoted JSON and ISO text", () => {
    const csv = formatCsv(["a"], [[{ x: 1 }], [[{ y: 2 }]], [new Date(0)]])
    expect(csv).toBe(
      ["a", '"{""x"":1}"', '"[{""y"":2}]"', "1970-01-01T00:00:00.000Z"].join(
        "\n"
      )
    )
    expect(csv).not.toContain("[object Object]")
  })

  it("quotes commas, quotes and newlines", () => {
    expect(formatCsv(["a,b"], [['x"y'], ["l1\nl2"], [null]])).toBe(
      ['"a,b"', '"x""y"', '"l1\nl2"', ""].join("\n")
    )
  })
})

describe(formatTable, () => {
  it("reports an empty result", () => {
    expect(formatTable(["a"], [])).toBe("(0 rows)")
  })

  it("prints NULL for null cells and JSON for object cells", () => {
    const table = formatTable(["a"], [[null], [{ x: 1 }], [new Date(0)]])
    expect(table).toContain("NULL")
    expect(table).toContain('{"x":1}')
    expect(table).toContain("1970-01-01T00:00:00.000Z")
    expect(table).not.toContain("[object Object]")
    expect(table).toContain("(3 rows)")
  })
})

describe(formatJson, () => {
  it("builds one object per row keyed by column name", () => {
    expect(formatJson(["a", "b"], [[1, 2]])).toBe(
      JSON.stringify([{ a: 1, b: 2 }], null, 2)
    )
  })

  it("throws naming the column when two columns share a name", () => {
    expect(() => formatJson(["a", "a"], [[1, 2]])).toThrow(/"a"/u)
    expect(() => formatJson(["x", "a", "a"], [[1, 2, 3]])).toThrow(/alias/iu)
  })
})
