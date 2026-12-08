import { describe, expect, it } from "vitest"

import { parseMermaidDimensions } from "./mermaid-sizing"

describe(parseMermaidDimensions, () => {
  it("reads the root viewBox", () => {
    expect(
      parseMermaidDimensions('<svg viewBox="0 0 200 100"><g/></svg>')
    ).toStrictEqual({ width: 200, height: 100 })
  })

  it("falls back to root width and height", () => {
    expect(
      parseMermaidDimensions('<svg width="300px" height="150"></svg>')
    ).toStrictEqual({ width: 300, height: 150 })
  })

  it("accepts an XML prolog before the root", () => {
    expect(
      parseMermaidDimensions('<?xml version="1.0"?>\n<svg viewBox="0 0 8 4"/>')
    ).toStrictEqual({ width: 8, height: 4 })
  })

  it("trims whitespace around the viewBox value", () => {
    expect(
      parseMermaidDimensions('<svg viewBox=" 0 0 200 100"></svg>')
    ).toStrictEqual({ width: 200, height: 100 })
  })

  it("ignores stroke-width attributes", () => {
    expect(
      parseMermaidDimensions('<svg><path stroke-width="2" height="5"/></svg>')
    ).toBeNull()
    expect(
      parseMermaidDimensions(
        '<svg><path stroke-width="2"/><rect height="5"/></svg>'
      )
    ).toBeNull()
  })

  it("ignores a viewBox on a nested element", () => {
    expect(
      parseMermaidDimensions('<svg><marker viewBox="0 0 10 10"></marker></svg>')
    ).toBeNull()
  })

  it("ignores viewBox text content", () => {
    expect(
      parseMermaidDimensions('<svg><text>viewBox="0 0 10 10"</text></svg>')
    ).toBeNull()
  })
})
